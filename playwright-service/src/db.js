const { createClient } = require('@supabase/supabase-js');
const logger = require('./logger');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// ── LEADS ──────────────────────────────────────────
async function upsertLead(profileData, campaignId) {
  const { data, error } = await supabase
    .from('leads')
    .upsert({ ...profileData, campaign_id: campaignId }, { onConflict: 'linkedin_url' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateLeadStatus(leadId, status, extra = {}) {
  const { error } = await supabase
    .from('leads')
    .update({ status, ...extra })
    .eq('id', leadId);
  if (error) throw error;
}

async function updateLeadScore(leadId, score, scoreReasons) {
  const { error } = await supabase
    .from('leads')
    .update({ score, score_reasons: scoreReasons })
    .eq('id', leadId);
  if (error) throw error;
}

async function getLeadsForOutreach(campaignId, limit = 10) {
  const { data, error } = await supabase
    .from('leads')
    .select('*')
    .eq('campaign_id', campaignId)
    .eq('status', 'new')
    .gte('score', 50)
    .order('score', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

async function getConnectedLeadsForFollowUp(campaignId, daysAgo = 3) {
  const cutoff = new Date(Date.now() - daysAgo * 86400000).toISOString();
  const { data, error } = await supabase
    .from('leads')
    .select('*')
    .eq('campaign_id', campaignId)
    .eq('status', 'connected')
    .lt('connected_at', cutoff)
    .is('last_messaged_at', null);
  if (error) throw error;
  return data;
}

async function getLeadByLinkedInUrl(url) {
  const { data, error } = await supabase
    .from('leads')
    .select('*')
    .eq('linkedin_url', url)
    .single();
  if (error && error.code !== 'PGRST116') throw error;
  return data;
}

async function getConnectionNoteForLead(leadId) {
  const { data, error } = await supabase
    .from('messages')
    .select('content')
    .eq('lead_id', leadId)
    .eq('message_type', 'connection_note')
    .single();
  if (error && error.code !== 'PGRST116') throw error;
  return data?.content || '';
}

async function getLeadByName(name, campaignId) {
  const { data, error } = await supabase
    .from('leads')
    .select('*')
    .ilike('full_name', `%${name}%`)
    .eq('campaign_id', campaignId)
    .single();
  if (error && error.code !== 'PGRST116') throw error;
  return data;
}

// ── MESSAGES ──────────────────────────────────────────
async function insertMessage(messageData) {
  const { data, error } = await supabase
    .from('messages')
    .insert(messageData)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ── OUTREACH ACTIONS ──────────────────────────────────────────
async function logAction(leadId, actionType, status, metadata = {}, errorMessage = null) {
  const { error } = await supabase.from('outreach_actions').insert({
    lead_id: leadId,
    action_type: actionType,
    status,
    metadata,
    error_message: errorMessage,
  });
  if (error) logger.error('Failed to log action:', error);
}

// ── SCRAPE JOBS ──────────────────────────────────────────
async function createScrapeJob(campaignId, searchUrl) {
  const { data, error } = await supabase
    .from('scrape_jobs')
    .insert({ campaign_id: campaignId, search_url: searchUrl, status: 'pending' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateScrapeJob(jobId, updates) {
  const { error } = await supabase.from('scrape_jobs').update(updates).eq('id', jobId);
  if (error) throw error;
}

// ── DAILY METRICS ──────────────────────────────────────────
async function incrementMetric(campaignId, field) {
  const today = new Date().toISOString().split('T')[0];
  const { error } = await supabase.rpc('increment_metric', {
    p_campaign_id: campaignId,
    p_date: today,
    p_field: field,
  });
  if (error) logger.error('Failed to increment metric:', error);
}

// ── CAMPAIGNS ──────────────────────────────────────────
async function getCampaign(campaignId) {
  const { data, error } = await supabase
    .from('campaigns')
    .select('*')
    .eq('id', campaignId)
    .single();
  if (error) throw error;
  return data;
}

async function getActiveCampaigns() {
  const { data, error } = await supabase
    .from('campaigns')
    .select('*')
    .eq('status', 'active');
  if (error) throw error;
  return data;
}

// ── DASHBOARD / ANALYTICS ──────────────────────────────────────────
async function getFunnelStats() {
  const { data, error } = await supabase.from('funnel_stats').select('*');
  if (error) throw error;
  return data;
}

async function getDailyMetrics(campaignId, days = 30) {
  const from = new Date(Date.now() - days * 86400000).toISOString().split('T')[0];
  const { data, error } = await supabase
    .from('daily_metrics')
    .select('*')
    .eq('campaign_id', campaignId)
    .gte('date', from)
    .order('date', { ascending: true });
  if (error) throw error;
  return data;
}

async function getLeads(campaignId, filters = {}) {
  let query = supabase.from('leads').select('*').eq('campaign_id', campaignId);
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.minScore) query = query.gte('score', filters.minScore);
  query = query.order('score', { ascending: false }).limit(parseInt(filters.limit) || 50);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

module.exports = {
  upsertLead, updateLeadStatus, updateLeadScore,
  getLeadsForOutreach, getConnectedLeadsForFollowUp, getLeadByLinkedInUrl,
  getConnectionNoteForLead, getLeadByName,
  insertMessage, logAction,
  createScrapeJob, updateScrapeJob,
  incrementMetric,
  getCampaign, getActiveCampaigns,
  getFunnelStats, getDailyMetrics, getLeads,
};
