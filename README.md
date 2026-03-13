# Cursus AI — LinkedIn Automation Stack

Full-stack LinkedIn outreach automation: scraping → AI scoring → personalised connection requests → follow-up sequences → reply classification → dashboard.

## Architecture

```
docker-compose
├── playwright-service  (Node.js + Playwright)  :3001
│   ├── LinkedIn scraper
│   ├── Connection request sender
│   ├── Follow-up message sender
│   ├── Reply inbox reader
│   └── Claude AI integration
├── dashboard           (React + Vite + Nginx)  :3000
│   ├── Funnel stats
│   ├── Daily metrics chart
│   ├── Lead table with scoring
│   └── Reply classifications
└── n8n                 (Workflow orchestrator)  :5678
    └── Cron schedules + Slack alerts
```

**Data store**: Supabase (external, not in Docker)

---

## Setup

### 1. Supabase

1. Create a new Supabase project at supabase.com
2. Go to SQL Editor and run `supabase/schema.sql`
3. Copy your Project URL, Service Role Key, Anon Key, and DB password

Also run this RPC function in Supabase SQL Editor:
```sql
create or replace function increment_metric(p_campaign_id uuid, p_date date, p_field text)
returns void as $$
begin
  insert into daily_metrics (campaign_id, date)
  values (p_campaign_id, p_date)
  on conflict (campaign_id, date) do nothing;

  execute format('update daily_metrics set %I = %I + 1 where campaign_id = $1 and date = $2', p_field, p_field)
  using p_campaign_id, p_date;
end;
$$ language plpgsql;
```

### 2. Environment

```bash
cp .env.example .env
# Edit .env with your values
```

### 3. Create your first campaign

In Supabase SQL Editor:
```sql
insert into campaigns (name, search_url, target_industry, target_title, daily_connection_limit)
values (
  'SMB Founders UK',
  'https://www.linkedin.com/search/results/people/?keywords=founder%20CEO&geoUrn=%5B%22101165590%22%5D&network=%5B%22S%22%2C%22O%22%5D',
  'Professional Services',
  ARRAY['Founder', 'CEO', 'MD', 'Director'],
  25
);
```

### 4. LinkedIn account setup

**IMPORTANT**: Use a dedicated LinkedIn account, NOT your personal one.
- Create a new LinkedIn account for automation
- Warm it up manually for 2 weeks before running automation
- Sales Navigator recommended (better search results)

### 5. Build and deploy

```bash
# Build dashboard with env vars
docker compose build \
  --build-arg VITE_SUPABASE_URL=$SUPABASE_URL \
  --build-arg VITE_SUPABASE_ANON_KEY=$SUPABASE_ANON_KEY

# Start all services
docker compose up -d

# Check logs
docker compose logs -f playwright-service
```

### 6. First login (manual step required)

LinkedIn requires a first-time manual login to set cookies:
```bash
# Run in non-headless mode for first login
docker compose exec playwright-service node -e "
const BrowserSession = require('./src/browser');
(async () => {
  const s = await new BrowserSession().launch(false); // headless=false
  await s.login(process.env.LINKEDIN_EMAIL, process.env.LINKEDIN_PASSWORD);
  await s.close();
})();
"
```

---

## Services

| Service | URL | Purpose |
|---------|-----|---------|
| Dashboard | http://localhost:3000 | Analytics + manual triggers |
| Playwright API | http://localhost:3001 | Automation engine |
| n8n | http://localhost:5678 | Workflow orchestrator |

---

## Pipeline schedule (automatic)

| Time | Days | Pipeline |
|------|------|----------|
| 8:00 | Mon/Wed/Fri | Scrape new leads |
| 9:00, 12:00, 16:00 | Mon–Fri | Check replies |
| 10:00 | Mon–Fri | Send connection requests |
| 14:00 | Mon–Fri | Send follow-ups |

---

## Manual triggers (dashboard or curl)

```bash
# Trigger scrape
curl -X POST http://localhost:3001/run/scrape \
  -H "Content-Type: application/json" \
  -d '{"campaign_id": "your-campaign-uuid"}'

# Trigger connections
curl -X POST http://localhost:3001/run/connect \
  -d '{"campaign_id": "your-campaign-uuid"}'

# Check replies
curl -X POST http://localhost:3001/run/replies \
  -d '{"campaign_id": "your-campaign-uuid"}'
```

---

## n8n Setup

1. Go to http://localhost:5678
2. Login with N8N_USER / N8N_PASSWORD from .env
3. Import `n8n-workflows/main-workflow.json`
4. Add Slack credentials if you want alerts
5. Activate the workflows

---

## Safety rules (baked in)

- Max 25 connection requests/day (configurable via DAILY_CONNECTION_LIMIT)
- 30–70 second random delays between connection requests
- 45–90 second delays between follow-up messages
- 5–15 second delays between profile views
- Session cookies saved and reused (avoids repeated logins)
- Automatic stop if CAPTCHA detected

---

## Sell this as a service

This stack is white-labelable. To productise for clients:
1. Parameterise LinkedIn credentials per client in Supabase `campaigns` table
2. Add `client_id` column to all tables
3. Add per-client rate limiting
4. Wrap the dashboard with auth (Supabase Auth works out of the box)
5. Add Stripe billing per campaign or per connection sent
