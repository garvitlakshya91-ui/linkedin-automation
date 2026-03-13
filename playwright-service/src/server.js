require('dotenv').config();
const express = require('express');
const cron = require('node-cron');
const { runScrapePipeline, runConnectionPipeline, runFollowUpPipeline, runReplyPipeline, runRetryPipeline } = require('./pipeline');
const { notifyPipelineError } = require('./notifications');
const db = require('./db');
const logger = require('./logger');

const app = express();
app.use(express.json());

// ─────────────────────────────────────────
// HEALTH CHECK
// ─────────────────────────────────────────
app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// ─────────────────────────────────────────
// MANUAL TRIGGERS (for n8n webhooks)
// ─────────────────────────────────────────
app.post('/run/scrape', async (req, res) => {
  const { campaign_id } = req.body;
  if (!campaign_id) return res.status(400).json({ error: 'campaign_id required' });
  res.json({ started: true, campaign_id });
  // skipJitter=true — manual API calls start immediately; cron calls go through jitter
  runScrapePipeline(campaign_id, { skipJitter: true }).catch(err => {
    logger.error('Scrape pipeline error:', err);
    notifyPipelineError('scrape', campaign_id, err);
  });
});

app.post('/run/connect', async (req, res) => {
  const { campaign_id } = req.body;
  if (!campaign_id) return res.status(400).json({ error: 'campaign_id required' });
  res.json({ started: true, campaign_id });
  runConnectionPipeline(campaign_id, { skipJitter: true }).catch(err => {
    logger.error('Connect pipeline error:', err);
    notifyPipelineError('connect', campaign_id, err);
  });
});

app.post('/run/followup', async (req, res) => {
  const { campaign_id } = req.body;
  if (!campaign_id) return res.status(400).json({ error: 'campaign_id required' });
  res.json({ started: true, campaign_id });
  runFollowUpPipeline(campaign_id, { skipJitter: true }).catch(err => {
    logger.error('Followup pipeline error:', err);
    notifyPipelineError('followup', campaign_id, err);
  });
});

app.post('/run/replies', async (req, res) => {
  const { campaign_id } = req.body;
  if (!campaign_id) return res.status(400).json({ error: 'campaign_id required' });
  res.json({ started: true, campaign_id });
  runReplyPipeline(campaign_id, { skipJitter: true }).catch(err => {
    logger.error('Reply pipeline error:', err);
    notifyPipelineError('replies', campaign_id, err);
  });
});

app.post('/run/retry', async (req, res) => {
  res.json({ started: true });
  runRetryPipeline().catch(err => {
    logger.error('Retry pipeline error:', err);
    notifyPipelineError('retry', null, err);
  });
});

app.get('/api/errors', async (req, res) => {
  try {
    const data = await db.getPendingErrors(50);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────
// ANALYTICS API (for dashboard)
// ─────────────────────────────────────────
app.get('/api/funnel', async (req, res) => {
  try {
    const data = await db.getFunnelStats();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/metrics/:campaignId', async (req, res) => {
  try {
    const data = await db.getDailyMetrics(req.params.campaignId, 30);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/ab-stats', async (req, res) => {
  try {
    const data = await db.getABTestStats(req.query.campaign_id);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/leads/:campaignId', async (req, res) => {
  try {
    const { status, minScore, limit } = req.query;
    const data = await db.getLeads(req.params.campaignId, { status, minScore, limit });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/campaigns', async (req, res) => {
  try {
    const data = await db.getActiveCampaigns();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────
// CRON SCHEDULES (auto-run pipelines)
// ─────────────────────────────────────────
async function runAllCampaigns(pipeline) {
  try {
    const campaigns = await db.getActiveCampaigns();
    for (const c of campaigns) {
      await pipeline(c.id);
    }
  } catch (err) {
    logger.error('Cron error:', err.message);
  }
}

// Scrape new leads: Mon/Wed/Fri at 8am
cron.schedule('0 8 * * 1,3,5', () => {
  logger.info('[CRON] Running scrape pipeline');
  runAllCampaigns(runScrapePipeline);
});

// Send connections: Mon–Fri at 10am
cron.schedule('0 10 * * 1-5', () => {
  logger.info('[CRON] Running connection pipeline');
  runAllCampaigns(runConnectionPipeline);
});

// Follow-ups: Mon–Fri at 2pm
cron.schedule('0 14 * * 1-5', () => {
  logger.info('[CRON] Running follow-up pipeline');
  runAllCampaigns(runFollowUpPipeline);
});

// Check replies: Mon–Fri at 9am, 12pm, 4pm
cron.schedule('0 9,12,16 * * 1-5', () => {
  logger.info('[CRON] Checking replies');
  runAllCampaigns(runReplyPipeline);
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  logger.info(`Playwright service running on port ${PORT}`);
  logger.info('Cron schedules active');
});
