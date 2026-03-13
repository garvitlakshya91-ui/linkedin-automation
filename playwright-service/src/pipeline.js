const BrowserSession = require('./browser');
const LinkedInScraper = require('./scraper');
const LinkedInOutreach = require('./outreach');
const {
  generateConnectionNote, generateFollowUp, classifyReply, scoreLead,
  generateWarmResponse, generateNeutralFollowUp,
} = require('./ai');
const { notifyPositiveReply, notifyPipelineError } = require('./notifications');
const { enrichLead } = require('./enrichment');
const db = require('./db');
const RateLimiter = require('./rateLimiter');
const logger = require('./logger');

const rateLimiter = new RateLimiter(parseInt(process.env.DAILY_CONNECTION_LIMIT || '25'));
const SCHEDULE_JITTER_MINUTES = parseInt(process.env.SCHEDULE_JITTER_MINUTES || '30');

// ─────────────────────────────────────────
// PIPELINE 1: Scrape + Score + Store leads
// ─────────────────────────────────────────
async function runScrapePipeline(campaignId, { skipJitter = false } = {}) {
  if (!skipJitter) await rateLimiter.scheduleJitter(SCHEDULE_JITTER_MINUTES);
  logger.info(`[SCRAPE] Starting for campaign ${campaignId}`);
  const campaign = await db.getCampaign(campaignId);
  if (!campaign?.search_url) throw new Error('Campaign has no search_url');

  const job = await db.createScrapeJob(campaignId, campaign.search_url);
  await db.updateScrapeJob(job.id, { status: 'running', started_at: new Date().toISOString() });

  const session = new BrowserSession();
  try {
    await session.launch(true);
    await session.ensureLoggedIn();

    const scraper = new LinkedInScraper(session);

    // Step 1: Get profile URLs from search
    const profileUrls = await scraper.scrapeSearchResults(campaign.search_url, 3);
    logger.info(`Found ${profileUrls.length} profiles`);
    await db.updateScrapeJob(job.id, { pages_scraped: 3, leads_found: profileUrls.length });

    let added = 0;
    for (const url of profileUrls) {
      try {
        // Skip already-known leads
        const existing = await db.getLeadByLinkedInUrl(url);
        if (existing) continue;

        await rateLimiter.mediumWait();

        // Step 2: Scrape full profile
        const profile = await scraper.scrapeProfile(url);
        if (!profile?.full_name) continue;

        // Step 3: Enrich company data
        const enrichment = await enrichLead(profile);

        // Step 4: AI scoring (with enrichment + campaign ICP config)
        const scoring = await scoreLead(profile, enrichment, campaign.icp_definition);

        // Step 5: Store in Supabase (strip internal scraper metadata fields)
        const { _scraper_version, ...profileData } = profile;
        await db.upsertLead(
          {
            ...profileData,
            score: scoring.score,
            score_reasons: { reasons: scoring.reasons, icp_fit: scoring.icp_fit },
            enrichment_data: enrichment,
            company_size: enrichment.estimated_company_size || null,
            industry: enrichment.estimated_industry || profile.industry || null,
            raw_profile: profile,
          },
          campaignId
        );

        added++;
        logger.info(`Added lead: ${profile.full_name} (score: ${scoring.score})`);

        if (added % 5 === 0) await rateLimiter.batchWait();
      } catch (err) {
        logger.error(`[SCRAPE] Error processing ${url}: ${err.message}`);
        await db.logPipelineError('scrape', campaignId, null, err, { url });
      }
    }

    await db.updateScrapeJob(job.id, {
      status: 'completed',
      leads_added: added,
      completed_at: new Date().toISOString(),
    });

    logger.info(`[SCRAPE] Done. Added ${added} new leads.`);
  } catch (err) {
    logger.error('[SCRAPE] Error:', err.message);
    await db.updateScrapeJob(job.id, { status: 'failed', error_message: err.message });
    throw err;
  } finally {
    await session.close();
  }
}

