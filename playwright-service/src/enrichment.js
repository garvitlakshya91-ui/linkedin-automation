const OpenAI = require('openai');
const logger = require('./logger');

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const MODEL = 'gpt-4o-mini';

function parseJSON(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return JSON.parse(cleaned);
}

/**
 * Enrich a lead profile using LLM world knowledge.
 * This is cheaper and faster than calling Apollo/Clearbit APIs —
 * gpt-4o-mini has enough training data to estimate company size,
 * industry vertical, and tech indicators for well-known SMBs.
 *
 * Falls back gracefully if the company is unknown.
 */
async function enrichLead(profile) {
  if (!profile.current_company) return {};

  const prompt = `You are a B2B data enrichment assistant. Given a LinkedIn profile, estimate company-level data.

Person: ${profile.full_name}
Title: ${profile.current_title || 'N/A'}
Company: ${profile.current_company}
Location: ${profile.location || 'N/A'}
Headline: ${profile.headline || 'N/A'}

Estimate the following about "${profile.current_company}". If you genuinely don't know, use null.
Respond with JSON only:
{
  "estimated_company_size": "<1-10|11-50|51-200|201-500|500+|null>",
  "estimated_industry": "<string or null>",
  "company_type": "<startup|smb|mid-market|enterprise|agency|consultancy|null>",
  "likely_tech_stack": ["<tool1>", "<tool2>"],
  "funding_stage": "<bootstrapped|seed|series_a|series_b+|public|null>",
  "decision_maker": <true or false>,
  "enrichment_confidence": <0.0 to 1.0>
}`;

  try {
    const response = await client.chat.completions.create({
      model: MODEL,
      max_tokens: 200,
      messages: [{ role: 'user', content: prompt }],
    });

    const result = parseJSON(response.choices[0].message.content);
    logger.info(`Enriched ${profile.current_company}: size=${result.estimated_company_size}, type=${result.company_type}`);
    return result;
  } catch (err) {
    logger.warn(`Enrichment failed for ${profile.current_company}: ${err.message}`);
    return {};
  }
}

module.exports = { enrichLead };
