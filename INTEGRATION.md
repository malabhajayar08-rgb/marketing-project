# Lumen Marketing System — Integration Documentation

## Overview

Lumen Marketing connects to four partner systems: **CRM** (Mark), **POS** (Zen), **Inventory** (Kleyr), and **Payment** (Mater). All partner calls are made **server-side only** — keys and tokens are never exposed to the browser.

All five systems use plain HTTP on public IPs and exchange JSON.

## Partner System Endpoints

| System | Owner | Base URL | Auth Header |
|--------|-------|----------|-------------|
| CRM | Mark | `http://15.134.236.34/api/v1` | `Authorization: Bearer <CRM_API_TOKEN>` |
| POS | Zen | `http://54.252.38.189/api/v1` | `X-API-KEY: <POS_API_KEY>` |
| Inventory | Kleyr | `http://15.135.255.11:8080/api` | `X-API-KEY: <INVENTORY_API_KEY>` (header name configurable) |
| Payment | Mater | `http://54.167.123.249/api` | `X-API-Key: <PAYMENT_API_KEY>` |

## Marketing API (inbound)

Base URL: `http://3.107.41.153:3000/api`

Auth: `x-api-key: <MARKETING_API_KEY>` OR `Authorization: Bearer <token>` (from `/api/auth/login`).

### GET /api/health
Public. No auth.
Response: `{"status":"ok","timestamp":"..."}`

### GET /api/dashboard/stats
Auth: session or API key.
Response: `{totalCampaigns, activeCampaigns, totalSpend, totalImpressions, totalClicks, totalConversions, totalCrmConversions, totalLeads, newLeads, convertedLeads, ctr, cvr}`

### GET /api/campaigns
Auth: session or API key.
Query: `?status=`, `?channel=`, `?active_on=YYYY-MM-DD`
Response: array of campaign objects.

Campaign object: `id, name, status, channel, budget, spend, impressions, clicks, conversions, crm_conversions, start_date, end_date, featured_products, created_at, updated_at`

### GET /api/campaigns/:id
Auth: session or API key.
Response: single campaign object or `404 {"error":"Campaign not found"}`.

### POST /api/campaigns
Auth: session or API key.
Body: `{name*, status, channel, budget, start_date, end_date, featured_products}`
Response: `201` campaign object.

### PUT /api/campaigns/:id
Auth: session or API key.
Body: all fields (full update).
Response: updated campaign object.

### PATCH /api/campaigns/:id
Auth: session or API key.
Body: any subset of fields (partial update).
Response: updated campaign object.

### DELETE /api/campaigns/:id
Auth: session or API key.
Response: `{"message":"Campaign deleted"}`.

### GET /api/campaigns/:id/roi
Auth: session or API key.
Response: `{campaign_id, campaign_name, spend, revenue, total_orders, roas, roi, profit, crm_conversions, cost_per_crm_conversion, start_date, end_date}`

### GET /api/campaigns/:id/products
Auth: session or API key.
Response: array of featured product objects.

### POST /api/campaigns/:id/products
Auth: session or API key.
Body: `{product_code*}`
Response: `201` product object.

### POST /api/campaigns/:id/payment
Auth: session or API key.
Response: `{success, orderReference, amount, payment}`

### GET /api/leads
Auth: session or API key.
Query: `?user_id=`, `?status=`, `?email=`, `?campaign_id=`
Response: array of lead objects.

Lead object: `id, name, email, company, plan, message, source, status, campaign_id, crm_lead_id, crm_sync_status, crm_synced_at, user_id, created_at`

### POST /api/leads
Auth: session or API key.
Body: `{name*, email*, company, plan, message, source, user_id, campaign_id}`
Response: `201` lead object.
The lead is pushed to CRM in the background (non-blocking).

### PUT /api/leads/:id/status
Auth: session or API key.
Body: `{status*}`
Response: updated lead object.

Allowed statuses: `new, contacted, qualified, lost, converted`

### GET /api/analytics
Auth: session or API key.
Response: array of `{date, impressions, clicks, spend, conversions}`.

### POST /api/auth/register
Public.
Body: `{name*, email*, password*}`
Response: `201 {user, token}` — token is HMAC-signed JWT.

### POST /api/auth/login
Public.
Body: `{email*, password*}`
Response: `{user, token}` — token is HMAC-signed JWT.

### GET /api/auth/me
Auth: session (Authorization: Bearer token or ?token=).
Response: `{user}`.

### GET /api/system
Public.
Response: system info with complete endpoint list and auth requirements.

### GET /api/integration/status
Auth: session or API key.
Response: `{marketing, partners: {crm, pos, inventory, payment}, last_sync, recent_logs}`.