// ─────────────────────────────────────────
// PIPELINE 2: Send Connection Requests
// ─────────────────────────────────────────
async function runConnectionPipeline(campaignId, { skipJitter = false } = {}) {
  if (!skipJitter) await rateLimiter.scheduleJitter(SCHEDULE_JITTER_MINUTES);
  logger.info(`[CONNECT] Starting for campaign ${campaignId}`);

  if (!rateLimiter.canProceed()) {
    logger.warn('[CONNECT] Daily limit reached, skipping');
    return;
  }

  // Respect per-campaign daily limit (defaults to global remaining)
  const campaign = await db.getCampaign(campaignId);
  const campaignLimit = Math.min(
    campaign?.daily_connection_limit || rateLimiter.remaining(),
    rateLimiter.remaining()
  );
  const campaignTone = campaign?.message_tone || null;

  const leads = await db.getLeadsForOutreach(campaignId, campaignLimit);
  if (!leads.length) {
    logger.info('[CONNECT] No leads ready for outreach');
    return;
  }

  const session = new BrowserSession();
  try {
    await session.launch(true);
    await session.ensureLoggedIn();
    const outreach = new LinkedInOutreach(session);

    let variantCounter = 0;
    for (const lead of leads) {
      if (!rateLimiter.canProceed()) break;

      try {
        // A/B variant assignment — alternating
        const variant = variantCounter % 2 === 0 ? 'A' : 'B';
        variantCounter++;

        // Generate personalised connection note (with variant + campaign tone)
        const leadWithTone = { ...lead, _tone: campaignTone };
        const { text: note, tokens_in, tokens_out, model } = await generateConnectionNote(leadWithTone, variant);
        logger.info(`Generated note for ${lead.first_name}: "${note.substring(0, 60)}..."`);

        await rateLimiter.wait(30000, 70000); // 30–70s between requests

        const result = await outreach.sendConnectionRequest(lead.linkedin_url, note);

        if (result.success) {
          rateLimiter.increment();
          await db.updateLeadStatus(lead.id, 'connection_sent', {
            connection_sent_at: new Date().toISOString(),
            ab_variant: variant,
          });
          await db.insertMessage({
            lead_id: lead.id,
            campaign_id: campaignId,
            direction: 'outbound',
            message_type: 'connection_note',
            content: note,
            ai_generated: true,
            ai_model: model,
            ai_prompt_tokens: tokens_in,
            ai_completion_tokens: tokens_out,
            sent_at: new Date().toISOString(),
          });
          await db.logAction(lead.id, 'connection_sent', 'success', { note, variant });
          await db.incrementMetric(campaignId, 'connections_sent');
        } else if (result.skipped) {
          if (result.reason === 'connected') {
            await db.updateLeadStatus(lead.id, 'connected', {
              connected_at: new Date().toISOString(),
            });
          } else if (result.reason === 'follow_only') {
            // Follow-only profile — follow them and try to send a message
            logger.info(`[CONNECT] Follow-only profile: ${lead.full_name} — following + messaging`);
            try {
              const followResult = await outreach.followAndMessage(lead.linkedin_url, note);
              if (followResult.followed) {
                await db.updateLeadStatus(lead.id, followResult.messaged ? 'messaged' : 'connection_sent', {
                  connection_sent_at: new Date().toISOString(),
                  ab_variant: variant,
                });
                await db.insertMessage({
                  lead_id: lead.id,
                  campaign_id: campaignId,
                  direction: 'outbound',
                  message_type: 'connection_note',
                  content: note,
                  ai_generated: true,
                  ai_model: model,
                  ai_prompt_tokens: tokens_in,
                  ai_completion_tokens: tokens_out,
                  sent_at: new Date().toISOString(),
                });
                await db.logAction(lead.id, 'follow_and_message', 'success', {
                  note, variant, messaged: followResult.messaged,
                });
                await db.incrementMetric(campaignId, 'connections_sent');
                rateLimiter.increment();
              }
            } catch (followErr) {
              logger.error(`[CONNECT] Follow error for ${lead.full_name}: ${followErr.message}`);
              await db.logPipelineError('connect', campaignId, lead.id, followErr, { action: 'follow_and_message' });
            }
          }
          await db.logAction(lead.id, 'connection_sent', 'skipped', { reason: result.reason });
        } else {
          await db.logAction(lead.id, 'connection_sent', 'failed', {}, result.reason);
        }
      } catch (err) {
        logger.error(`[CONNECT] Error with ${lead.full_name}: ${err.message}`);
        await db.logPipelineError('connect', campaignId, lead.id, err);
      }
    }
  } finally {
    await session.close();
  }
  logger.info('[CONNECT] Done');
}

// ─────────────────────────────────────────
// PIPELINE 3: Multi-touch Follow-up Sequences
// State machine: connected → follow_up_1_sent → follow_up_2_sent → follow_up_3_sent → churned
// ─────────────────────────────────────────

