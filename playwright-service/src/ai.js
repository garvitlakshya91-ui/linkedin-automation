const OpenAI = require('openai');
const logger = require('./logger');

function parseJSON(text) {
  // Strip markdown code fences that LLMs sometimes wrap JSON in
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return JSON.parse(cleaned);
}

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const MODEL = 'gpt-4o-mini';

// ─────────────────────────────────────────
// PERSONALISED CONNECTION NOTE
// ─────────────────────────────────────────
async function generateConnectionNote(lead, variant = 'A') {
  const baseContext = `Lead profile:
- Name: ${lead.first_name} ${lead.last_name}
- Title: ${lead.current_title}
- Company: ${lead.current_company}
- Industry: ${lead.industry}
- Headline: ${lead.headline}
- Summary snippet: ${(lead.summary || '').substring(0, 300)}`;

  const variants = {
    A: `You are writing a LinkedIn connection request note for Cursus AI, an AI automation agency for SMBs based in the UK.

${baseContext}
${lead._tone ? `Tone: ${lead._tone}` : ''}

Write a SHORT, personal, non-salesy LinkedIn connection note (max 190 chars, strict limit).
Rules:
- Address them by first name
- Reference something specific from their profile (title, company, or industry)
- ONE brief mention of what Cursus AI does (AI automation for SMBs)
- No pitch, no CTA, just a genuine reason to connect
- Conversational and human, never corporate
- End without a question
- Output only the message text, nothing else`,

    B: `You are writing a LinkedIn connection request note for Cursus AI, an AI automation agency for SMBs based in the UK.

${baseContext}
${lead._tone ? `Tone: ${lead._tone}` : ''}

Write a SHORT, curiosity-driven LinkedIn connection note (max 190 chars, strict limit).
Rules:
- Address them by first name
- Lead with an observation about their industry or company (something insightful, not generic)
- Do NOT mention Cursus AI or what you do — just express genuine interest in their work
- End with a reason to connect that feels natural (shared interest, mutual relevance)
- Conversational and human, never corporate
- Output only the message text, nothing else`,
  };

  const response = await client.chat.completions.create({
    model: MODEL,
    max_tokens: 200,
    messages: [{ role: 'user', content: variants[variant] || variants.A }],
  });

  const text = response.choices[0].message.content.trim();

  return {
    text: text.substring(0, 200),
    variant,
    tokens_in: response.usage.prompt_tokens,
    tokens_out: response.usage.completion_tokens,
    model: response.model,
  };
}

// ─────────────────────────────────────────
// FOLLOW-UP MESSAGES
// ─────────────────────────────────────────
async function generateFollowUp(lead, followUpNumber, connectionNote) {
  const sequences = {
    1: `You are writing the FIRST follow-up message after connecting on LinkedIn for Cursus AI.
Context: They accepted our connection request. We sent this connection note: "${connectionNote}"

Lead: ${lead.first_name} ${lead.last_name}, ${lead.current_title} at ${lead.current_company}

Write a short follow-up (max 500 chars) that:
- Thanks them for connecting (briefly)
- References what Cursus AI does: we build custom AI agents and automated workflows for SMBs that eliminate repetitive manual work
- Mentions a specific pain point relevant to their role (e.g. manual data entry, slow lead follow-up, repetitive tasks)
- Ends with a soft open question (not a hard pitch)
- Conversational, not corporate`,

    2: `You are writing the SECOND follow-up for Cursus AI (sent if no reply after 3 days).
Lead: ${lead.first_name} ${lead.last_name}, ${lead.current_title} at ${lead.current_company}

Write a VALUE-ADD message (max 500 chars) that:
- Shares a specific, relevant stat or result (e.g. "Most clients save 15+ hours/week after their first automation")
- References their specific industry or role to make it feel personal
- Doesn't beg for a reply, just adds value
- Ends with a very low-friction offer (e.g. "Happy to share a quick breakdown if useful")`,

    3: `You are writing the FINAL follow-up for Cursus AI (last attempt if no reply).
Lead: ${lead.first_name} ${lead.last_name}, ${lead.current_title} at ${lead.current_company}

Write a SHORT breakup message (max 300 chars) that:
- Is completely pressure-free
- Says you won't bother them again
- Leaves the door open (e.g. "if timing ever changes")
- Is warm and human, not passive-aggressive`,
  };

  const response = await client.chat.completions.create({
    model: MODEL,
    max_tokens: 300,
    messages: [{ role: 'user', content: sequences[followUpNumber] }],
  });

  return {
    text: response.choices[0].message.content.trim(),
    tokens_in: response.usage.prompt_tokens,
    tokens_out: response.usage.completion_tokens,
    model: response.model,
  };
}