### POST /api/admin/crm/push-all
Auth: session or API key.
Response: `{success, pushed}` — pushes all pending/failed leads to CRM.

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No | Server port (default 3000) |
| `MARKETING_API_KEY` | Yes* | Inbound API key. If empty, key-protected routes refuse all requests. Generate: `openssl rand -hex 32` |
| `SESSION_SECRET` | No | HMAC secret for session tokens (default: change-me) |
| `CRM_API_BASE_URL` | Yes | CRM base URL (default: http://15.134.236.34/api/v1) |
| `CRM_API_TOKEN` | Yes | CRM bearer token (from Mark) |
| `POS_API_BASE_URL` | Yes | POS base URL (default: http://54.252.38.189/api/v1) |
| `POS_API_KEY` | Yes | POS API key |
| `INVENTORY_API_BASE_URL` | Yes | Inventory base URL (default: http://15.135.255.11:8080/api) |
| `INVENTORY_API_KEY` | Yes | Inventory API key (from Kleyr) |
| `INVENTORY_API_KEY_HEADER` | No | Inventory auth header name (default: X-API-KEY) |
| `PAYMENT_API_BASE_URL` | Yes | Payment base URL (default: http://54.167.123.249/api) |
| `PAYMENT_API_KEY` | Yes | Payment API key |
| `INTEGRATION_TIMEOUT` | No | Outbound request timeout in ms (default: 10000) |

\* If `MARKETING_API_KEY` is empty, all `x-api-key` protected routes return 401.

## Database Schema

### New columns on `leads`
- `campaign_id INTEGER` — links lead to a campaign
- `crm_lead_id INTEGER` — CRM's lead ID after sync
- `crm_sync_status TEXT` — `pending`, `synced`, or `failed`
- `crm_synced_at DATETIME` — timestamp of last successful CRM sync

### New columns on `campaigns`
- `featured_products TEXT` — JSON array of featured product codes
- `crm_conversions INTEGER` — count of leads converted in CRM

### New tables
- `integration_logs` — `id, system, method, url, status_code, duration_ms, error, created_at`
- `pos_sales_cache` — `id, campaign_id, sale_date, revenue, sales_count, cached_at`

## Integration Flows

### B1: Lead → CRM (marketing → CRM)
1. Lead saved locally via `POST /api/leads` with `crm_sync_status = 'pending'`
2. Background push to `POST {CRM}/leads` with:
   - `name, email, phone, source` (mapped to CRM ENUM: Website/Referral/LinkedIn/Cold Outreach/Event/Advertisement/Other)
   - `status = 'new'`
   - `notes` = `Campaign: {name} | Company: {company} | Plan: {plan} | Message: {message}`
   - `external_source = 'marketing'`
   - `external_id = {local_lead_id}`
3. On success: save `crm_lead_id`, set `crm_sync_status = 'synced'`
4. On failure: set `crm_sync_status = 'failed'`, retried every 5 minutes

### B2: CRM → lead status (CRM → marketing)
Every 15 minutes, for leads with `crm_lead_id`:
- `GET {CRM}/leads/{crm_lead_id}`
- Copy CRM status to local lead
- Count converted leads per campaign → update `campaigns.crm_conversions`

### B3: Campaign ROI with POS sales
`GET /api/campaigns/:id/roi`:
- Fetch POS sales for `start_date` to `end_date` via `GET {POS}/sales?from=&to=&per_page=100` (all pages)
- Cache result in `pos_sales_cache` for 15 minutes
- Return: spend, revenue, ROAS, ROI, profit, CRM conversions, cost per CRM conversion

### B4: Products from Inventory and POS in campaigns
`POST /api/campaigns/:id/products`:
- Fetch item from `GET {INVENTORY}/items` by code
- Fetch price from `GET {POS}/products?code=`
- Store in `campaigns.featured_products` JSON
- Warn if `low_stock` is true (from Inventory `/items/stock-limit` or POS `low_stock`)

### B5: Campaign spend → Payment
`POST /api/campaigns/:id/payment`:
- Upsert payment with `order_reference = MKT-CAMP-{campaignId}`
- `amount = spend`, `status = paid`, `source = marketing`, `payment_method = ads`
- Payment system is idempotent for duplicate order_reference

## Client Libraries

- `lib/baseClient.js` — 10s timeout, 2 retries for 5xx/timeout, integration logging
- `lib/crmClient.js` — CRM client (Authorization: Bearer)
- `lib/posClient.js` — POS client (X-API-KEY, read-only)
- `lib/inventoryClient.js` — Inventory client (configurable header)
- `lib/paymentClient.js` — Payment client (X-API-Key)

All outbound calls are logged in `integration_logs`.

## Deployment

```bash
# 1. Pull latest code
git pull

# 2. Install dependencies
npm install

# 3. Set environment variables (edit .env)
#    MARKETING_API_KEY is required - generate with: openssl rand -hex 32

# 4. Restart with PM2
pm2 restart lumen-marketing   # use 'pm2 ls' to find process name
pm2 save
```

## Curl Test Commands (from the server)

```bash
# Health
curl http://localhost:3000/api/health

# Campaigns (with API key)
curl -H "x-api-key: YOUR_MARKETING_KEY" http://localhost:3000/api/campaigns

# Campaigns (without key - should return 401)
curl http://localhost:3000/api/campaigns

# Create lead
curl -X POST http://localhost:3000/api/leads \
  -H "Content-Type: application/json" \
  -H "x-api-key: YOUR_MARKETING_KEY" \
  -d '{"name":"Test","email":"test@email.com","campaign_id":1}'

# Campaign ROI
curl -H "x-api-key: YOUR_MARKETING_KEY" \
  http://localhost:3000/api/campaigns/1/roi

# Integration status
curl -H "x-api-key: YOUR_MARKETING_KEY" \
  http://localhost:3000/api/integration/status

# Login (returns Bearer token)
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@lumen.io","password":"admin123"}'

# Use Bearer token
curl -H "Authorization: Bearer <TOKEN>" \
  http://localhost:3000/api/campaigns
```

## Partner Reachability Tests

Run from the server to verify outbound connectivity:

```bash
# CRM health
curl -o /dev/null -s -w "%{http_code}" http://15.134.236.34/up

# POS health
curl -H "X-API-KEY: gc_f1EA…uwE" -o /dev/null -s -w "%{http_code}" http://54.252.38.189/api/v1/health

# Payment health
curl -H "X-API-Key: 7a755c…4fc0b" -o /dev/null -s -w "%{http_code}" http://54.167.123.249/api/health

# Inventory health
curl -H "X-API-KEY: <KEY>" -o /dev/null -s -w "%{http_code}" http://15.135.255.11:8080/api/health
```
