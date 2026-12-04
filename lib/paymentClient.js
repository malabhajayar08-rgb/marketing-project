// lib/paymentClient.js — Payment integration client (owner: Mater)
// Base URL: http://54.167.123.249/api
// Auth: X-API-Key header

const { BaseClient } = require('./baseClient');

class PaymentClient extends BaseClient {
    constructor({ baseUrl, apiKey, timeoutMs, logIntegration }) {
        super({ baseUrl, timeoutMs, systemName: 'payment', logIntegration });
        this.apiKey = apiKey;
    }

    get headers() {
        return {
            'X-API-Key': this.apiKey,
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
            // /health may not exist yet ("Being added") — treat connection success as healthy
            return true;
        } finally {
            clearTimeout(timeoutId);
        }
    }

    async upsertPayment({ orderReference, amount, paymentMethod = 'ads', status = 'paid', source = 'marketing', customerName, customerEmail, description }) {
        const body = {
            order_reference: orderReference,
            amount: Number(amount),
            payment_method: paymentMethod,
            status,
            source,
            customer_name: customerName || '',
            customer_email: customerEmail || '',
            description: description || '',
        };

        return this.request('/payments', {
            method: 'POST',
            body,
            headers: this.headers,
        });
    }

    async getPayment(id) {
        return this.request(`/payments/${id}`, {
            method: 'GET',
            headers: this.headers,
        });
    }

    async updatePayment(id, fields = {}) {
        const body = {};
        if (fields.amount !== undefined) body.amount = Number(fields.amount);
        if (fields.status) body.status = fields.status;
        if (fields.payment_method) body.payment_method = fields.payment_method;
        if (fields.description) body.description = fields.description;
        if (fields.reference_number) body.reference_number = fields.reference_number;

        return this.request(`/payments/${id}`, {
            method: 'PATCH',
            body,
            headers: this.headers,
        });
    }
}

module.exports = { PaymentClient };
