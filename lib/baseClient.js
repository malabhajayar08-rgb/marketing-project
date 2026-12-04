// lib/baseClient.js — Base partner API client with timeout, retry, and integration logging

class BaseClient {
    constructor({ baseUrl, timeoutMs = 10000, maxRetries = 2, systemName, logIntegration }) {
        this.baseUrl = baseUrl;
        this.timeoutMs = timeoutMs;
        this.maxRetries = maxRetries;
        this.systemName = systemName;
        this.logIntegration = logIntegration;
    }

    async request(path, { method = 'GET', body = null, headers = {} } = {}) {
        const url = this.baseUrl + path;
        const start = Date.now();
        let statusCode = null;
        let errorMsg = null;
        let responseData = null;

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

        const fetchOpts = {
            method,
            headers: {
                'Accept': 'application/json',
                ...headers,
            },
            signal: controller.signal,
        };

        if (body && (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE')) {
            fetchOpts.headers['Content-Type'] = 'application/json';
            fetchOpts.body = JSON.stringify(body);
        }

        let lastErr;
        for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
            try {
                clearTimeout(timeoutId);
                const res = await fetch(url, fetchOpts);
                statusCode = res.status;

                if (!res.ok) {
                    const text = await res.text();
                    errorMsg = `HTTP ${res.status}: ${text}`;
                    if (res.status >= 500 && attempt < this.maxRetries) {
                        lastErr = new Error(errorMsg);
                        await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
                        continue;
                    }
                    await this._log(url, method, statusCode, errorMsg, Date.now() - start);
                    return { error: true, status: statusCode, message: errorMsg };
                }

                responseData = await res.json();
                await this._log(url, method, statusCode, null, Date.now() - start);
                return { error: false, data: responseData };
            } catch (err) {
                lastErr = err;
                if (err.name === 'AbortError') {
                    errorMsg = `Request timeout after ${this.timeoutMs}ms`;
                } else {
                    errorMsg = err.message;
                }
                if (attempt < this.maxRetries) {
                    await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
                    continue;
                }
                await this._log(url, method, statusCode, errorMsg, Date.now() - start);
                return { error: true, message: errorMsg };
            }
        }

        await this._log(url, method, statusCode, errorMsg, Date.now() - start);
        return { error: true, message: errorMsg || 'Request failed' };
    }

    async _log(url, method, statusCode, error, durationMs) {
        if (!this.logIntegration) return;
        try {
            await this.logIntegration({
                system: this.systemName,
                method,
                url,
                status_code: statusCode || null,
                duration_ms: durationMs,
                error: error || null,
            });
        } catch (e) {
            // Logging must never throw
        }
    }
}

module.exports = { BaseClient };
