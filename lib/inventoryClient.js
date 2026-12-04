// lib/inventoryClient.js — Inventory integration client (owner: Kleyr)
// Base URL: http://15.135.255.11:8080/api
// Auth: X-API-KEY header (configurable header name via INVENTORY_API_KEY_HEADER)

const { BaseClient } = require('./baseClient');

class InventoryClient extends BaseClient {
    constructor({ baseUrl, apiKey, apiKeyHeader = 'X-API-KEY', timeoutMs, logIntegration }) {
        super({ baseUrl, timeoutMs, systemName: 'inventory', logIntegration });
        this.apiKey = apiKey;
        this.apiKeyHeader = apiKeyHeader;
    }

    get headers() {
        return {
            [this.apiKeyHeader]: this.apiKey,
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

    async getItems({ perPage = 100 } = {}) {
        const params = new URLSearchParams({ per_page: String(perPage) });
        return this.request(`/items?${params}`, {
            method: 'GET',
            headers: this.headers,
        });
    }

    async getLowStockItems() {
        return this.request('/items/stock-limit', {
            method: 'GET',
            headers: this.headers,
        });
    }

    async getCategories() {
        return this.request('/categories', {
            method: 'GET',
            headers: this.headers,
        });
    }

    async getSummary() {
        return this.request('/summary/all', {
            method: 'GET',
            headers: this.headers,
        });
    }
}

module.exports = { InventoryClient };
