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
async function generateConnectionNote(lead) {
  const prompt = `You are writing a LinkedIn connection request note for Cursus AI, an AI automation agency for SMBs based in the UK.

Lead profile:
- Name: ${lead.first_name} ${lead.last_name}
- Title: ${lead.current_title}
- Company: ${lead.current_company}
- Industry: ${lead.industry}
- Headline: ${lead.headline}
- Summary snippet: ${(lead.summary || '').substring(0, 300)}

Write a SHORT, personal, non-salesy LinkedIn connection note (max 280 chars).
Rules:
- Address them by first name
- Reference something specific from their profile (title, company, or industry)
- ONE brief mention of what Cursus AI does (AI automation for SMBs)
- No pitch, no CTA, just a genuine reason to connect
- Conversational and human, never corporate
- End without a question
- Output only the message text, nothing else`;

  const response = await client.chat.completions.create({
    model: MODEL,
    max_tokens: 200,
    messages: [{ role: 'user', content: prompt }],
  });

  const text = response.choices[0].message.content.trim();

  return {
    text: text.substring(0, 300),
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

Lead: ${leadContext.first_name} ${leadContext.last_name}, ${leadContext.current_title}
Reply: "${replyText}"

Classify as ONE of:
- interested: They want to know more, asked a question about services, or expressed positive intent
- not_now: Not the right time, busy, but not hostile (e.g. "maybe next quarter")
- not_interested: Clear no, unsubscribe, or hostile
- question: Asking a specific question that needs an answer
- out_of_office: Auto-reply or OOO message
- referral: Referring to another person or department
- other: Doesn't fit above

Respond with JSON only:
{
  "classification": "<one of the above>",
  "confidence": <0.0 to 1.0>,
  "reasoning": "<one sentence>",
  "suggested_action": "<what to do next, one sentence>"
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
      confidence: 0.5,
      reasoning: 'Could not parse classification',
      suggested_action: 'Review manually',
    };
  }
}

// ─────────────────────────────────────────
// LEAD SCORING
// ─────────────────────────────────────────
async function scoreLead(lead) {
  const prompt = `Score this LinkedIn lead for Cursus AI (UK AI automation agency targeting SMB decision-makers).

ICP: Founders, CEOs, COOs, MDs, Operations Directors, Sales Directors at UK SMBs (5-200 employees) in professional services, construction, recruitment, property, or e-commerce.

Lead:
- Name: ${lead.first_name} ${lead.last_name}
- Title: ${lead.current_title}
- Company: ${lead.current_company}
- Industry: ${lead.industry}
- Location: ${lead.location}
- Headline: ${lead.headline}

Score 0-100 and explain why. Respond with JSON only:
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

module.exports = { generateConnectionNote, generateFollowUp, classifyReply, scoreLead };
