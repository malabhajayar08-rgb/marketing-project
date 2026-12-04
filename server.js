require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const {
    init, all, get, run, db, hashPassword, verifyPassword,
} = require('./database');
const { BaseClient } = require('./lib/baseClient');
const { CrmClient } = require('./lib/crmClient');
const { PosClient } = require('./lib/posClient');
const { InventoryClient } = require('./lib/inventoryClient');
const { PaymentClient } = require('./lib/paymentClient');

const app = express();
const PORT = process.env.PORT || 3000;
const MARKETING_API_KEY = process.env.MARKETING_API_KEY || '';
const SESSION_SECRET = process.env.SESSION_SECRET || 'lumen-session-secret-change-me';
const INTEGRATION_TIMEOUT = parseInt(process.env.INTEGRATION_TIMEOUT || '10000', 10);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// ===== Partner clients (server-side only) =====
const crmClient = new CrmClient({
    baseUrl: process.env.CRM_API_BASE_URL || '',
    token: process.env.CRM_API_TOKEN || '',
    timeoutMs: INTEGRATION_TIMEOUT,
});

const posClient = new PosClient({
    baseUrl: process.env.POS_API_BASE_URL || '',
    apiKey: process.env.POS_API_KEY || '',
    timeoutMs: INTEGRATION_TIMEOUT,
});

const inventoryClient = new InventoryClient({
    baseUrl: process.env.INVENTORY_API_BASE_URL || '',
    apiKey: process.env.INVENTORY_API_KEY || '',
    apiKeyHeader: process.env.INVENTORY_API_KEY_HEADER || 'X-API-KEY',
    timeoutMs: INTEGRATION_TIMEOUT,
});

const paymentClient = new PaymentClient({
    baseUrl: process.env.PAYMENT_API_BASE_URL || '',
    apiKey: process.env.PAYMENT_API_KEY || '',
    timeoutMs: INTEGRATION_TIMEOUT,
});

