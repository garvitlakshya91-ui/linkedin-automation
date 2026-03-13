# Cursus AI LinkedIn Automation — Campaign Manager Manual

---

## Table of Contents
1. [System Overview](#1-system-overview)
2. [First-Time Setup Checklist](#2-first-time-setup-checklist)
3. [Creating & Configuring a Campaign](#3-creating--configuring-a-campaign)
4. [The 5 Automation Pipelines](#4-the-5-automation-pipelines)
5. [Lead Lifecycle & Status States](#5-lead-lifecycle--status-states)
6. [Daily Operations & Monitoring](#6-daily-operations--monitoring)
7. [Key Metrics & What They Mean](#7-key-metrics--what-they-mean)
8. [A/B Testing Guide](#8-ab-testing-guide)
9. [Slack Alerts — What Each One Means](#9-slack-alerts--what-each-one-means)
10. [Error Handling & Recovery](#10-error-handling--recovery)
11. [LinkedIn Account Safety Rules](#11-linkedin-account-safety-rules)
12. [Troubleshooting](#12-troubleshooting)

---

## 1. System Overview

Cursus AI automates the full LinkedIn outreach funnel — from finding leads to booking meetings — without manual effort.

```
LinkedIn Search
      ↓
  Scrape & Score leads (AI)
      ↓
  Send Connection Request (AI-personalised)
      ↓
  Follow-up 1 → 2 → 3 if no reply
      ↓
  Classify Reply (AI)
      ↓
  Warm Response + Calendly link (positive)
  Soft Follow-up (neutral)
  Archive (negative)
      ↓
  Slack Alert → You Book the Meeting
```

**Services running:**
| Service | URL | Purpose |
|---|---|---|
| Dashboard | http://localhost:3000 | View leads, funnel, metrics |
| Playwright API | http://localhost:3001 | LinkedIn automation engine |
| n8n Scheduler | http://localhost:5678 | Runs pipelines on schedule |
| Supabase | supabase.com dashboard | Database, raw data, SQL queries |

---

## 2. First-Time Setup Checklist

Before going live, confirm each item:

- [ ] **Supabase migration run** — paste `supabase/migration-v2.sql` into Supabase SQL Editor and run it
- [ ] **OpenAI billing active** — add credits at platform.openai.com (required for scoring, messages, classification)
- [ ] **LinkedIn account** — ideally a dedicated automation account, not personal
- [ ] **`.env` configured** — all keys filled in (see `.env.example`)
- [ ] **Calendly URL set** — add `CALENDLY_URL=https://calendly.com/yourlink` to `.env`
- [ ] **Slack webhook set** — add `SLACK_WEBHOOK_URL=...` to `.env` for alerts
- [ ] **At least one campaign created** in Supabase with a `search_url`
- [ ] **n8n workflow imported** — import `n8n-workflows/main-workflow.json` at http://localhost:5678
- [ ] **Login session saved** — visit `http://localhost:3001/health` to confirm service is up, then trigger one manual scrape to log in and save cookies

---

## 3. Creating & Configuring a Campaign

Campaigns are created directly in Supabase. Go to **Table Editor → campaigns → Insert row**.

### Required fields
| Field | Example | Notes |
|---|---|---|
| `name` | "UK Founders Q2" | Display name |
| `search_url` | LinkedIn Sales Nav / people search URL | Full URL from LinkedIn search with your filters applied |
| `status` | `active` | `active` / `paused` / `completed` |

### Recommended fields
| Field | Example | Notes |
|---|---|---|
| `daily_connection_limit` | `20` | Per-campaign cap (max 25 total across all campaigns) |
| `message_tone` | `conversational` | `formal` / `conversational` / `casual` — affects AI writing style |
| `icp_definition` | `"Founders and COOs at UK SaaS companies, 10-100 employees"` | Pasted into the AI scoring prompt. The more specific, the better the scores |
| `follow_up_cadence` | `{"1": 1, "2": 4, "3": 10}` | Days after connection before each follow-up message |
| `target_location` | `United Kingdom` | For reference/filtering |

### Getting a LinkedIn search URL
1. Go to LinkedIn → Search → People
2. Apply your filters (title, location, industry, company size)
3. Copy the full URL from the browser address bar
4. Paste it as `search_url`

> **Tip:** LinkedIn Sales Navigator URLs work better than basic search — they hold filters more reliably across pages.

---

## 4. The 5 Automation Pipelines

### Pipeline 1 — Scrape New Leads
**Schedule:** Mon / Wed / Fri at 8am (+ random 0–30 min jitter)

**What it does:**
1. Opens your LinkedIn search URL
2. Extracts profile URLs from up to 3 pages
3. For each new profile: scrapes name, title, company, location, headline, about
4. **Enriches** the company with AI-estimated size, type, funding stage, tech stack
5. **Scores** each lead 0–100 based on ICP fit (title seniority, company size, industry, location)
6. Saves leads to Supabase with `status = new`

**What to check after:** Supabase → leads table → filter `created_at` = today

---

### Pipeline 2 — Send Connection Requests
**Schedule:** Mon–Fri at 10am (+ random 0–30 min jitter)

**What it does:**
1. Fetches uncontacted leads (`status = new`, `score ≥ 50`) up to the campaign's daily limit
2. Assigns each lead to A/B variant (alternating)
3. Generates a personalised connection note via OpenAI
4. Sends the connection request on LinkedIn with a 30–70s random gap between each
5. Updates lead to `status = connection_sent`

**What to check after:** Dashboard → Funnel → "Connections Sent" count

---

### Pipeline 3 — Follow-up Messages
**Schedule:** Mon–Fri at 2pm (+ random 0–30 min jitter)

**What it does:**
Runs a 3-stage nurture sequence automatically:

| Stage | Triggers when | Message style |
|---|---|---|
| Follow-up 1 | 1 day after connection accepted | Warm intro, mentions Cursus AI, soft question |
| Follow-up 2 | 4 days after follow-up 1 (no reply) | Value-add: stat or insight, no pressure |
| Follow-up 3 | 10 days after follow-up 2 (no reply) | Breakup message, leaves door open, moves to `churned` |

**What to check after:** Supabase → leads → filter `status = follow_up_1_sent`

---

### Pipeline 4 — Check & Classify Replies
**Schedule:** Mon–Fri at 9am, 12pm, 4pm (+ random 0–30 min jitter)

**What it does:**
1. Opens LinkedIn inbox
2. Reads unread conversations
3. Matches each conversation to a lead in the database
4. AI classifies the reply into one of 9 categories (see section 7)
5. **Positive reply:** Sends warm response with Calendly link + fires Slack alert to you
6. **Neutral/question:** Sends a soft follow-up automatically
7. **Negative:** Archives and marks `not_interested`

**What to check after:** Slack — you'll receive an alert for every positive reply

---

### Pipeline 5 — Error Retry
**Schedule:** Mon–Fri at 7am (before all other pipelines)

**What it does:**
- Checks the `pipeline_errors` dead-letter table
- Resets leads whose connection request failed back to `new` (so they get retried)
- Marks unrecoverable errors as `skipped`

**What to check after:** Supabase → pipeline_errors → filter `status = pending`

---

## 5. Lead Lifecycle & Status States

Every lead moves through this state machine:

```
new
 └─→ connection_sent    (request sent)
      └─→ connected          (accepted)
           └─→ follow_up_1_sent    (day 1 message sent)
                └─→ follow_up_2_sent    (day 4 message sent)
                     └─→ follow_up_3_sent / churned    (day 10, no reply)

At any stage after connected, if they reply:
 └─→ replied
      ├─→ interested       ← Slack alert + warm response sent
      ├─→ not_now          ← Soft follow-up sent
      └─→ not_interested   ← Archived
 └─→ booked               (manually set when meeting is confirmed)
```

### Full status reference
| Status | Meaning | Action needed |
|---|---|---|
| `new` | Scraped, not yet contacted | None — will be picked up by connect pipeline |
| `connection_sent` | Request sent, awaiting acceptance | None |
| `connected` | Accepted, not yet messaged | None — follow-up pipeline handles this |
| `follow_up_1_sent` | First message sent | None |
| `follow_up_2_sent` | Second message sent | None |
| `follow_up_3_sent` | Final message sent | None |
| `churned` | 3 follow-ups with no reply | Consider re-targeting in 6 months |
| `replied` | Replied but not classified as interested | Review manually if needed |
| `interested` | Positive reply — Calendly sent | **Book the meeting** |
| `not_now` | Soft no — timing issue | Re-target in 60–90 days |
| `not_interested` | Hard no | Do not contact again |
| `booked` | Meeting confirmed | **Set this manually** after booking |
| `disqualified` | Wrong person / not ICP | Do not contact |

---

## 6. Daily Operations & Monitoring

### Morning routine (5 min)
1. **Check Slack** — any positive reply alerts overnight?
2. **Check n8n** (http://localhost:5678) — did the 7am retry and 8am scrape run without errors?
3. **Check dashboard** (http://localhost:3000) — any red numbers or missing data?

### Weekly routine (15 min)
1. **Funnel review** — where are leads dropping off? (Section 7)
2. **A/B test check** — is variant A or B performing better? (Section 8)
3. **Pipeline errors** — any persistent failures in `pipeline_errors` table?
4. **Score distribution** — Supabase → leads → check if avg score is above 50. If not, adjust `icp_definition`
5. **`churned` count** — high churn = low-quality search URL or weak scoring

### Monthly routine (30 min)
1. Pause low-performing campaigns
2. Update `search_url` if LinkedIn algorithm has shifted results
3. Review `icp_definition` — are the leads actually your target?
4. Check OpenAI costs in platform.openai.com → Usage

---

## 7. Key Metrics & What They Mean

### Funnel Stats (Dashboard / Supabase → funnel_stats view)

| Metric | Formula | Healthy range | Warning sign |
|---|---|---|---|
| **Acceptance Rate** | connected / connections_sent | 25–45% | < 15% = weak messaging or wrong ICP |
| **Reply Rate** | replied / connected | 15–35% | < 10% = follow-up messages aren't landing |
| **Interested Rate** | interested / replied | 30–60% | < 20% = leads are wrong seniority/industry |
| **Booking Rate** | booked / interested | 40–70% | < 30% = Calendly friction or warm response weak |

### Daily Metrics (Dashboard → Metrics chart)
| Metric | What to watch |
|---|---|
| `connections_sent` | Should be near your daily limit on active days |
| `connections_accepted` | Lags 1–3 days behind sent — normal |
| `messages_sent` | Should track connected count with 1–4 day lag |
| `replies_received` | Increases gradually over weeks |
| `interested_count` | Your primary KPI — aim for 2–5/week |
| `meetings_booked` | Set manually; your revenue KPI |

### Reply Intent Distribution (Supabase → reply_intent_stats view)
Tells you the quality of replies you're getting:

| Classification | Good sign | Bad sign |
|---|---|---|
| `interested` | > 25% of replies | < 10% → wrong ICP or weak messaging |
| `not_now` | 20–40% is fine | > 60% → timing issue, try different title targets |
| `not_interested` | < 20% | > 40% → your value prop isn't landing |
| `competitor` | < 15% | > 30% → target prospects earlier in their buying journey |
| `question` | High % is great | These need fast replies — check daily |

---

## 8. A/B Testing Guide

Two message variants run simultaneously:
- **Variant A** — mentions Cursus AI, references their profile, soft close
- **Variant B** — curiosity-driven, no pitch, observation about their work

### Where to see results
Supabase → **ab_test_stats** view shows per-variant:
- `total_sent` — how many connection requests
- `acceptance_rate` — % who accepted
- `reply_rate` — % who replied after accepting

### Interpreting results
- Wait for at least **50 sends per variant** before drawing conclusions
- If variant B acceptance rate is >5% higher, it's winning
- If variant A reply rate is higher (even with lower acceptance), it's bringing in more qualified responses
- After 3–4 weeks: update the losing variant's prompt in `ai.js → generateConnectionNote()` and reset

### Key rule
**Don't change both variants at once.** Change only the losing variant so you always have a control baseline.

---

## 9. Slack Alerts — What Each One Means

| Alert | Colour | What happened | What to do |
|---|---|---|---|
| 🔥 Positive reply from [Name] | Green | Lead replied positively, warm response + Calendly sent automatically | Follow up if they don't book within 48h |
| 🚨 Pipeline failure: scrape | Red | Scrape pipeline crashed | Check n8n logs, re-run manually if needed |
| 🚨 Pipeline failure: connect | Red | Connection pipeline crashed | Check logs, leads will retry tomorrow |
| 🚨 Pipeline failure: followup | Red | Follow-up pipeline crashed | Check logs, run retry pipeline |
| 🚨 Pipeline failure: replies | Red | Reply checker crashed | Run manually via n8n |

### If no Slack alerts are arriving
1. Check `SLACK_WEBHOOK_URL` is set in `.env`
2. Rebuild: `docker compose up -d --build playwright-service`
3. Test: trigger a manual reply pipeline run in n8n

---

## 10. Error Handling & Recovery

### Dead-letter queue
All per-lead failures are logged to `pipeline_errors` in Supabase. The retry pipeline (7am daily) auto-resolves most of them.

**To check manually:**
```sql
select * from pipeline_errors where status = 'pending' order by created_at desc;
```

**To manually reset a stuck lead:**
```sql
update leads set status = 'new' where id = 'YOUR_LEAD_UUID';
```

**To manually mark a lead as booked:**
```sql
update leads set status = 'booked' where id = 'YOUR_LEAD_UUID';
```

### Common failure reasons
| Error | Cause | Fix |
|---|---|---|
| `connect_not_found` | LinkedIn changed DOM for Connect button | Check screenshot in `/app/logs/screenshots/`, update selector in `outreach.js` |
| `message_box_not_found` | Not actually connected to the lead | Check lead status manually on LinkedIn |
| `OpenAI 429` | No billing credits | Add credits at platform.openai.com |
| `CAPTCHA detected` | LinkedIn flagged the account | Reduce `DAILY_CONNECTION_LIMIT`, wait 24–48h before resuming |
| `Login failed` | Session expired | Visit `POST /api/login` endpoint or trigger a scrape to re-authenticate |

### Failure screenshots
When Playwright fails to extract data or hits a CAPTCHA, it saves a screenshot to:
```
playwright-service container → /app/logs/screenshots/
```
View them with:
```bash
docker exec cursusai-linkedin ls /app/logs/screenshots/
```

---

## 11. LinkedIn Account Safety Rules

These are non-negotiable to keep the account healthy:

| Rule | Why |
|---|---|
| Max 25 connection requests/day | LinkedIn flags accounts above ~30/day |
| Max 125 requests/week | Weekly velocity is monitored, not just daily |
| 30–70s gap between each connection request | Mimics human behaviour |
| Random 0–30 min jitter on pipeline start | Prevents identical daily timing patterns |
| Don't run on weekends | Automation on weekends is a strong bot signal |
| One campaign at a time initially | Running 3 campaigns simultaneously triples the daily action count |

### Warning signs the account is being flagged
- LinkedIn asks to verify phone number
- Login redirects to `/checkpoint/`
- CAPTCHA appearing on search pages
- Acceptance rate drops suddenly (LinkedIn may be shadow-limiting your requests)

**If flagged:** Immediately set `DAILY_CONNECTION_LIMIT=10` in `.env`, stop all pipelines for 48–72h, restart carefully.

---

## 12. Troubleshooting

### Dashboard shows blank / loading forever
1. Supabase URL or anon key is wrong — check `.env`
2. Rebuild dashboard: `docker compose up -d --build dashboard`

### n8n workflow shows "connection refused"
- The `playwright-service` hostname resolves inside Docker as `playwright-service:3001`
- If testing manually from your browser, use `localhost:3001`

### Leads table is empty after scraping
1. Check scrape logs: `docker compose logs playwright-service --tail=50`
2. Check if LinkedIn session is active — trigger a manual login
3. Check if `search_url` is valid — paste it in a browser and verify results appear

### Scores all coming back as 50
- OpenAI API is returning a parse error — check API key and billing
- Check logs for `Parse error` in scoring output

### `follow_up_1_sent` leads not progressing to `follow_up_2_sent`
- The follow-up cadence is: 4 days after follow-up 1
- Verify `connected_at` and `last_messaged_at` timestamps are set correctly
- Check the follow-up pipeline is running: n8n → Executions

### Warm response not being sent on positive replies
1. Check `CALENDLY_URL` is set in `.env`
2. Check logs for `Failed to send warm response`
3. The lead's LinkedIn URL may have changed — verify it's still accessible

---

## Quick Reference — API Endpoints

You can trigger any pipeline manually via HTTP (useful for testing):

```bash
# Trigger scrape for a specific campaign
curl -X POST http://localhost:3001/run/scrape \
  -H "Content-Type: application/json" \
  -d '{"campaign_id": "YOUR_CAMPAIGN_UUID"}'

# Trigger connect pipeline
curl -X POST http://localhost:3001/run/connect \
  -d '{"campaign_id": "YOUR_CAMPAIGN_UUID"}'

# Trigger follow-up pipeline
curl -X POST http://localhost:3001/run/followup \
  -d '{"campaign_id": "YOUR_CAMPAIGN_UUID"}'

# Trigger reply check
curl -X POST http://localhost:3001/run/replies \
  -d '{"campaign_id": "YOUR_CAMPAIGN_UUID"}'

# Run error retry
curl -X POST http://localhost:3001/run/retry

# View pending errors
curl http://localhost:3001/api/errors

# View funnel stats
curl http://localhost:3001/api/funnel

# View A/B test stats
curl http://localhost:3001/api/ab-stats
```

---

## Quick Reference — Supabase Queries

```sql
-- Full funnel summary
select * from funnel_stats;

-- A/B test comparison
select * from ab_test_stats order by campaign_id, ab_variant;

-- Reply intent breakdown
select * from reply_intent_stats order by total desc;

-- Leads needing manual review (interested but not booked)
select full_name, current_title, current_company, linkedin_url, last_replied_at
from leads where status = 'interested'
order by last_replied_at desc;

-- Pending errors
select pipeline, error_message, created_at
from pipeline_errors where status = 'pending'
order by created_at desc;

-- Today's activity
select campaign_id, connections_sent, messages_sent, replies_received, interested_count
from daily_metrics where date = current_date;

-- Score distribution
select
  case when score >= 75 then 'high (75-100)'
       when score >= 50 then 'medium (50-74)'
       else 'low (0-49)' end as tier,
  count(*) as leads
from leads group by 1 order by 1;
```
