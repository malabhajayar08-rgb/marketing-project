// lib/posClient.js — POS integration client (owner: Zen, GreenCart POS)
// Base URL: http://54.252.38.189/api/v1
// Auth: X-API-KEY header (read-only API)

const { BaseClient } = require('./baseClient');

class PosClient extends BaseClient {
    constructor({ baseUrl, apiKey, timeoutMs, logIntegration }) {
        super({ baseUrl, timeoutMs, systemName: 'pos', logIntegration });
        this.apiKey = apiKey;
    }

    get headers() {
        return {
            'X-API-KEY': this.apiKey,
        };
    }

    async health() {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
            const res = await fetch(`${this.baseUrl}/health`, {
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

    async getSales({ from, to, perPage = 100, page = 1 }) {
        const params = new URLSearchParams({
            per_page: String(perPage),
            page: String(page),
        });
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        return this.request(`/sales?${params}`, {
            method: 'GET',
            headers: this.headers,
        });
    }

    async getSalesAllPages({ from, to }) {
        // Fetch all pages of sales for a date range
        let allSales = [];
        let page = 1;
        let lastPage = 1;

        do {
            const result = await this.getSales({ from, to, perPage: 100, page });
            if (result.error) break;
            const data = result.data;
            const pageSales = Array.isArray(data) ? data : (data.data || []);
            allSales = allSales.concat(pageSales);
            lastPage = data.last_page || data.meta?.last_page || 1;
            page++;
        } while (page <= lastPage);

        return { error: false, data: allSales };
    }

    async getSummary({ date }) {
        const params = new URLSearchParams();
        if (date) params.set('date', date);
        return this.request(`/summary?${params}`, {
            method: 'GET',
            headers: this.headers,
        });
    }

    async getProducts({ search, categoryId, perPage = 20 }) {
        const params = new URLSearchParams({ per_page: String(perPage) });
        if (search) params.set('search', search);
        if (categoryId) params.set('category_id', categoryId);
        return this.request(`/products?${params}`, {
            method: 'GET',
            headers: this.headers,
        });
    }
}

module.exports = { PosClient };
