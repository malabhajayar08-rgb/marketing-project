const path = require('path');
const Database = require('sqlite3').Database;
const bcrypt = require('bcrypt');

const dbPath = path.join(__dirname, 'lumen.db');
const db = new Database(dbPath);

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({ id: this.lastID, changes: this.changes });
        });
    });
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows);
        });
    });
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row);
        });
    });
}

async function init() {
    await run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT DEFAULT 'admin',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await run(`CREATE TABLE IF NOT EXISTS campaigns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        status TEXT DEFAULT 'draft',
        channel TEXT,
        budget REAL DEFAULT 0,
        spend REAL DEFAULT 0,
        impressions INTEGER DEFAULT 0,
        clicks INTEGER DEFAULT 0,
        conversions INTEGER DEFAULT 0,
        crm_conversions INTEGER DEFAULT 0,
        start_date TEXT,
        end_date TEXT,
        featured_products TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await run(`CREATE TABLE IF NOT EXISTS leads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        company TEXT,
        plan TEXT,
        message TEXT,
        source TEXT DEFAULT 'website',
        status TEXT DEFAULT 'new',
        campaign_id INTEGER,
        crm_lead_id INTEGER,
        crm_sync_status TEXT DEFAULT 'pending',
        crm_synced_at DATETIME,
        user_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
    )`);

    // Safe ALTER TABLE additions for existing databases
    const addColumn = async (table, columnDef) => {
        try {
            await run(`ALTER TABLE ${table} ADD COLUMN ${columnDef}`);
        } catch (e) {
            // Column may already exist
        }
    };

    await addColumn('leads', 'campaign_id INTEGER');
    await addColumn('leads', 'crm_lead_id INTEGER');
    await addColumn('leads', 'crm_sync_status TEXT DEFAULT pending');
    await addColumn('leads', 'crm_synced_at DATETIME');
    await addColumn('campaigns', 'featured_products TEXT');
    await addColumn('campaigns', 'crm_conversions INTEGER DEFAULT 0');

    await run(`CREATE TABLE IF NOT EXISTS integration_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        system TEXT NOT NULL,
        method TEXT NOT NULL,
        url TEXT NOT NULL,
        status_code INTEGER,
        duration_ms INTEGER,
        error TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    await run(`CREATE TABLE IF NOT EXISTS pos_sales_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id INTEGER NOT NULL,
        sale_date TEXT NOT NULL,
        revenue REAL DEFAULT 0,
        sales_count INTEGER DEFAULT 0,
        cached_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (campaign_id) REFERENCES campaigns(id)
    )`);

    await run(`CREATE TABLE IF NOT EXISTS analytics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id INTEGER,
        date TEXT NOT NULL,
        impressions INTEGER DEFAULT 0,
        clicks INTEGER DEFAULT 0,
        spend REAL DEFAULT 0,
        conversions INTEGER DEFAULT 0,
        FOREIGN KEY (campaign_id) REFERENCES campaigns(id)
    )`);

    // Seed default admin user with bcrypt-hashed password
    const existing = await get('SELECT id FROM users WHERE email = ?', ['admin@lumen.io']);
    if (!existing) {
        const hashedPassword = await bcrypt.hash('admin123', 10);
        await run('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)',
            ['Admin User', 'admin@lumen.io', hashedPassword, 'admin']);
    }

    // Seed sample campaigns
    const count = await get('SELECT COUNT(*) as c FROM campaigns');
    if (count.c === 0) {
        const campaigns = [
            ['Q4 Holiday Campaign', 'active', 'social', 5000, 3200, 125000, 4500, 180, 0, '2026-10-01', '2026-12-31', null],
            ['Product Launch Email', 'active', 'email', 2000, 1400, 85000, 3200, 95, 0, '2026-11-01', '2026-11-30', null],
            ['Brand Awareness Display', 'paused', 'display', 8000, 4100, 210000, 2100, 60, 0, '2026-11-15', '2026-12-15', null],
            ['Retargeting Ads', 'active', 'social', 3000, 1850, 62000, 2900, 110, 0, '2026-10-15', '2026-12-15', null],
        ];
        for (const c of campaigns) {
            await run(`INSERT INTO campaigns (name, status, channel, budget, spend, impressions, clicks, conversions, crm_conversions, start_date, end_date, featured_products)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, c);
        }
    }
}

async function hashPassword(plainPassword) {
    return bcrypt.hash(plainPassword, 10);
}

async function verifyPassword(plainPassword, hashedPassword) {
    return bcrypt.compare(plainPassword, hashedPassword);
}

module.exports = { db, run, all, get, init, hashPassword, verifyPassword };
