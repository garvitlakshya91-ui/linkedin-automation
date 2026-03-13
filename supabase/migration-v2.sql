-- Migration v2: Run this in Supabase SQL editor if you already have v1 tables
-- This adds all new columns, tables, and views for features #1-#10

-- ── Campaigns: new columns ───────────────────────────
alter table campaigns add column if not exists message_tone text default 'conversational';
alter table campaigns add column if not exists icp_definition text;
alter table campaigns add column if not exists follow_up_cadence jsonb default '{"1": 1, "2": 4, "3": 10}';

-- ── Leads: new columns ──────────────────────────────
alter table leads add column if not exists enrichment_data jsonb;
alter table leads add column if not exists ab_variant text;
alter table leads add column if not exists follow_up_stage int default 0;

-- Expand status enum (drop and re-add check constraint)
alter table leads drop constraint if exists leads_status_check;
alter table leads add constraint leads_status_check check (status in (
  'new', 'connection_sent', 'connected',
  'follow_up_1_sent', 'follow_up_2_sent', 'follow_up_3_sent',
  'messaged', 'replied', 'interested', 'not_interested', 'not_now',
  'booked', 'churned', 'disqualified'
));

-- ── Messages: new columns ───────────────────────────
alter table messages add column if not exists intent_signal text;
alter table messages add column if not exists referral_name text;
alter table messages add column if not exists follow_up_priority text;
alter table messages add column if not exists ab_variant text;

-- Expand message_type
alter table messages drop constraint if exists messages_message_type_check;
alter table messages add constraint messages_message_type_check check (message_type in (
  'connection_note', 'follow_up_1', 'follow_up_2', 'follow_up_3', 'reply',
  'warm_response', 'neutral_followup'
));

-- Expand reply_classification
alter table messages drop constraint if exists messages_reply_classification_check;
alter table messages add constraint messages_reply_classification_check check (reply_classification in (
  'interested', 'not_now', 'not_interested', 'question',
  'out_of_office', 'referral', 'competitor', 'wrong_person', 'other'
));

-- ── Pipeline errors table (new) ─────────────────────
create table if not exists pipeline_errors (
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

-- ── New indexes ──────────────────────────────────────
create index if not exists idx_leads_variant on leads(ab_variant);
create index if not exists idx_messages_classification on messages(reply_classification);
create index if not exists idx_pipeline_errors_status on pipeline_errors(status);

-- ── increment_metric RPC ─────────────────────────────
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

-- ── Updated views ────────────────────────────────────
-- Must drop first — CREATE OR REPLACE cannot rename view columns
drop view if exists funnel_stats cascade;
drop view if exists ab_test_stats cascade;
drop view if exists reply_intent_stats cascade;

create view funnel_stats as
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

create view ab_test_stats as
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

create view reply_intent_stats as
select
  m.campaign_id,
  m.reply_classification,
  m.intent_signal,
  count(*) as total,
  round(avg(m.classification_confidence)::numeric, 2) as avg_confidence
from messages m
where m.direction = 'inbound' and m.reply_classification is not null
group by m.campaign_id, m.reply_classification, m.intent_signal;
