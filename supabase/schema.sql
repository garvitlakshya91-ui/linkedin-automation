-- LinkedIn Automation Schema for Cursus AI
-- Run this in your Supabase SQL editor

-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- ─────────────────────────────────────────
-- CAMPAIGNS
-- ─────────────────────────────────────────
create table campaigns (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  status text not null default 'active' check (status in ('active', 'paused', 'completed')),
  target_industry text,
  target_title text[],
  target_company_size text,
  target_location text,
  search_url text,
  daily_connection_limit int default 25,
  -- Campaign-level configuration (#7 smarter segmentation)
  message_tone text default 'conversational' check (message_tone in ('formal', 'conversational', 'casual')),
  icp_definition text, -- Free-text ICP criteria passed to the scoring prompt
  follow_up_cadence jsonb default '{"1": 1, "2": 4, "3": 10}',
  message_template text,
  follow_up_days int default 3,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- ─────────────────────────────────────────
-- LEADS
-- ─────────────────────────────────────────
create table leads (
  id uuid primary key default uuid_generate_v4(),
  campaign_id uuid references campaigns(id) on delete set null,
  linkedin_url text unique not null,
  linkedin_id text,
  first_name text,
  last_name text,
  full_name text,
  headline text,
  current_title text,
  current_company text,
  company_size text,
  industry text,
  location text,
  connections_count int,
  profile_picture_url text,
  summary text,
  email text,
  phone text,
  -- Enrichment (#4)
  company_website text,
  company_linkedin_url text,
  estimated_revenue text,
  tech_stack text[],
  enrichment_data jsonb,
  -- Scoring
  score int default 0 check (score >= 0 and score <= 100),
  score_reasons jsonb,
  -- A/B Testing (#5)
  ab_variant text check (ab_variant in ('A', 'B')),
  -- Multi-touch state machine (#3)
  follow_up_stage int default 0,
  -- Status (expanded for multi-touch + classification)
  status text not null default 'new' check (status in (
    'new', 'connection_sent', 'connected',
    'follow_up_1_sent', 'follow_up_2_sent', 'follow_up_3_sent',
    'messaged', 'replied', 'interested', 'not_interested', 'not_now',
    'booked', 'churned', 'disqualified'
  )),
  connection_sent_at timestamptz,
  connected_at timestamptz,
  last_messaged_at timestamptz,
  last_replied_at timestamptz,
  -- Raw data
  raw_profile jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- ─────────────────────────────────────────
-- MESSAGES
-- ─────────────────────────────────────────
create table messages (
  id uuid primary key default uuid_generate_v4(),
  lead_id uuid references leads(id) on delete cascade,
  campaign_id uuid references campaigns(id) on delete set null,
  direction text not null check (direction in ('outbound', 'inbound')),
  message_type text not null check (message_type in (
    'connection_note', 'follow_up_1', 'follow_up_2', 'follow_up_3', 'reply',
    'warm_response', 'neutral_followup'
  )),
  content text not null,
  -- AI classification (for inbound) — expanded (#9)
  reply_classification text check (reply_classification in (
    'interested', 'not_now', 'not_interested', 'question',
    'out_of_office', 'referral', 'competitor', 'wrong_person', 'other'
  )),
  intent_signal text check (intent_signal in (
    'book_meeting', 'wants_info', 'price_check', 'timing_later',
    'hard_no', 'passive', 'redirect'
  )),
  classification_confidence float,
  classification_reasoning text,
  referral_name text,
  follow_up_priority text check (follow_up_priority in ('high', 'medium', 'low', 'none')),
  -- AI generation metadata
  ai_generated boolean default false,
  ai_model text,
  ai_prompt_tokens int,
  ai_completion_tokens int,
  ab_variant text check (ab_variant in ('A', 'B')),
  sent_at timestamptz,
  created_at timestamptz default now()
);

-- ─────────────────────────────────────────
-- SCRAPE JOBS
-- ─────────────────────────────────────────
create table scrape_jobs (
  id uuid primary key default uuid_generate_v4(),
  campaign_id uuid references campaigns(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'running', 'completed', 'failed')),
  search_url text not null,
  pages_scraped int default 0,
  leads_found int default 0,
  leads_added int default 0,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz default now()
);

-- ─────────────────────────────────────────
-- OUTREACH ACTIONS (audit log)
-- ─────────────────────────────────────────
create table outreach_actions (
  id uuid primary key default uuid_generate_v4(),
  lead_id uuid references leads(id) on delete cascade,
  action_type text not null check (action_type in (
    'profile_viewed', 'connection_sent', 'connection_accepted',
    'message_sent', 'reply_received', 'meeting_booked'
  )),
  status text not null check (status in ('success', 'failed', 'skipped')),
  metadata jsonb,
  error_message text,
  executed_at timestamptz default now()
);

-- ─────────────────────────────────────────
-- DAILY METRICS (for dashboard)
-- ─────────────────────────────────────────
create table daily_metrics (
  id uuid primary key default uuid_generate_v4(),
  campaign_id uuid references campaigns(id) on delete cascade,
  date date not null,
  connections_sent int default 0,
  connections_accepted int default 0,
  messages_sent int default 0,
  replies_received int default 0,
  interested_count int default 0,
  meetings_booked int default 0,
  unique(campaign_id, date)
);

-- ─────────────────────────────────────────
-- PIPELINE ERRORS — dead-letter queue (#6)
-- ─────────────────────────────────────────
create table pipeline_errors (
  id uuid primary key default uuid_generate_v4(),
  pipeline text not null,
  campaign_id uuid references campaigns(id) on delete set null,
  lead_id uuid references leads(id) on delete set null,
  error_message text not null,
  error_stack text,
  context jsonb default '{}',
  status text not null default 'pending' check (status in ('pending', 'retried', 'skipped', 'resolved')),
  resolved_at timestamptz,
  created_at timestamptz default now()
);

-- ─────────────────────────────────────────
-- INDEXES
-- ─────────────────────────────────────────
create index idx_leads_campaign on leads(campaign_id);
create index idx_leads_status on leads(status);
create index idx_leads_score on leads(score desc);
create index idx_leads_variant on leads(ab_variant);
create index idx_messages_lead on messages(lead_id);
create index idx_messages_classification on messages(reply_classification);
create index idx_outreach_lead on outreach_actions(lead_id);
create index idx_daily_metrics_date on daily_metrics(date desc);
create index idx_pipeline_errors_status on pipeline_errors(status);

-- ─────────────────────────────────────────
-- AUTO-UPDATE updated_at
-- ─────────────────────────────────────────
create or replace function update_updated_at()
returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql;

create trigger trg_leads_updated before update on leads
  for each row execute function update_updated_at();
create trigger trg_campaigns_updated before update on campaigns
  for each row execute function update_updated_at();

-- ─────────────────────────────────────────
-- RPC: increment_metric (upsert daily metrics)
-- ─────────────────────────────────────────
create or replace function increment_metric(
  p_campaign_id uuid,
  p_date date,
  p_field text
)
returns void as $$
begin
  insert into daily_metrics (campaign_id, date)
  values (p_campaign_id, p_date)
  on conflict (campaign_id, date) do nothing;

  execute format(
    'update daily_metrics set %I = %I + 1 where campaign_id = $1 and date = $2',
    p_field, p_field
  ) using p_campaign_id, p_date;
end;
$$ language plpgsql;

-- ─────────────────────────────────────────
-- ANALYTICS VIEWS (#8)
-- ─────────────────────────────────────────

-- Full funnel view
create or replace view funnel_stats as
select
  c.id as campaign_id,
  c.name as campaign_name,
  count(l.id) as total_leads,
  count(l.id) filter (where l.score >= 50) as scored_above_threshold,
  count(l.id) filter (where l.status in ('connection_sent','connected','follow_up_1_sent','follow_up_2_sent','follow_up_3_sent','messaged','replied','interested','not_now','booked','churned')) as connections_sent,
  count(l.id) filter (where l.status in ('connected','follow_up_1_sent','follow_up_2_sent','follow_up_3_sent','messaged','replied','interested','not_now','booked','churned')) as connected,
  count(l.id) filter (where l.status in ('follow_up_1_sent','follow_up_2_sent','follow_up_3_sent','messaged','replied','interested','not_now','booked','churned')) as messaged,
  count(l.id) filter (where l.status in ('replied','interested','not_now','booked')) as replied,
  count(l.id) filter (where l.status = 'interested') as interested,
  count(l.id) filter (where l.status = 'booked') as booked,
  count(l.id) filter (where l.status = 'churned') as churned,
  round(100.0 * count(l.id) filter (where l.status in ('connected','follow_up_1_sent','follow_up_2_sent','follow_up_3_sent','messaged','replied','interested','not_now','booked','churned'))
    / nullif(count(l.id) filter (where l.status != 'disqualified'), 0), 1) as acceptance_rate,
  round(100.0 * count(l.id) filter (where l.status in ('replied','interested','not_now','booked'))
    / nullif(count(l.id) filter (where l.status in ('connected','follow_up_1_sent','follow_up_2_sent','follow_up_3_sent','messaged','replied','interested','not_now','booked','churned')), 0), 1) as reply_rate,
  round(100.0 * count(l.id) filter (where l.status = 'booked')
    / nullif(count(l.id) filter (where l.status in ('replied','interested','booked')), 0), 1) as booking_rate
from campaigns c
left join leads l on l.campaign_id = c.id
group by c.id, c.name;

-- A/B test comparison view (#5)
create or replace view ab_test_stats as
select
  l.campaign_id,
  l.ab_variant,
  count(*) as total_sent,
  count(*) filter (where l.status in ('connected','follow_up_1_sent','follow_up_2_sent','follow_up_3_sent','messaged','replied','interested','not_now','booked','churned')) as accepted,
  count(*) filter (where l.status in ('replied','interested','not_now','booked')) as replied,
  count(*) filter (where l.status = 'interested') as interested,
  round(100.0 * count(*) filter (where l.status in ('connected','follow_up_1_sent','follow_up_2_sent','follow_up_3_sent','messaged','replied','interested','not_now','booked','churned'))
    / nullif(count(*), 0), 1) as acceptance_rate,
  round(100.0 * count(*) filter (where l.status in ('replied','interested','not_now','booked'))
    / nullif(count(*) filter (where l.status in ('connected','follow_up_1_sent','follow_up_2_sent','follow_up_3_sent','messaged','replied','interested','not_now','booked','churned')), 0), 1) as reply_rate
from leads l
where l.ab_variant is not null
group by l.campaign_id, l.ab_variant;

-- Reply intent distribution view (#9)
create or replace view reply_intent_stats as
select
  m.campaign_id,
  m.reply_classification,
  m.intent_signal,
  count(*) as total,
  round(avg(m.classification_confidence)::numeric, 2) as avg_confidence
from messages m
where m.direction = 'inbound' and m.reply_classification is not null
group by m.campaign_id, m.reply_classification, m.intent_signal;
