const BrowserSession = require('./browser');
const LinkedInScraper = require('./scraper');
const LinkedInOutreach = require('./outreach');
const { generateConnectionNote, generateFollowUp, classifyReply, scoreLead } = require('./ai');
const db = require('./db');
const RateLimiter = require('./rateLimiter');
const logger = require('./logger');

const rateLimiter = new RateLimiter(parseInt(process.env.DAILY_CONNECTION_LIMIT || '25'));

// ─────────────────────────────────────────
// PIPELINE 1: Scrape + Score + Store leads
// ─────────────────────────────────────────
async function runScrapePipeline(campaignId) {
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
      // Skip already-known leads
      const existing = await db.getLeadByLinkedInUrl(url);
      if (existing) continue;

      await rateLimiter.mediumWait();

      // Step 2: Scrape full profile
      const profile = await scraper.scrapeProfile(url);
      if (!profile?.full_name) continue;

      // Step 3: AI scoring
      const scoring = await scoreLead(profile);

      // Step 4: Store in Supabase
      await db.upsertLead(
        {
          ...profile,
          score: scoring.score,
          score_reasons: { reasons: scoring.reasons, icp_fit: scoring.icp_fit },
          raw_profile: profile,
        },
        campaignId
      );

      added++;
      logger.info(`Added lead: ${profile.full_name} (score: ${scoring.score})`);

      if (added % 5 === 0) await rateLimiter.batchWait();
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
async function runConnectionPipeline(campaignId) {
  logger.info(`[CONNECT] Starting for campaign ${campaignId}`);

  if (!rateLimiter.canProceed()) {
    logger.warn('[CONNECT] Daily limit reached, skipping');
    return;
  }

  const leads = await db.getLeadsForOutreach(campaignId, rateLimiter.remaining());
  if (!leads.length) {
    logger.info('[CONNECT] No leads ready for outreach');
    return;
  }

  const session = new BrowserSession();
  try {
    await session.launch(true);
    await session.ensureLoggedIn();
    const outreach = new LinkedInOutreach(session);

    for (const lead of leads) {
      if (!rateLimiter.canProceed()) break;

      // Generate personalised connection note
      const { text: note, tokens_in, tokens_out, model } = await generateConnectionNote(lead);
      logger.info(`Generated note for ${lead.first_name}: "${note.substring(0, 60)}..."`);

      await rateLimiter.wait(30000, 70000); // 30–70s between requests

      const result = await outreach.sendConnectionRequest(lead.linkedin_url, note);

      if (result.success) {
        rateLimiter.increment();
        await db.updateLeadStatus(lead.id, 'connection_sent', {
          connection_sent_at: new Date().toISOString(),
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
        await db.logAction(lead.id, 'connection_sent', 'success', { note });
        await db.incrementMetric(campaignId, 'connections_sent');
      } else if (result.skipped) {
        if (result.reason === 'connected') {
          await db.updateLeadStatus(lead.id, 'connected', {
            connected_at: new Date().toISOString(),
          });
        }
        await db.logAction(lead.id, 'connection_sent', 'skipped', { reason: result.reason });
      } else {
        await db.logAction(lead.id, 'connection_sent', 'failed', {}, result.reason);
      }
    }
  } finally {
    await session.close();
  }
  logger.info('[CONNECT] Done');
}

// ─────────────────────────────────────────
// PIPELINE 3: Follow-up Messages
// ─────────────────────────────────────────
async function runFollowUpPipeline(campaignId) {
  logger.info(`[FOLLOWUP] Starting for campaign ${campaignId}`);

  const leads = await db.getConnectedLeadsForFollowUp(campaignId, 3);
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
      // Get connection note that was sent originally
      const connectionNote = await db.getConnectionNoteForLead(lead.id);
      const { text: followUpText, tokens_in, tokens_out, model } = await generateFollowUp(lead, 1, connectionNote);

      await rateLimiter.wait(45000, 90000);

      const result = await outreach.sendMessage(lead.linkedin_url, followUpText);

      if (result.success) {
        await db.updateLeadStatus(lead.id, 'messaged', {
          last_messaged_at: new Date().toISOString(),
        });
        await db.insertMessage({
          lead_id: lead.id,
          campaign_id: campaignId,
          direction: 'outbound',
          message_type: 'follow_up_1',
          content: followUpText,
          ai_generated: true,
          ai_model: model,
          ai_prompt_tokens: tokens_in,
          ai_completion_tokens: tokens_out,
          sent_at: new Date().toISOString(),
        });
        await db.incrementMetric(campaignId, 'messages_sent');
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
async function runReplyPipeline(campaignId) {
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
        not_now: 'replied',
        referral: 'replied',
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
      if (classification.classification === 'interested') {
        await db.incrementMetric(campaignId, 'interested_count');
      }

      await rateLimiter.shortWait();
    }
  } finally {
    await session.close();
  }
  logger.info('[REPLIES] Done');
}

module.exports = {
  runScrapePipeline,
  runConnectionPipeline,
  runFollowUpPipeline,
  runReplyPipeline,
};