// ===== Integration logging =====
async function logIntegration({ system, method, url, statusCode, durationMs, error }) {
    try {
        await run(
            `INSERT INTO integration_logs (system, method, url, status_code, duration_ms, error)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [system, method, url, statusCode || null, durationMs || null, error || null]
        );
    } catch (e) {
        // Logging must never throw
    }
}

// Wire logging into clients
crmClient.logIntegration = logIntegration;
posClient.logIntegration = logIntegration;
inventoryClient.logIntegration = logIntegration;
paymentClient.logIntegration = logIntegration;

// ===== Auth helpers =====
function signToken(payload) {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64');
    const sig = crypto
        .createHmac('sha256', SESSION_SECRET)
        .update(`${header}.${body}`)
        .digest('base64');
    return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
    try {
        const parts = token.split('.');
        if (parts.length !== 3) return null;
        const [headerB64, bodyB64, sigB64] = parts;
        const expectedSig = crypto
            .createHmac('sha256', SESSION_SECRET)
            .update(`${headerB64}.${bodyB64}`)
            .digest('base64');
        if (sigB64 !== expectedSig) return null;
        return JSON.parse(Buffer.from(bodyB64, 'base64').toString('utf8'));
    } catch (e) {
        return null;
    }
}

// ===== Auth middleware: session (Bearer) OR API key =====
function authMiddleware(req, res, next) {
    const apiKey = req.headers['x-api-key'];
    const authHeader = req.headers['authorization'];

    // API key path (server-to-server)
    if (apiKey) {
        if (!MARKETING_API_KEY) {
            return res.status(401).json({ error: 'Marketing API key not configured' });
        }
        if (apiKey !== MARKETING_API_KEY) {
            return res.status(401).json({ error: 'Invalid or missing API key' });
        }
        req.authType = 'apikey';
        return next();
    }

    // Bearer token path (admin dashboard)
    if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7);
        const payload = verifyToken(token);
        if (payload) {
            req.authType = 'bearer';
            req.user = payload;
            return next();
        }
        return res.status(401).json({ error: 'Invalid or expired token' });
    }

    return res.status(401).json({ error: 'Authentication required: send x-api-key or Authorization: Bearer token' });
}

// ===== Health check (public) =====
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ===== Dashboard stats (public read, but protected by authMiddleware optionally) =====
app.get('/api/dashboard/stats', authMiddleware, async (req, res) => {
    try {
        const totalCampaigns = await get('SELECT COUNT(*) as c FROM campaigns');
        const activeCampaigns = await get("SELECT COUNT(*) as c FROM campaigns WHERE status = 'active'");
        const totalSpend = await get('SELECT COALESCE(SUM(spend), 0) as total FROM campaigns');
        const totalImpressions = await get('SELECT COALESCE(SUM(impressions), 0) as total FROM campaigns');
        const totalClicks = await get('SELECT COALESCE(SUM(clicks), 0) as total FROM campaigns');
        const totalConversions = await get('SELECT COALESCE(SUM(conversions), 0) as total FROM campaigns');
        const totalCrmConversions = await get('SELECT COALESCE(SUM(crm_conversions), 0) as total FROM campaigns');
        const totalLeads = await get('SELECT COUNT(*) as c FROM leads');
        const newLeads = await get("SELECT COUNT(*) as c FROM leads WHERE status = 'new'");
        const convertedLeads = await get("SELECT COUNT(*) as c FROM leads WHERE status = 'converted'");

        const ctr = totalImpressions.total > 0 ? ((totalClicks.total / totalImpressions.total) * 100).toFixed(2) : 0;
        const cvr = totalClicks.total > 0 ? ((totalConversions.total / totalClicks.total) * 100).toFixed(2) : 0;

        res.json({
            totalCampaigns: totalCampaigns.c,
            activeCampaigns: activeCampaigns.c,
            totalSpend: totalSpend.total,
            totalImpressions: totalImpressions.total,
            totalClicks: totalClicks.total,
            totalConversions: totalConversions.total,
            totalCrmConversions: totalCrmConversions.total,
            totalLeads: totalLeads.c,
            newLeads: newLeads.c,
            convertedLeads: convertedLeads.c,
            ctr: parseFloat(ctr),
            cvr: parseFloat(cvr),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== Campaigns =====
app.get('/api/campaigns', authMiddleware, async (req, res) => {
    try {
        const { status, channel, active_on } = req.query;
        let sql = 'SELECT * FROM campaigns WHERE 1=1';
        const params = [];

        if (status) {
            sql += ' AND status = ?';
            params.push(status);
        }
        if (channel) {
            sql += ' AND channel = ?';
            params.push(channel);
        }
        if (active_on) {
            sql += " AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)";
            params.push(active_on, active_on);
        }

        sql += ' ORDER BY created_at DESC';
        const campaigns = await all(sql, params);
        res.json(campaigns);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/campaigns/:id', authMiddleware, async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
        res.json(campaign);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/campaigns', authMiddleware, async (req, res) => {
    try {
        const { name, status, channel, budget, start_date, end_date, featured_products } = req.body;
        if (!name) return res.status(400).json({ error: 'Name is required' });
        const result = await run(
            `INSERT INTO campaigns (name, status, channel, budget, start_date, end_date, featured_products)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [name, status || 'draft', channel || '', budget || 0, start_date || null, end_date || null, featured_products || null]
        );
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [result.id]);
        res.status(201).json(campaign);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/campaigns/:id', authMiddleware, async (req, res) => {
    try {
        const { name, status, channel, budget, spend, impressions, clicks, conversions, start_date, end_date, featured_products } = req.body;
        await run(
            `UPDATE campaigns SET name = ?, status = ?, channel = ?, budget = ?, spend = ?, impressions = ?, clicks = ?, conversions = ?, start_date = ?, end_date = ?, featured_products = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [name, status, channel, budget, spend, impressions, clicks, conversions, start_date, end_date, featured_products || null, req.params.id]
        );
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
        res.json(campaign);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PATCH /api/campaigns/:id — partial update (deployed version has this)
app.patch('/api/campaigns/:id', authMiddleware, async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const fields = [
            'name', 'status', 'channel', 'budget', 'spend', 'impressions',
            'clicks', 'conversions', 'start_date', 'end_date', 'featured_products',
        ];
        const updates = [];
        const params = [];

        for (const field of fields) {
            if (req.body[field] !== undefined) {
                updates.push(`${field} = ?`);
                params.push(req.body[field]);
            }
        }

        if (updates.length === 0) {
            return res.json(campaign);
        }

        updates.push('updated_at = CURRENT_TIMESTAMP');
        params.push(req.params.id);

        await run(`UPDATE campaigns SET ${updates.join(', ')} WHERE id = ?`, params);
        const updated = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        res.json(updated);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/campaigns/:id', authMiddleware, async (req, res) => {
    try {
        const result = await run('DELETE FROM campaigns WHERE id = ?', [req.params.id]);
        if (result.changes === 0) return res.status(404).json({ error: 'Campaign not found' });
        res.json({ message: 'Campaign deleted' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== Leads =====
app.get('/api/leads', authMiddleware, async (req, res) => {
    try {
        const { user_id, status, email, campaign_id } = req.query;
        let sql = 'SELECT * FROM leads WHERE 1=1';
        const params = [];

        if (user_id) {
            sql += ' AND user_id = ?';
            params.push(user_id);
        }
        if (status) {
            sql += ' AND status = ?';
            params.push(status);
        }
        if (email) {
            sql += ' AND email = ?';
            params.push(email);
        }
        if (campaign_id) {
            sql += ' AND campaign_id = ?';
            params.push(campaign_id);
        }

        sql += ' ORDER BY created_at DESC';
        const leads = await all(sql, params);
        res.json(leads);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/leads', authMiddleware, async (req, res) => {
    try {
        const { name, email, company, plan, message, source, user_id, campaign_id } = req.body;
        if (!name || !email) return res.status(400).json({ error: 'Name and email are required' });

        const result = await run(
            `INSERT INTO leads (name, email, company, plan, message, source, user_id, campaign_id, crm_sync_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
            [name, email, company || '', plan || '', message || '', source || 'website', user_id || null, campaign_id || null]
        );
        const lead = await get('SELECT * FROM leads WHERE id = ?', [result.id]);

        // Push to CRM in the background (do not delay the visitor response)
        pushLeadToCrm(lead).catch(() => {
            // Errors are already logged inside pushLeadToCrm
        });

        res.status(201).json(lead);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/leads/:id/status', authMiddleware, async (req, res) => {
    try {
        const { status } = req.body;
        await run('UPDATE leads SET status = ? WHERE id = ?', [status, req.params.id]);
        const lead = await get('SELECT * FROM leads WHERE id = ?', [req.params.id]);
        if (!lead) return res.status(404).json({ error: 'Lead not found' });
        res.json(lead);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== CRM push (background, non-blocking) =====
async function pushLeadToCrm(lead) {
    const start = Date.now();
    try {
        if (!process.env.CRM_API_BASE_URL || !process.env.CRM_API_TOKEN) {
            await run('UPDATE leads SET crm_sync_status = ? WHERE id = ?', ['failed', lead.id]);
            await logIntegration({
                system: 'crm',
                method: 'POST',
                url: `${process.env.CRM_API_BASE_URL || ''}/leads`,
                statusCode: null,
                durationMs: Date.now() - start,
                error: 'CRM not configured',
            });
            return;
        }

        // Fetch campaign name for notes
        let campaignName = null;
        if (lead.campaign_id) {
            const c = await get('SELECT name FROM campaigns WHERE id = ?', [lead.campaign_id]);
            campaignName = c ? c.name : null;
        }

        const result = await crmClient.createLead({
            name: lead.name,
            email: lead.email,
            phone: null,
            source: lead.source || 'website',
            status: 'new',
            notes: `Campaign: ${campaignName || 'unknown'} | Company: ${lead.company || ''} | Plan: ${lead.plan || ''} | Message: ${lead.message || ''}`,
            campaignId: lead.campaign_id,
            company: lead.company,
            plan: lead.plan,
            message: lead.message,
            localLeadId: lead.id,
        });

        if (!result.error && result.data) {
            const crmData = result.data.data || result.data;
            const crmLeadId = crmData.id;
            await run(
                'UPDATE leads SET crm_lead_id = ?, crm_sync_status = ?, crm_synced_at = CURRENT_TIMESTAMP WHERE id = ?',
                [crmLeadId, 'synced', lead.id]
            );
        } else {
            await run('UPDATE leads SET crm_sync_status = ? WHERE id = ?', ['failed', lead.id]);
        }
    } catch (err) {
        await run('UPDATE leads SET crm_sync_status = ? WHERE id = ?', ['failed', lead.id]);
    }
}

// Retry pending/failed leads every 5 minutes
setInterval(async () => {
    try {
        const leads = await all("SELECT * FROM leads WHERE crm_sync_status IN ('pending', 'failed') AND crm_lead_id IS NULL ORDER BY created_at ASC LIMIT 50");
        for (const lead of leads) {
            await pushLeadToCrm(lead);
        }
    } catch (e) {
        // Background job must never throw
    }
}, 5 * 60 * 1000);

// ===== CRM -> lead status sync (every 15 minutes) =====
async function syncCrmLeadStatuses() {
    try {
        const leads = await all("SELECT * FROM leads WHERE crm_lead_id IS NOT NULL ORDER BY updated_at ASC LIMIT 100");
        for (const lead of leads) {
            const result = await crmClient.getLead(lead.crm_lead_id);
            if (!result.error && result.data) {
                const crmData = result.data.data || result.data;
                const crmStatus = crmData.status;
                if (crmStatus && crmStatus !== lead.status) {
                    await run('UPDATE leads SET status = ?, crm_status = ? WHERE id = ?', [crmStatus, crmStatus, lead.id]);

                    // Count converted leads per campaign for CRM conversions
                    if (crmStatus === 'converted' && lead.campaign_id) {
                        const convertedCount = await get(
                            "SELECT COUNT(*) as c FROM leads WHERE campaign_id = ? AND status = 'converted'",
                            [lead.campaign_id]
                        );
                        await run(
                            'UPDATE campaigns SET crm_conversions = ? WHERE id = ?',
                            [convertedCount.c, lead.campaign_id]
                        );
                    }
                }
            }
        }
    } catch (e) {
        // Background job must never throw
    }
}

setInterval(syncCrmLeadStatuses, 15 * 60 * 1000);

// Manual push all leads endpoint (admin)
app.post('/api/admin/crm/push-all', authMiddleware, async (req, res) => {
    try {
        const leads = await all("SELECT * FROM leads WHERE crm_sync_status IN ('pending', 'failed') OR crm_lead_id IS NULL ORDER BY created_at ASC");
        let pushed = 0;
        for (const lead of leads) {
            await pushLeadToCrm(lead);
            pushed++;
        }
        res.json({ success: true, pushed });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== Analytics =====
app.get('/api/analytics', authMiddleware, async (req, res) => {
    try {
        const rows = await all(`
            SELECT date, SUM(impressions) as impressions, SUM(clicks) as clicks, SUM(spend) as spend, SUM(conversions) as conversions
            FROM analytics GROUP BY date ORDER BY date ASC
        `);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== Campaign ROI with POS sales (15-minute cache) =====
app.get('/api/campaigns/:id/roi', authMiddleware, async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const startDate = campaign.start_date;
        const endDate = campaign.end_date;
        if (!startDate || !endDate) {
            return res.status(400).json({ error: 'Campaign has no date range' });
        }

        // Check cache (15 minutes)
        const cacheRow = await get(
            `SELECT revenue, sales_count, cached_at FROM pos_sales_cache WHERE campaign_id = ? ORDER BY cached_at DESC LIMIT 1`,
            [req.params.id]
        );
        const cacheAgeMin = cacheRow
            ? (Date.now() - new Date(cacheRow.cached_at).getTime()) / 60000
            : Infinity;

        let revenue = 0;
        let salesCount = 0;

        if (cacheAgeMin < 15 && cacheRow) {
            revenue = cacheRow.revenue;
            salesCount = cacheRow.sales_count;
        } else {
            // Fetch POS sales across all pages for the campaign date range
            const result = await posClient.getSalesAllPages({ from: startDate, to: endDate });
            if (!result.error && result.data) {
                const sales = Array.isArray(result.data) ? result.data : (result.data.data || []);
                revenue = sales.reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);
                salesCount = sales.length;

                // Upsert cache
                await run(
                    `INSERT OR REPLACE INTO pos_sales_cache (campaign_id, sale_date, revenue, sales_count, cached_at)
                     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                    [req.params.id, endDate, revenue, salesCount]
                );
            }
        }

        const spend = Number(campaign.spend || 0);
        const roas = spend > 0 ? revenue / spend : 0;
        const roi = spend > 0 ? ((revenue - spend) / spend * 100) : 0;
        const crmConversions = Number(campaign.crm_conversions || 0);
        const costPerCrmConversion = crmConversions > 0 ? spend / crmConversions : 0;

        res.json({
            campaign_id: campaign.id,
            campaign_name: campaign.name,
            spend,
            revenue,
            total_orders: salesCount,
            roas: parseFloat(roas.toFixed(4)),
            roi: parseFloat(roi.toFixed(2)),
            profit: revenue - spend,
            crm_conversions: crmConversions,
            cost_per_crm_conversion: parseFloat(costPerCrmConversion.toFixed(2)),
            start_date: startDate,
            end_date: endDate,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== Campaign featured products (Inventory) =====
app.get('/api/campaigns/:id/products', authMiddleware, async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        let products = [];
        if (campaign.featured_products) {
            try {
                products = JSON.parse(campaign.featured_products);
            } catch (e) {
                products = [];
            }
        }
        res.json(products);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/campaigns/:id/products', authMiddleware, async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const { product_code } = req.body;
        if (!product_code) return res.status(400).json({ error: 'product_code is required' });

        // Fetch product from Inventory by code
        let productData = {};
        if (process.env.INVENTORY_API_BASE_URL && process.env.INVENTORY_API_KEY) {
            const invResult = await inventoryClient.getItems();
            if (!invResult.error && invResult.data) {
                const items = Array.isArray(invResult.data) ? invResult.data : (invResult.data.data || []);
                const item = items.find(i => i.code === product_code || i.product_code === product_code);
                if (item) {
                    productData = {
                        product_code: item.code || item.product_code || product_code,
                        product_name: item.name || item.product_name || `Product ${product_code}`,
                        stock_quantity: item.stock || item.stock_quantity || 0,
                        low_stock: item.low_stock || false,
                    };
                }
            }
        }

        // Fetch POS price by code
        let posPrice = 0;
        if (process.env.POS_API_BASE_URL && process.env.POS_API_KEY) {
            const posResult = await posClient.getProducts({ search: product_code });
            if (!posResult.error && posResult.data) {
                const products = Array.isArray(posResult.data) ? posResult.data : (posResult.data.data || []);
                const posProduct = products.find(p => p.code === product_code || p.product_code === product_code);
                if (posProduct) {
                    posPrice = Number(posProduct.price || 0);
                    if (!productData.stock_quantity) {
                        productData.stock_quantity = posProduct.stock || 0;
                    }
                    if (productData.low_stock === undefined) {
                        productData.low_stock = posProduct.low_stock || false;
                    }
                }
            }
        }

        // Update featured_products JSON on campaign
        let existing = [];
        if (campaign.featured_products) {
            try { existing = JSON.parse(campaign.featured_products); } catch (e) { existing = []; }
        }
        const alreadyExists = existing.find(p => p.product_code === product_code);
        if (!alreadyExists) {
            existing.push({
                product_code,
                product_name: productData.product_name || `Product ${product_code}`,
                stock_quantity: Number(productData.stock_quantity || 0),
                price: posPrice,
                low_stock: Boolean(productData.low_stock),
                added_at: new Date().toISOString(),
            });
            await run(
                'UPDATE campaigns SET featured_products = ? WHERE id = ?',
                [JSON.stringify(existing), req.params.id]
            );
        }

        res.status(201).json({
            product_code,
            product_name: productData.product_name || `Product ${product_code}`,
            stock_quantity: Number(productData.stock_quantity || 0),
            price: posPrice,
            low_stock: Boolean(productData.low_stock),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== Campaign spend -> Payment upsert =====
app.post('/api/campaigns/:id/payment', authMiddleware, async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const spend = Number(campaign.spend || 0);
        if (spend <= 0) {
            return res.status(400).json({ error: 'Campaign has no spend to record' });
        }

        const orderReference = `MKT-CAMP-${campaign.id}`;
        const result = await paymentClient.upsertPayment({
            orderReference,
            amount: spend,
            paymentMethod: 'ads',
            status: 'paid',
            source: 'marketing',
            description: campaign.name,
        });

        res.json({ success: true, orderReference, amount: spend, payment: result.data || result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== Partners read-only campaigns =====
app.get('/api/partners/campaigns', authMiddleware, async (req, res) => {
    try {
        const campaigns = await all('SELECT id, name, status, channel, budget, spend, impressions, clicks, conversions, crm_conversions, start_date, end_date, created_at FROM campaigns ORDER BY created_at DESC');
        res.json({ system: 'Lumen Marketing System', campaigns });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/partners/campaigns/:id', authMiddleware, async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
        res.json({ system: 'Lumen Marketing System', campaign });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== Integration status =====
app.get('/api/integration/status', authMiddleware, async (req, res) => {
    const systems = [
        { name: 'crm', baseUrl: process.env.CRM_API_BASE_URL, configured: Boolean(process.env.CRM_API_BASE_URL && process.env.CRM_API_TOKEN) },
        { name: 'pos', baseUrl: process.env.POS_API_BASE_URL, configured: Boolean(process.env.POS_API_BASE_URL && process.env.POS_API_KEY) },
        { name: 'inventory', baseUrl: process.env.INVENTORY_API_BASE_URL, configured: Boolean(process.env.INVENTORY_API_BASE_URL && process.env.INVENTORY_API_KEY) },
        { name: 'payment', baseUrl: process.env.PAYMENT_API_BASE_URL, configured: Boolean(process.env.PAYMENT_API_BASE_URL && process.env.PAYMENT_API_KEY) },
    ];

    const partnerStatus = {};
    for (const sys of systems) {
        let healthy = false;
        try {
            if (sys.name === 'crm') {
                healthy = await crmClient.health();
            } else if (sys.name === 'pos') {
                healthy = await posClient.health();
            } else if (sys.name === 'inventory') {
                healthy = await inventoryClient.health();
            } else if (sys.name === 'payment') {
                healthy = await paymentClient.health();
            }
        } catch (e) {
            healthy = false;
        }
        partnerStatus[sys.name] = {
            configured: sys.configured,
            online: healthy,
            baseUrl: sys.baseUrl || '',
        };
    }

    // Last 20 integration logs
    const logs = await all('SELECT * FROM integration_logs ORDER BY created_at DESC LIMIT 20');

    // Last successful sync per system
    const lastSync = {};
    for (const sys of systems) {
        const row = await get(
            'SELECT MAX(created_at) as last_success FROM integration_logs WHERE system = ? AND error IS NULL AND status_code >= 200 AND status_code < 300',
            [sys.name]
        );
        lastSync[sys.name] = row ? row.last_success : null;
    }

    res.json({
        marketing: 'online',
        partners: partnerStatus,
        last_sync: lastSync,
        recent_logs: logs,
    });
});

// ===== Auth =====
app.post('/api/auth/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const user = await get('SELECT id, name, email, role, password FROM users WHERE email = ?', [email]);
        if (!user) return res.status(401).json({ error: 'Invalid credentials' });

        const valid = await verifyPassword(password, user.password);
        if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

        const token = signToken({ id: user.id, email: user.email, role: user.role });
        res.json({
            user: { id: user.id, name: user.name, email: user.email, role: user.role },
            token,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/auth/register', async (req, res) => {
    try {
        const { name, email, password } = req.body;
        if (!name || !email || !password) return res.status(400).json({ error: 'Name, email, and password are required' });
        const existing = await get('SELECT id FROM users WHERE email = ?', [email]);
        if (existing) return res.status(409).json({ error: 'Email already registered' });
        const hashed = await hashPassword(password);
        const result = await run(
            'INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)',
            [name, email, hashed, 'user']
        );
        const user = await get('SELECT id, name, email, role FROM users WHERE id = ?', [result.id]);
        const token = signToken({ id: user.id, email: user.email, role: user.role });
        res.status(201).json({ user, token });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/auth/me', async (req, res) => {
    try {
        const authHeader = req.headers['authorization'];
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            // Backward compat: support ?token= query param
            const { token } = req.query;
            if (!token) return res.status(401).json({ error: 'No token' });
            const payload = verifyToken(token);
            if (!payload) return res.status(401).json({ error: 'Invalid token' });
            const user = await get('SELECT id, name, email, role FROM users WHERE id = ?', [payload.id]);
            if (!user) return res.status(401).json({ error: 'Invalid token' });
            return res.json({ user });
        }

        const token = authHeader.slice(7);
        const payload = verifyToken(token);
        if (!payload) return res.status(401).json({ error: 'Invalid token' });
        const user = await get('SELECT id, name, email, role FROM users WHERE id = ?', [payload.id]);
        if (!user) return res.status(401).json({ error: 'Invalid token' });
        res.json({ user });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== System info =====
app.get('/api/system', (req, res) => {
    res.json({
        system: 'Lumen Marketing System',
        system_url: 'http://3.107.41.153:3000',
        status: 'active',
        api_key_required: Boolean(MARKETING_API_KEY),
        api_key_header: 'x-api-key',
        endpoints: [
            { method: 'GET', path: '/api/health', auth: 'none' },
            { method: 'GET', path: '/api/dashboard/stats', auth: 'session or api key' },
            { method: 'GET', path: '/api/campaigns', auth: 'session or api key' },
            { method: 'GET', path: '/api/campaigns/:id', auth: 'session or api key' },
            { method: 'POST', path: '/api/campaigns', auth: 'session or api key' },
            { method: 'PUT', path: '/api/campaigns/:id', auth: 'session or api key' },
            { method: 'PATCH', path: '/api/campaigns/:id', auth: 'session or api key' },
            { method: 'DELETE', path: '/api/campaigns/:id', auth: 'session or api key' },
            { method: 'GET', path: '/api/leads', auth: 'session or api key' },
            { method: 'GET', path: '/api/leads?status=&email=&campaign_id=', auth: 'session or api key' },
            { method: 'POST', path: '/api/leads', auth: 'session or api key' },
            { method: 'PUT', path: '/api/leads/:id/status', auth: 'session or api key' },
            { method: 'GET', path: '/api/analytics', auth: 'session or api key' },
            { method: 'GET', path: '/api/campaigns/:id/roi', auth: 'session or api key' },
            { method: 'GET', path: '/api/campaigns/:id/products', auth: 'session or api key' },
            { method: 'POST', path: '/api/campaigns/:id/products', auth: 'session or api key' },
            { method: 'POST', path: '/api/campaigns/:id/payment', auth: 'session or api key' },
            { method: 'GET', path: '/api/partners/campaigns', auth: 'session or api key' },
            { method: 'GET', path: '/api/partners/campaigns/:id', auth: 'session or api key' },
            { method: 'GET', path: '/api/integration/status', auth: 'session or api key' },
            { method: 'POST', path: '/api/admin/crm/push-all', auth: 'session or api key' },
            { method: 'POST', path: '/api/auth/register', auth: 'none' },
            { method: 'POST', path: '/api/auth/login', auth: 'none' },
            { method: 'GET', path: '/api/auth/me', auth: 'session' },
            { method: 'GET', path: '/api/system', auth: 'none' },
        ],
    });
});

// ===== Start server =====
init().then(() => {
    app.listen(PORT, () => {
        console.log(`Lumen marketing system running on http://localhost:${PORT}`);
        if (!MARKETING_API_KEY) {
            console.warn('WARNING: MARKETING_API_KEY is not set. Key-protected routes will refuse requests.');
        }
    });
}).catch(err => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
});