// Cadence: how many days after connection before each follow-up
const FOLLOW_UP_CADENCE = { 1: 1, 2: 4, 3: 10 };

function getFollowUpStage(lead) {
  if (lead.status === 'connected') return 1;
  if (lead.status === 'follow_up_1_sent') return 2;
  if (lead.status === 'follow_up_2_sent') return 3;
  return null; // already churned or replied — skip
}

function daysSince(dateStr) {
  if (!dateStr) return Infinity;
  return (Date.now() - new Date(dateStr).getTime()) / 86400000;
}

async function runFollowUpPipeline(campaignId, { skipJitter = false } = {}) {
  if (!skipJitter) await rateLimiter.scheduleJitter(SCHEDULE_JITTER_MINUTES);
  logger.info(`[FOLLOWUP] Starting for campaign ${campaignId}`);

  // Fetch all leads eligible for any follow-up stage
  const leads = await db.getLeadsForFollowUp(campaignId);
  if (!leads.length) {
    logger.info('[FOLLOWUP] No leads ready for follow-up');
    return;
  }

  const session = new BrowserSession();
  try {
    await session.launch(true);
    await session.ensureLoggedIn();
    const outreach = new LinkedInOutreach(session);

    for (const lead of leads) {
      const stage = getFollowUpStage(lead);
      if (!stage) continue;

      // Check cadence — enough days elapsed since last action?
      const ref = lead.last_messaged_at || lead.connected_at;
      if (daysSince(ref) < FOLLOW_UP_CADENCE[stage]) continue;

      const connectionNote = await db.getConnectionNoteForLead(lead.id);
      const { text: followUpText, tokens_in, tokens_out, model } =
        await generateFollowUp(lead, stage, connectionNote);

      await rateLimiter.wait(45000, 90000);

      const result = await outreach.sendMessage(lead.linkedin_url, followUpText);

      if (result.success) {
        const nextStatus =
          stage === 1 ? 'follow_up_1_sent' :
          stage === 2 ? 'follow_up_2_sent' :
          'churned'; // after 3rd follow-up with no reply → churned

        await db.updateLeadStatus(lead.id, nextStatus, {
          last_messaged_at: new Date().toISOString(),
          follow_up_stage: stage,
        });
        await db.insertMessage({
          lead_id: lead.id,
          campaign_id: campaignId,
          direction: 'outbound',
          message_type: `follow_up_${stage}`,
          content: followUpText,
          ai_generated: true,
          ai_model: model,
          ai_prompt_tokens: tokens_in,
          ai_completion_tokens: tokens_out,
          sent_at: new Date().toISOString(),
        });
        await db.incrementMetric(campaignId, 'messages_sent');
        logger.info(`Follow-up #${stage} sent to ${lead.full_name}`);
      }
    }
  } finally {
    await session.close();
  }
  logger.info('[FOLLOWUP] Done');
}

