import { createHmac, createHash } from 'node:crypto';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 512;

async function requestJSON(request) {
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw Error('JSON required');
    const reader = request.body?.getReader(); if (!reader) throw Error('Body required');
    const chunks = []; let size = 0;
    try {
        while (true) {
            const { value, done } = await reader.read(); if (done) break;
            size += value.length;
            if (size > 70000) { await reader.cancel(); throw Error('Body too large'); }
            chunks.push(value);
        }
    } finally { reader.releaseLock(); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** authenticate(request) MUST validate your application's access token and return a stable user ID. */
export class PurchasesBridge {
    constructor({ authenticate, verifier, revenueCat, ledger, bindingSecret, now = Date.now }) {
        if (typeof authenticate !== 'function' || !Buffer.isBuffer(bindingSecret) || bindingSecret.length < 32) throw Error('Authenticator and 32-byte binding secret required');
        this.authenticate = authenticate; this.verifier = verifier; this.revenueCat = revenueCat; this.ledger = ledger;
        this.bindingSecret = bindingSecret; this.tail = Promise.resolve(); this.now = now;
    }
    binding(customer) { return createHmac('sha256', this.bindingSecret).update(customer).digest('hex'); }
    // Serialize stage/report/readback; persisted ownership also protects across restarts.
    serial(work) {
        const pending = this.tail.then(work); this.tail = pending.catch(() => {}); return pending;
    }
    async deliver(receipt, customer) {
        return this.serial(async () => {
            const row = await this.verifier.verifyReceipt(receipt, this.binding(customer));
            if (row.accountBinding !== this.binding(customer)) throw Error('Verifier returned wrong owner');
            // Status/renewal metadata can change without changing the last order's signedTime.
            // All queries here are serialized and authoritative; allocate a durable monotonic observation version.
            row.updatedAt = this.ledger.nextVersion(row, this.now());
            const identity = this.ledger.stage(row, customer, receipt);
            await this.revenueCat.report(row, customer);
            this.ledger.markSynced(identity, row.updatedAt);
            const customerInfo = await this.revenueCat.customer(customer);
            return { customerInfo, delivery: { productID: row.productID, productType: row.productType,
                purchaseToken: row.purchaseToken, purchaseOrderID: row.orderID, shouldFinish: row.shouldFinish } };
        });
    }
    async handle(request) {
        const path = new URL(request.url).pathname;
        if (path === '/v1/revenuecat/notifications') return this.revenueCatWebhooks
            ? this.revenueCatWebhooks.handle(request) : json({ error: 'webhook_not_configured' }, 503);
        if (!['/v1/session', '/v1/customer', '/v1/receipts'].includes(path)) return json({ error: 'not_found' }, 404);
        const method = path === '/v1/receipts' ? 'POST' : 'GET';
        if (request.method !== method) return json({ error: 'method_not_allowed' }, 405);
        let customer;
        try { customer = await this.authenticate(request); if (!text(customer)) throw Error('Invalid identity'); }
        catch { return json({ error: 'unauthorized' }, 401); }
        if (path === '/v1/session') return json({ appUserID: customer, accountBinding: this.binding(customer),
            environment: this.verifier.environment, applicationID: this.verifier.applicationID });
        if (path === '/v1/customer') {
            try { return json(await this.revenueCat.customer(customer)); }
            catch { return json({ error: 'customer_unavailable' }, 503); }
        }
        let receipt;
        try {
            const body = await requestJSON(request);
            if (!body || Object.keys(body).length !== 1 || typeof body.receipt !== 'string' || !body.receipt || body.receipt.length > 65536) throw Error('Invalid receipt');
            receipt = body.receipt;
        } catch { return json({ error: 'invalid_request' }, 400); }
        try { return json(await this.deliver(receipt, customer)); }
        catch { return json({ error: 'verification_or_delivery_failed', retryWithRestore: true }, 503); }
    }
    /** Run periodically AND after notifications. Freshly query Huawei; never replay stale grants. */
    async reconcile(limit = 100) {
        const items = this.ledger.deliveries(limit); let synced = 0; let failed = 0;
        for (const item of items) {
            try { await this.deliver(item.receipt, item.customer); synced++; }
            catch { failed++; }
        }
        return { synced, failed };
    }
    async acceptNotification(request) {
        if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
        try {
            const body = await requestJSON(request);
            const payload = this.verifier.jws.verify(body.jwsNotification);
            const meta = payload.notificationMetaData;
            if (payload.notificationVersion !== 'v3' || !text(payload.notificationRequestId) || !text(payload.notificationType) ||
                meta?.applicationId !== this.verifier.applicationID || meta.environment !== this.verifier.environment) throw Error('Invalid notification');
            if (payload.notificationType === 'TEST') {
                if (meta.packageName !== 'testPackageName' || meta.type !== 0 || meta.environment !== 'NORMAL') throw Error('Invalid test notification');
                return json({ accepted: true });
            }
            if (meta.packageName !== this.verifier.packageName || ![1, 2].includes(meta.type) || !text(meta.purchaseToken) ||
                (meta.subGroupGenerationId !== undefined && !text(meta.subGroupGenerationId))) throw Error('Invalid notification scope');
            const digest = createHash('sha256').update(body.jwsNotification).digest('hex');
            this.ledger.addNotification(payload.notificationRequestId, digest, meta.purchaseToken, meta.subGroupGenerationId);
            return json({ accepted: true });
        } catch { return json({ error: 'invalid_notification' }, 400); }
    }
    async processNotifications() {
        let synced = 0; let failed = 0;
        for (const event of this.ledger.notifications()) {
            try {
                const item = this.ledger.byNotification(event.token, event.subscription);
                if (!item) throw Error('Purchase not yet bound');
                await this.deliver(item.receipt, item.customer);
                this.ledger.finishNotification(event.id); synced++;
            } catch { failed++; }
        }
        return { synced, failed };
    }
}
