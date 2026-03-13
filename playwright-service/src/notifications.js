const axios = require('axios');
const logger = require('./logger');

const SLACK_WEBHOOK_URL = process.env.SLACK_WEBHOOK_URL;

async function sendSlackAlert({ title, text, color = '#36a64f', fields = [] }) {
  if (!SLACK_WEBHOOK_URL) {
    logger.warn('SLACK_WEBHOOK_URL not configured — skipping alert');
    return;
  }
  try {
    await axios.post(SLACK_WEBHOOK_URL, {
      attachments: [
        {
          fallback: title,
          color,
          title,
          text,
          fields: fields.map(f => ({ title: f.title, value: f.value, short: f.short ?? true })),
          ts: Math.floor(Date.now() / 1000),
        },
      ],
    });
    logger.info(`Slack alert sent: ${title}`);
  } catch (err) {
    logger.error(`Slack alert failed: ${err.message}`);
  }
}

async function notifyPositiveReply(lead, replyText, classification) {
  await sendSlackAlert({
    title: `:fire: Positive reply from ${lead.full_name}`,
    text: `"${replyText.substring(0, 300)}"`,
    color: '#2eb886',
    fields: [
      { title: 'Title', value: lead.current_title || 'N/A' },
      { title: 'Company', value: lead.current_company || 'N/A' },
      { title: 'Confidence', value: `${(classification.confidence * 100).toFixed(0)}%` },
      { title: 'LinkedIn', value: lead.linkedin_url },
    ],
  });
}

async function notifyPipelineError(pipeline, campaignId, error) {
  await sendSlackAlert({
    title: `:rotating_light: Pipeline failure: ${pipeline}`,
    text: error.message || String(error),
    color: '#e01e5a',
    fields: [
      { title: 'Campaign', value: campaignId },
      { title: 'Pipeline', value: pipeline },
    ],
  });
}

module.exports = { sendSlackAlert, notifyPositiveReply, notifyPipelineError };
