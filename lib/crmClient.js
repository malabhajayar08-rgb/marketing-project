// lib/crmClient.js — CRM integration client (owner: Mark)
// Base URL: http://15.134.236.34/api/v1
// Auth: Authorization: Bearer <CRM_API_TOKEN>

const { BaseClient } = require('./baseClient');

const CRM_LEAD_SOURCES = ['Website', 'Referral', 'LinkedIn', 'Cold Outreach', 'Event', 'Advertisement', 'Other'];
const CRM_LEAD_STATUSES = ['new', 'contacted', 'qualified', 'lost', 'converted'];

function mapLeadSource(source) {
    const s = (source || 'website').toLowerCase();
    if (s === 'website' || s === 'web') return 'Website';
    if (s === 'social' || s === 'ads' || s === 'advertisement') return 'Advertisement';
    if (s === 'email') return 'Other';
    return 'Other';
}

class CrmClient extends BaseClient {
    constructor({ baseUrl, token, timeoutMs, logIntegration }) {
        super({ baseUrl, timeoutMs, systemName: 'crm', logIntegration });
        this.token = token;
    }

    get headers() {
        return {
            'Authorization': `Bearer ${this.token}`,
        };
    }

    async health() {
        // CRM /up is at the root, not under /api/v1
        const root = this.baseUrl.replace(/\/api\/v1$/, '');
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
            const res = await fetch(`${root}/up`, {
                method: 'GET',
                headers: { 'Accept': 'application/json' },
                signal: controller.signal,
            });
            clearTimeout(timeoutId);
            return res.ok;
        } catch (e) {
            return false;
        }
    }

    async createLead({ name, email, phone, source, status, notes, campaignId, company, plan, message, localLeadId }) {
        const body = {
            name,
            email,
            phone: phone || '',
            source: mapLeadSource(source),
            status: CRM_LEAD_STATUSES.includes(status) ? status : 'new',
            notes: `Campaign: ${campaignId || 'unknown'} | Company: ${company || ''} | Plan: ${plan || ''} | Message: ${message || ''}`,
            external_source: 'marketing',
            external_id: String(localLeadId),
        };

        return this.request('/leads', {
            method: 'POST',
            body,
            headers: this.headers,
        });
    }

    async getLead(crmLeadId) {
        return this.request(`/leads/${crmLeadId}`, {
            method: 'GET',
            headers: this.headers,
        });
    }

    async getLeads({ status, page = 1 } = {}) {
        const params = new URLSearchParams({ page: String(page) });
        if (status) params.set('status', status);
        return this.request(`/leads?${params}`, {
            method: 'GET',
            headers: this.headers,
        });
    }
}

module.exports = { CrmClient, CRM_LEAD_STATUSES, CRM_LEAD_SOURCES };
