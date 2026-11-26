require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { init, all, get, run, db } = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Dashboard stats
app.get('/api/dashboard/stats', async (req, res) => {
    try {
        const totalCampaigns = await get('SELECT COUNT(*) as c FROM campaigns');
        const activeCampaigns = await get("SELECT COUNT(*) as c FROM campaigns WHERE status = 'active'");
        const totalSpend = await get('SELECT COALESCE(SUM(spend), 0) as total FROM campaigns');
        const totalImpressions = await get('SELECT COALESCE(SUM(impressions), 0) as total FROM campaigns');
        const totalClicks = await get('SELECT COALESCE(SUM(clicks), 0) as total FROM campaigns');
        const totalConversions = await get('SELECT COALESCE(SUM(conversions), 0) as total FROM campaigns');
        const totalLeads = await get('SELECT COUNT(*) as c FROM leads');
        const newLeads = await get("SELECT COUNT(*) as c FROM leads WHERE status = 'new'");

        const ctr = totalImpressions.total > 0 ? ((totalClicks.total / totalImpressions.total) * 100).toFixed(2) : 0;
        const cvr = totalClicks.total > 0 ? ((totalConversions.total / totalClicks.total) * 100).toFixed(2) : 0;

        res.json({
            totalCampaigns: totalCampaigns.c,
            activeCampaigns: activeCampaigns.c,
            totalSpend: totalSpend.total,
            totalImpressions: totalImpressions.total,
            totalClicks: totalClicks.total,
            totalConversions: totalConversions.total,
            totalLeads: totalLeads.c,
            newLeads: newLeads.c,
            ctr: parseFloat(ctr),
            cvr: parseFloat(cvr),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// List campaigns
app.get('/api/campaigns', async (req, res) => {
    try {
        const campaigns = await all('SELECT * FROM campaigns ORDER BY created_at DESC');
        res.json(campaigns);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get single campaign
app.get('/api/campaigns/:id', async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
        res.json(campaign);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Create campaign
app.post('/api/campaigns', async (req, res) => {
    try {
        const { name, status, channel, budget, start_date, end_date } = req.body;
        if (!name) return res.status(400).json({ error: 'Name is required' });
        const result = await run(
            `INSERT INTO campaigns (name, status, channel, budget, start_date, end_date)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [name, status || 'draft', channel || '', budget || 0, start_date || null, end_date || null]
        );
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [result.id]);
        res.status(201).json(campaign);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update campaign
app.put('/api/campaigns/:id', async (req, res) => {
    try {
        const { name, status, channel, budget, spend, impressions, clicks, conversions, start_date, end_date } = req.body;
        await run(
            `UPDATE campaigns SET name = ?, status = ?, channel = ?, budget = ?, spend = ?, impressions = ?, clicks = ?, conversions = ?, start_date = ?, end_date = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [name, status, channel, budget, spend, impressions, clicks, conversions, start_date, end_date, req.params.id]
        );
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
        res.json(campaign);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Delete campaign
app.delete('/api/campaigns/:id', async (req, res) => {
    try {
        const result = await run('DELETE FROM campaigns WHERE id = ?', [req.params.id]);
        if (result.changes === 0) return res.status(404).json({ error: 'Campaign not found' });
        res.json({ message: 'Campaign deleted' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// List leads
app.get('/api/leads', async (req, res) => {
    try {
        const { user_id } = req.query;
        let leads;
        if (user_id) {
            leads = await all('SELECT * FROM leads WHERE user_id = ? ORDER BY created_at DESC', [user_id]);
        } else {
            leads = await all('SELECT * FROM leads ORDER BY created_at DESC');
        }
        res.json(leads);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Create lead (from website form)
app.post('/api/leads', async (req, res) => {
    try {
        const { name, email, company, plan, message, source, user_id } = req.body;
        if (!name || !email) return res.status(400).json({ error: 'Name and email are required' });
        const result = await run(
            `INSERT INTO leads (name, email, company, plan, message, source, user_id)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [name, email, company || '', plan || '', message || '', source || 'website', user_id || null]
        );
        const lead = await get('SELECT * FROM leads WHERE id = ?', [result.id]);

        // Forward lead to CRM (server-side only)
        const crmResult = await callPartnerAPI(
            process.env.CRM_BASE_URL,
            process.env.CRM_API_KEY,
            '/leads',
            'POST',
            {
                name: lead.name,
                email: lead.email,
                company: lead.company,
                plan: lead.plan,
                message: lead.message,
                source: lead.source,
                marketing_lead_id: lead.id,
            }
        );
        if (!crmResult.error && crmResult.data && crmResult.data.id) {
            await run('UPDATE leads SET crm_lead_id = ? WHERE id = ?', [crmResult.data.id, lead.id]);
            lead.crm_lead_id = crmResult.data.id;
        }

        res.status(201).json(lead);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update lead status
app.put('/api/leads/:id/status', async (req, res) => {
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

// Analytics over time
app.get('/api/analytics', async (req, res) => {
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

// Login (simple)
app.post('/api/auth/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const user = await get('SELECT id, name, email, role FROM users WHERE email = ? AND password = ?', [email, password]);
        if (!user) return res.status(401).json({ error: 'Invalid credentials' });
        res.json({ user, token: 'demo-token-' + user.id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Register (simple)
app.post('/api/auth/register', async (req, res) => {
    try {
        const { name, email, password } = req.body;
        if (!name || !email || !password) return res.status(400).json({ error: 'Name, email, and password are required' });
        const existing = await get('SELECT id FROM users WHERE email = ?', [email]);
        if (existing) return res.status(409).json({ error: 'Email already registered' });
        const result = await run(
            'INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)',
            [name, email, password, 'user']
        );
        const user = await get('SELECT id, name, email, role FROM users WHERE id = ?', [result.id]);
        res.status(201).json({ user, token: 'demo-token-' + user.id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Verify session
app.get('/api/auth/me', async (req, res) => {
    try {
        const { token } = req.query;
        if (!token) return res.status(401).json({ error: 'No token' });
        const userId = token.replace('demo-token-', '');
        const user = await get('SELECT id, name, email, role FROM users WHERE id = ?', [userId]);
        if (!user) return res.status(401).json({ error: 'Invalid token' });
        res.json({ user });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});


 // Start server
 init().then(() => {
  app.listen(PORT, () => {
    console.log(`Lumen marketing system running on http://localhost:${PORT}`);
  });
}).catch(err => {
 console.error('Failed to initialize database:', err);
  process.exit(1);
 });
// ===== PARTNER SYSTEM INTEGRATION =====
// Call partner APIs only from server-side (keys never exposed to browser)

async function callPartnerAPI(baseUrl, apiKey, path, method = 'GET', body = null) {
    const url = `${baseUrl}${path}`;
    const options = {
        method,
        headers: {
            'Accept': 'application/json',
            'x-api-key': apiKey || '',
        },
    };
    if (body && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(body);
    }
    try {
        const res = await fetch(url, options);
        if (!res.ok) {
            return { error: true, status: res.status, message: `Partner API error ${res.status}` };
        }
        const data = await res.json();
        return { error: false, data };
    } catch (err) {
        return { error: true, message: err.message };
    }
}

// ===== MARKETING SYSTEM - kagaya nung sa kanila =====
const MARKETING_API_KEY = process.env.MARKETING_API_KEY || 'lumen-marketing-key-123';

const checkMarketingKey = (req, res, next) => {
  const key = req.headers['x-api-key'];
  if (!key || key !== MARKETING_API_KEY) {
    return res.status(401).json({ error: 'Invalid or missing API key' });
  }
  next();
};

// GET /api/system - System info kagaya nung sa kanila
app.get('/api/system', (req, res) => {
  res.json({
    system: 'Lumen Marketing System',
    system_url: 'http://32.236.136.7',
    status: 'active',
    endpoints: [
      { method: 'GET', path: '/api/health' },
      { method: 'GET', path: '/api/dashboard/stats' },
      { method: 'GET', path: '/api/campaigns' },
      { method: 'POST', path: '/api/campaigns' },
      { method: 'GET', path: '/api/leads' },
      { method: 'POST', path: '/api/leads' },
      { method: 'GET', path: '/api/system' }
    ],
    api_key_required: true,
    api_key_header: 'x-api-key'
  });
});

// GET /api/system/stats - Protected, kailangan ng KEY
app.get('/api/system/stats', checkMarketingKey, async (req, res) => {
  try {
    const campaigns = await get('SELECT COUNT(*) as c FROM campaigns');
    const leads = await get('SELECT COUNT(*) as c FROM leads');
    res.json({ success: true, campaigns: campaigns.c, leads: leads.c });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== CRM INTEGRATION =====
// Webhook: CRM sends lead status updates back to marketing
app.post('/api/webhooks/crm/lead-status', async (req, res) => {
    try {
        const { lead_id, status, crm_lead_id } = req.body;
        if (!status) return res.status(400).json({ error: 'status is required' });

        if (crm_lead_id) {
            await run('UPDATE leads SET crm_status = ?, status = ? WHERE crm_lead_id = ?', [status, status, crm_lead_id]);
        } else if (lead_id) {
            await run('UPDATE leads SET crm_status = ?, status = ? WHERE id = ?', [status, status, lead_id]);
        } else {
            return res.status(400).json({ error: 'lead_id or crm_lead_id is required' });
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== POS INTEGRATION =====
// Campaign ROI measured with real POS sales
app.get('/api/campaigns/:id/roi', async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        // Fetch POS sales for this campaign (server-side only)
        const posResult = await callPartnerAPI(
            process.env.POS_BASE_URL,
            process.env.POS_API_KEY,
            `/sales?campaign_id=${req.params.id}`,
            'GET'
        );

        let totalSales = 0;
        let totalOrders = 0;
        if (!posResult.error && posResult.data) {
            const sales = Array.isArray(posResult.data) ? posResult.data : (posResult.data.sales || []);
            totalSales = sales.reduce((sum, s) => sum + (Number(s.sale_amount) || 0), 0);
            totalOrders = sales.length;

            // Cache POS sales locally
            for (const s of sales) {
                await run(
                    `INSERT OR IGNORE INTO pos_sales (pos_sale_id, campaign_id, product_id, quantity, sale_amount, sale_date) VALUES (?, ?, ?, ?, ?, ?)`,
                    [s.id || s.pos_sale_id, req.params.id, s.product_id, Number(s.quantity) || 1, Number(s.sale_amount) || 0, s.sale_date]
                );
            }
        }

        const spend = Number(campaign.spend || 0);
        const revenue = totalSales;
        const roi = spend > 0 ? ((revenue - spend) / spend * 100) : 0;
        const roas = spend > 0 ? revenue / spend : 0;

        res.json({
            campaign_id: campaign.id,
            campaign_name: campaign.name,
            spend,
            revenue: totalSales,
            total_orders: totalOrders,
            roi: parseFloat(roi.toFixed(2)),
            roas: parseFloat(roas.toFixed(2)),
            profit: revenue - spend,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== INVENTORY INTEGRATION =====
// Campaigns feature real products and stock from Inventory
app.get('/api/campaigns/:id/products', async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const products = await all('SELECT * FROM campaign_products WHERE campaign_id = ? ORDER BY featured_at DESC', [req.params.id]);
        res.json(products);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/campaigns/:id/products', async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const { product_id } = req.body;
        if (!product_id) return res.status(400).json({ error: 'product_id is required' });

        // Fetch product details from Inventory system (server-side only)
        const invResult = await callPartnerAPI(
            process.env.INVENTORY_BASE_URL,
            process.env.INVENTORY_API_KEY,
            `/products/${product_id}`,
            'GET'
        );

        let productData = {};
        if (!invResult.error && invResult.data) {
            productData = invResult.data;
        } else {
            productData = { product_id, product_name: `Product ${product_id}`, stock_quantity: 0, price: 0 };
        }

        const result = await run(
            `INSERT INTO campaign_products (campaign_id, product_id, product_name, stock_quantity, price) VALUES (?, ?, ?, ?, ?)`,
            [req.params.id, product_id, productData.product_name || productData.name || `Product ${product_id}`, Number(productData.stock_quantity) || 0, Number(productData.price) || 0]
        );

        const product = await get('SELECT * FROM campaign_products WHERE id = ?', [result.id]);
        res.status(201).json(product);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== PARTNERS INTEGRATION =====
// Partners read campaigns securely (API key required, server-side only)
const checkPartnerKey = (req, res, next) => {
    const key = req.headers['x-api-key'];
    if (!key || key !== process.env.PARTNER_API_KEY) {
        return res.status(401).json({ error: 'Invalid or missing API key' });
    }
    next();
};

app.get('/api/partners/campaigns', checkPartnerKey, async (req, res) => {
    try {
        const campaigns = await all('SELECT id, name, status, channel, budget, spend, impressions, clicks, conversions, start_date, end_date, created_at FROM campaigns ORDER BY created_at DESC');
        res.json({ system: 'Lumen Marketing System', campaigns });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/partners/campaigns/:id', checkPartnerKey, async (req, res) => {
    try {
        const campaign = await get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
        res.json({ system: 'Lumen Marketing System', campaign });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ===== INTEGRATION STATUS =====
app.get('/api/integration/status', async (req, res) => {
    const systems = {
        crm: process.env.CRM_BASE_URL,
        pos: process.env.POS_BASE_URL,
        inventory: process.env.INVENTORY_BASE_URL,
        partner: process.env.PARTNER_BASE_URL,
    };
    const partnerStatus = {};
    for (const [name, baseUrl] of Object.entries(systems)) {
        try {
            const healthUrl = baseUrl.replace('/api', '') + '/api/health';
            const partnerRes = await fetch(healthUrl, {
                method: 'GET',
                headers: { 'Accept': 'application/json' },
            });
            partnerStatus[name] = partnerRes.ok ? 'online' : 'offline';
        } catch (err) {
            partnerStatus[name] = 'offline';
        }
    }
    res.json({ marketing: 'online', partners: partnerStatus });
});