// ─────────────────────────────────────────
// REPLY CLASSIFIER
// ─────────────────────────────────────────
async function classifyReply(replyText, leadContext) {
  const prompt = `Classify this LinkedIn reply received by Cursus AI (AI automation agency).

Lead: ${leadContext.first_name} ${leadContext.last_name}, ${leadContext.current_title} at ${leadContext.current_company}
Reply: "${replyText}"

Classify the reply intent precisely. Pick ONE primary classification and ONE intent signal.

Primary classification (pick one):
- interested: Wants to know more, positive intent, open to a call
- not_now: Not the right time but not hostile (e.g. "maybe next quarter", "busy this month")
- not_interested: Clear no, unsubscribe, hostile, or explicitly not a fit
- question: Asking a specific question that needs a direct answer
- out_of_office: Auto-reply or OOO message
- referral: Referred to another person or department (extract referral name if present)
- competitor: Already using a competitor or has an in-house solution
- wrong_person: Not the right contact but may be helpful
- other: Doesn't fit above

Intent signal (pick one):
- book_meeting: Ready to schedule a call
- wants_info: Wants more details before committing
- price_check: Asking about pricing/costs
- timing_later: Interested but not now
- hard_no: Definitive rejection
- passive: Non-committal acknowledgment
- redirect: Pointing to someone else

Respond with JSON only:
{
  "classification": "<primary classification>",
  "intent_signal": "<intent signal>",
  "confidence": <0.0 to 1.0>,
  "reasoning": "<one sentence>",
  "suggested_action": "<specific next step>",
  "referral_name": "<name if referral, else null>",
  "follow_up_priority": "<high|medium|low|none>"
}`;

  const response = await client.chat.completions.create({
    model: MODEL,
    max_tokens: 200,
    messages: [{ role: 'user', content: prompt }],
  });

  try {
    const json = parseJSON(response.choices[0].message.content);
    return { ...json, tokens_in: response.usage.prompt_tokens, tokens_out: response.usage.completion_tokens };
  } catch {
    return {
      classification: 'other',
      intent_signal: 'passive',
      confidence: 0.5,
      reasoning: 'Could not parse classification',
      suggested_action: 'Review manually',
      referral_name: null,
      follow_up_priority: 'medium',
    };
  }
}

// ─────────────────────────────────────────
// LEAD SCORING
// ─────────────────────────────────────────
async function scoreLead(lead, enrichment = {}, icpConfig = null) {
  const defaultICP = 'Founders, CEOs, COOs, MDs, Operations Directors, Sales Directors at UK SMBs (5-200 employees) in professional services, construction, recruitment, property, or e-commerce.';

  const enrichmentBlock = Object.keys(enrichment).length > 0 ? `
Enrichment data:
- Estimated company size: ${enrichment.estimated_company_size || 'unknown'}
- Company type: ${enrichment.company_type || 'unknown'}
- Industry: ${enrichment.estimated_industry || 'unknown'}
- Funding: ${enrichment.funding_stage || 'unknown'}
- Decision maker: ${enrichment.decision_maker ?? 'unknown'}
- Tech stack: ${(enrichment.likely_tech_stack || []).join(', ') || 'unknown'}` : '';

  const prompt = `Score this LinkedIn lead for Cursus AI (UK AI automation agency targeting SMB decision-makers).

ICP: ${icpConfig || defaultICP}

Lead:
- Name: ${lead.first_name} ${lead.last_name}
- Title: ${lead.current_title}
- Company: ${lead.current_company}
- Industry: ${lead.industry}
- Location: ${lead.location}
- Headline: ${lead.headline}
${enrichmentBlock}

Score 0-100 and explain why. Weight decision-maker title (30%), company size fit (25%), industry fit (20%), location (15%), enrichment signals (10%).

Respond with JSON only:
{
  "score": <0-100>,
  "reasons": ["reason 1", "reason 2", "reason 3"],
  "icp_fit": "<strong|moderate|weak>",
  "recommended_action": "<connect|skip>"
}`;

  const response = await client.chat.completions.create({
    model: MODEL,
    max_tokens: 200,
    messages: [{ role: 'user', content: prompt }],
  });

  try {
    const json = parseJSON(response.choices[0].message.content);
    return { ...json, tokens_in: response.usage.prompt_tokens, tokens_out: response.usage.completion_tokens };
  } catch {
    return { score: 50, reasons: ['Parse error'], icp_fit: 'moderate', recommended_action: 'connect' };
  }
}

// ─────────────────────────────────────────
// WARM RESPONSE (positive reply → Calendly handoff)
// ─────────────────────────────────────────
async function generateWarmResponse(lead, replyText, calendlyUrl) {
  const prompt = `You are replying on behalf of Cursus AI to a POSITIVE LinkedIn response.

Lead: ${lead.first_name} ${lead.last_name}, ${lead.current_title} at ${lead.current_company}
Their reply: "${replyText}"
${calendlyUrl ? `Calendly link: ${calendlyUrl}` : ''}

Write a warm, brief reply (max 400 chars) that:
- Acknowledges what they said specifically
- Expresses genuine enthusiasm (not over-the-top)
${calendlyUrl ? '- Naturally includes the Calendly link for booking a quick chat' : '- Suggests a quick call this week'}
- Keeps it conversational and human
- Output only the message text, nothing else`;

  const response = await client.chat.completions.create({
    model: MODEL,
    max_tokens: 250,
    messages: [{ role: 'user', content: prompt }],
  });

  return {
    text: response.choices[0].message.content.trim(),
    tokens_in: response.usage.prompt_tokens,
    tokens_out: response.usage.completion_tokens,
    model: response.model,
  };
}

// ─────────────────────────────────────────
// SOFT FOLLOW-UP (for neutral/not_now replies)
// ─────────────────────────────────────────
async function generateNeutralFollowUp(lead, replyText) {
  const prompt = `You are replying on behalf of Cursus AI to a neutral/lukewarm LinkedIn response.

Lead: ${lead.first_name} ${lead.last_name}, ${lead.current_title} at ${lead.current_company}
Their reply: "${replyText}"

Write a soft, low-pressure reply (max 350 chars) that:
- Acknowledges their response respectfully
- Doesn't push or pressure
- Offers to share a useful resource or case study relevant to their role
- Leaves the door open without being needy
- Output only the message text, nothing else`;

  const response = await client.chat.completions.create({
    model: MODEL,
    max_tokens: 200,
    messages: [{ role: 'user', content: prompt }],
  });

  return {
    text: response.choices[0].message.content.trim(),
    tokens_in: response.usage.prompt_tokens,
    tokens_out: response.usage.completion_tokens,
    model: response.model,
  };
}

module.exports = {
  generateConnectionNote,
  generateFollowUp,
  classifyReply,
  scoreLead,
  generateWarmResponse,
  generateNeutralFollowUp,
};