// ─────────────────────────────────────────
// PIPELINE 4: Check & Classify Replies
// ─────────────────────────────────────────
async function runReplyPipeline(campaignId, { skipJitter = false } = {}) {
  if (!skipJitter) await rateLimiter.scheduleJitter(SCHEDULE_JITTER_MINUTES);
  logger.info(`[REPLIES] Checking inbox...`);

  const session = new BrowserSession();
  try {
    await session.launch(true);
    await session.ensureLoggedIn();
    const outreach = new LinkedInOutreach(session);

    const unreadConversations = await outreach.checkNewReplies();
    logger.info(`Found ${unreadConversations.length} unread conversations`);

    for (const convo of unreadConversations) {
      const messages = await outreach.readConversation(convo.thread_url);
      const lastInbound = messages.filter(m => m.isInbound).pop();
      if (!lastInbound?.text) continue;

      // Find lead by name (approximate - best effort)
      const lead = await db.getLeadByName(convo.name, campaignId);
      if (!lead) continue;

      // AI classify the reply
      const classification = await classifyReply(lastInbound.text, lead);

      // Store reply + classification
      await db.insertMessage({
        lead_id: lead.id,
        campaign_id: campaignId,
        direction: 'inbound',
        message_type: 'reply',
        content: lastInbound.text,
        reply_classification: classification.classification,
        classification_confidence: classification.confidence,
        classification_reasoning: classification.reasoning,
        sent_at: lastInbound.time,
      });

      // Update lead status
      const statusMap = {
        interested: 'interested',
        not_interested: 'not_interested',
        question: 'replied',
        not_now: 'not_now',
        referral: 'replied',
        out_of_office: 'replied',
        other: 'replied',
      };
      await db.updateLeadStatus(lead.id, statusMap[classification.classification] || 'replied', {
        last_replied_at: new Date().toISOString(),
      });

      await db.logAction(lead.id, 'reply_received', 'success', {
        classification: classification.classification,
        suggested_action: classification.suggested_action,
      });

      await db.incrementMetric(campaignId, 'replies_received');

      // ── Auto-respond based on classification ──────────
      const calendlyUrl = process.env.CALENDLY_URL || '';

      if (classification.classification === 'interested') {
        await db.incrementMetric(campaignId, 'interested_count');

        // Slack alert
        await notifyPositiveReply(lead, lastInbound.text, classification);

        // Auto-send warm response with Calendly link
        try {
          const warm = await generateWarmResponse(lead, lastInbound.text, calendlyUrl);
          await rateLimiter.wait(10000, 25000);
          const sendResult = await outreach.sendMessage(lead.linkedin_url, warm.text);
          if (sendResult.success) {
            await db.insertMessage({
              lead_id: lead.id,
              campaign_id: campaignId,
              direction: 'outbound',
              message_type: 'follow_up_1',
              content: warm.text,
              ai_generated: true,
              ai_model: warm.model,
              ai_prompt_tokens: warm.tokens_in,
              ai_completion_tokens: warm.tokens_out,
              sent_at: new Date().toISOString(),
            });
            logger.info(`Warm response sent to ${lead.full_name}`);
          }
        } catch (err) {
          logger.error(`Failed to send warm response to ${lead.full_name}: ${err.message}`);
        }
      } else if (classification.classification === 'not_now' || classification.classification === 'question') {
        // Auto-send soft follow-up for neutral/question replies
        try {
          const soft = await generateNeutralFollowUp(lead, lastInbound.text);
          await rateLimiter.wait(10000, 25000);
          const sendResult = await outreach.sendMessage(lead.linkedin_url, soft.text);
          if (sendResult.success) {
            await db.insertMessage({
              lead_id: lead.id,
              campaign_id: campaignId,
              direction: 'outbound',
              message_type: 'follow_up_1',
              content: soft.text,
              ai_generated: true,
              ai_model: soft.model,
              ai_prompt_tokens: soft.tokens_in,
              ai_completion_tokens: soft.tokens_out,
              sent_at: new Date().toISOString(),
            });
            logger.info(`Soft follow-up sent to ${lead.full_name}`);
          }
        } catch (err) {
          logger.error(`Failed to send soft follow-up to ${lead.full_name}: ${err.message}`);
        }
      }

      await rateLimiter.shortWait();
    }
  } finally {
    await session.close();
  }
  logger.info('[REPLIES] Done');
}

// ─────────────────────────────────────────
// PIPELINE 5: Retry failed items from dead-letter queue
// ─────────────────────────────────────────
async function runRetryPipeline() {
  logger.info('[RETRY] Processing pending errors...');
  const errors = await db.getPendingErrors(10);
  if (!errors.length) {
    logger.info('[RETRY] No pending errors');
    return { processed: 0 };
  }

  let resolved = 0;
  for (const err of errors) {
    try {
      // Re-run the specific pipeline for the specific lead
      if (err.pipeline === 'scrape' && err.context?.url) {
        // For scrape errors, just mark as resolved — they'll be retried on next scrape run
        await db.markErrorResolved(err.id, 'skipped');
      } else if (err.pipeline === 'connect' && err.lead_id) {
        // Reset lead back to 'new' so it gets picked up in next connect run
        await db.updateLeadStatus(err.lead_id, 'new', {});
        await db.markErrorResolved(err.id, 'retried');
      } else {
        await db.markErrorResolved(err.id, 'skipped');
      }
      resolved++;
    } catch (retryErr) {
      logger.error(`[RETRY] Could not process error ${err.id}: ${retryErr.message}`);
    }
  }
  logger.info(`[RETRY] Resolved ${resolved}/${errors.length} errors`);
  return { processed: errors.length, resolved };
}

module.exports = {
  runScrapePipeline,
  runConnectionPipeline,
  runFollowUpPipeline,
  runReplyPipeline,
  runRetryPipeline,
};
