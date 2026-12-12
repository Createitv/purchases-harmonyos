import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DeliveryLedger } from '../server/ledger.mjs';
import { PurchasesBridge } from '../server/bridge.mjs';
import { RevenueCatClient, externalPurchase, externalPayments } from '../server/revenuecat.mjs';
import { certificates, verifierFixture, order, group, customerInfo } from './helpers.mjs';
let certs; before(() => { certs = certificates(); }); after(() => certs.close());
const request = (path = '/v1/receipts', body = { receipt: 'receipt' }, token = 'alice') => new Request('https://bridge.example' + path, {
    method: ['/v1/session', '/v1/customer', '/wrong'].includes(path) ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    ...(['/v1/session', '/v1/customer', '/wrong'].includes(path) ? {} : { body: JSON.stringify(body) })
});
function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'harmony-bridge-')); const path = join(dir, 'ledger.db');
    const f = verifierFixture(certs); const sent = []; const ledger = new DeliveryLedger(path); let fail = false;
    const revenueCat = { async report(row, customer) { if (fail) throw Error('offline'); sent.push({ row, customer }); }, async customer(id) { return customerInfo(id); } };
    const args = { authenticate: async r => { const token = r.headers.get('authorization'); if (!['Bearer alice', 'Bearer bob'].includes(token)) throw Error('bad auth'); return token.slice(7); },
        verifier: f.verifier, revenueCat, ledger, bindingSecret: Buffer.alloc(32, 1) };
    const bridge = new PurchasesBridge(args); const initial = order(f.time, { developerPayload: bridge.binding('alice') }); f.setCurrent(initial);
    return { ...f, bridge, ledger, args, path, initial, receipt: certs.jws(initial), sent, fail: value => { fail = value; },
        close: () => { ledger.close(); rmSync(dir, { recursive: true, force: true }); } };
}
test('session derives stable account binding from authenticated customer', async () => {
    const f = setup(); try {
        const a = await (await f.bridge.handle(request('/v1/session'))).json(); const b = await (await f.bridge.handle(request('/v1/session', null, 'bob'))).json();
        assert.equal(a.appUserID, 'alice'); assert.equal(a.accountBinding.length, 64); assert.notEqual(a.accountBinding, b.accountBinding);
    } finally { f.close(); }
});
test('bridge rejects unauthenticated clients, bad routes, methods and injected customer fields', async () => {
    const f = setup(); try {
        assert.equal((await f.bridge.handle(request('/v1/session', null, 'unknown'))).status, 401);
        assert.equal((await f.bridge.handle(request('/wrong'))).status, 404);
        assert.equal((await f.bridge.handle(new Request('https://bridge.example/v1/receipts'))).status, 405);
        assert.equal((await f.bridge.handle(request('/v1/receipts', { receipt: f.receipt, customer: 'bob' }))).status, 400);
        assert.equal(f.sent.length, 0);
    } finally { f.close(); }
});
test('verified delivery is durable and bound before external reporting', async () => {
    const f = setup(); try {
        f.args.revenueCat.report = async (row, customer) => {
            const stored = f.ledger.deliveries(); assert.equal(stored.length, 1); assert.equal(stored[0].customer, customer); assert.equal(stored[0].synced, 0);
            f.sent.push({ row, customer });
        };
        const response = await f.bridge.handle(request('/v1/receipts', { receipt: f.receipt }));
        assert.equal(response.status, 200); assert.equal((await response.json()).delivery.shouldFinish, true);
        assert.equal(f.ledger.deliveries()[0].synced, 1);
        await f.bridge.deliver(f.receipt, 'alice'); assert.equal(f.ledger.deliveries().length, 1);
    } finally { f.close(); }
});
test('signed receipt cannot be transferred to another customer', async () => {
    const f = setup(); try {
        await f.bridge.deliver(f.receipt, 'alice'); const response = await f.bridge.handle(request('/v1/receipts', { receipt: f.receipt }, 'bob'));
        assert.equal(response.status, 503); assert.equal(f.sent.length, 1); assert.equal(f.ledger.deliveries()[0].customer, 'alice');
    } finally { f.close(); }
});
test('outbox survives RC outage and restart, then re-queries current refund instead of replaying a grant', async () => {
    const f = setup(); let restarted;
    try {
        f.fail(true); assert.equal((await f.bridge.handle(request('/v1/receipts', { receipt: f.receipt }))).status, 503);
        assert.equal(f.ledger.deliveries()[0].synced, 0);
        restarted = new DeliveryLedger(f.path); const bridge = new PurchasesBridge({ ...f.args, ledger: restarted });
        f.setCurrent({ ...f.initial, revocationTime: f.time }); f.fail(false);
        assert.deepEqual(await bridge.reconcile(), { synced: 1, failed: 0 }); assert.equal(f.sent[0].row.state, 'revoked');
    } finally { restarted?.close(); f.close(); }
});
test('ledger rejects ownership replacement, stale status and equal-version contradiction', () => {
    const ledger = new DeliveryLedger(':memory:');
    try {
        const row = { applicationID: 'a', environment: 'SANDBOX', productType: 1, orderID: 'o', accountBinding: 'b', updatedAt: 10, state: 'active' };
        ledger.stage(row, 'alice', 'receipt');
        assert.throws(() => ledger.stage(row, 'bob', 'receipt'));
        assert.throws(() => ledger.stage({ ...row, updatedAt: 9 }, 'alice', 'receipt'));
        assert.throws(() => ledger.stage({ ...row, state: 'revoked' }, 'alice', 'receipt'));
        ledger.stage({ ...row, updatedAt: 11, state: 'revoked' }, 'alice', 'receipt');
        ledger.markSynced(ledger.deliveries()[0].identity, 10); assert.equal(ledger.deliveries()[0].synced, 0);
    } finally { ledger.close(); }
});
function notification(f, overrides = {}, metaOverrides = {}) {
    return certs.jws({ notificationVersion: 'v3', notificationRequestId: 'event', notificationType: 'DID_REVOKE', signedTime: f.time,
        notificationMetaData: { applicationId: 'test-app', packageName: 'org.example.app', environment: 'SANDBOX', type: 1, purchaseToken: 'purchase-token-1', ...metaOverrides }, ...overrides });
}
function notifyRequest(signed) { return new Request('https://bridge.example/notifications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jwsNotification: signed }) }); }
test('notification is persisted before ACK, deduplicated, retried and re-queries bound receipt', async () => {
    const f = setup(); try {
        const signed = notification(f); assert.equal((await f.bridge.acceptNotification(notifyRequest(signed))).status, 200);
        assert.equal((await f.bridge.acceptNotification(notifyRequest(signed))).status, 200); assert.equal(f.ledger.notifications().length, 1);
        assert.deepEqual(await f.bridge.processNotifications(), { synced: 0, failed: 1 });
        await f.bridge.deliver(f.receipt, 'alice'); f.setCurrent({ ...f.initial, revocationTime: f.time + 1 });
        assert.deepEqual(await f.bridge.processNotifications(), { synced: 1, failed: 0 });
        assert.equal(f.sent.at(-1).row.state, 'active'); // future revocation is not effective yet
        assert.equal(f.ledger.notifications().length, 0);
    } finally { f.close(); }
});
for (const meta of [{ applicationId: 'foreign' }, { environment: 'NORMAL' }, { packageName: 'other' }, { type: 0 }]) {
    test('notification rejects wrong scope ' + JSON.stringify(meta), async () => {
        const f = setup(); try { assert.equal((await f.bridge.acceptNotification(notifyRequest(notification(f, {}, meta)))).status, 400); }
        finally { f.close(); }
    });
}
test('conflicting event ID is rejected and invalid JWS never reaches inbox', async () => {
    const f = setup(); try {
        await f.bridge.acceptNotification(notifyRequest(notification(f)));
        assert.equal((await f.bridge.acceptNotification(notifyRequest(notification(f, { notificationType: 'CHANGED' })))).status, 400);
        assert.equal((await f.bridge.acceptNotification(notifyRequest('invalid'))).status, 400);
    } finally { f.close(); }
});
test('RC payload separates environments, uses stable subscription identity and preserves cancellation access', async () => {
    const f = setup(); try {
        const g = group(f.time, { renewalInfo: { environment: 'SANDBOX', subGroupGenerationId: 'generation-1', autoRenewStatusCode: '0' } }, { developerPayload: f.bridge.binding('alice') });
        f.setCurrent(g); const row = await f.verifier.verifyReceipt(certs.jws(g), f.bridge.binding('alice'));
        const p = externalPurchase(row, 'alice').purchase;
        assert.equal(p.source_subscription_identifier, 'huawei:SANDBOX:test-app:generation-1'); assert.equal(p.gives_access, true); assert.equal(p.auto_renewal_status, 'will_not_renew');
        const production = externalPurchase({ ...row, environment: 'NORMAL' }, 'alice').purchase; assert.notEqual(production.source_subscription_identifier, p.source_subscription_identifier);
    } finally { f.close(); }
});
test('one-time refund carries distinct payment IDs with negative refund amount', async () => {
    const f = setup(); try {
        f.setCurrent({ ...f.initial, revocationTime: f.time }); const row = await f.verifier.verifyReceipt(f.receipt, f.bridge.binding('alice'));
        assert.equal(externalPurchase(row, 'alice').purchase.status, 'refunded'); const payments = externalPayments(row);
        assert.equal(payments.length, 2); assert.notEqual(payments[0].payment.payment_identifier, payments[1].payment.payment_identifier);
        assert.equal(payments[1].payment.amount_in_local_currency.gross, -9.9);
    } finally { f.close(); }
});
test('RevenueCat reports status before payment and uses app-specific secret only on server', async () => {
    const f = setup(); try {
        const calls = []; const client = new RevenueCatClient({ externalSecretKey: 'external-secret', publicAPIKey: 'public-key', now: () => f.time,
            fetchImpl: async (url, init) => {
                calls.push({ url, init }); return init.method === 'POST' ? Response.json({ purchase: 'p' }) : Response.json({ subscriber: { entitlements: { premium: { product_identifier: 'p', expires_date: null } } } });
            } });
        const row = await f.verifier.verifyReceipt(f.receipt, f.bridge.binding('alice')); await client.report(row, 'alice'); const info = await client.customer('alice /');
        assert.equal(calls[0].init.headers.Authorization, 'Bearer external-secret'); assert.equal(calls[2].init.headers.Authorization, 'Bearer public-key');
        assert(calls[2].url.endsWith('/alice%20%2F')); assert.equal(info.entitlements[0].isActive, true);
    } finally { f.close(); }
});
test('RC HTTP failure is surfaced without leaking response body', async () => {
    const client = new RevenueCatClient({ externalSecretKey: 'external', publicAPIKey: 'public', fetchImpl: async () => new Response('secret diagnostic', { status: 429 }) });
    await assert.rejects(client.customer('alice'), e => !e.message.includes('secret diagnostic'));
});
test('invalid key configuration and malformed RC customer data are rejected', async () => {
    assert.throws(() => new RevenueCatClient({ externalSecretKey: 'a b', publicAPIKey: 'p' }));
    const client = new RevenueCatClient({ externalSecretKey: 's', publicAPIKey: 'p', fetchImpl: async () => Response.json({ subscriber: { entitlements: { premium: { product_identifier: 'p', expires_date: 'invalid' } } } }) });
    await assert.rejects(client.customer('alice'));
});
test('one-time refund uses the original purchase timestamp required by the live external API', async () => {
    const f = setup(); try {
        f.setCurrent({ ...f.initial, revocationTime: f.time });
        const row = await f.verifier.verifyReceipt(f.receipt, f.bridge.binding('alice'));
        row.updatedAt = f.time + 60000;
        const payload = externalPurchase(row, 'alice').purchase;
        assert.equal(payload.status, 'refunded');
        assert.equal(payload.updated_at, new Date(row.purchasedAt).toISOString());
        assert.notEqual(payload.updated_at, new Date(row.updatedAt).toISOString());
    } finally { f.close(); }
});

test('ended Huawei subscriptions cannot forward a future sandbox calendar date as current access', async () => {
    const f = setup(); try {
        const g = group(f.time, {}, { developerPayload: f.bridge.binding('alice') });
        f.setCurrent(g); const verified = await f.verifier.verifyReceipt(certs.jws(g), f.bridge.binding('alice'));
        const future = f.time + 180 * 86400000;
        const row = { ...verified, purchasedAt: f.time - 1000, updatedAt: f.time, expiresAt: future };
        for (const state of ['expired', 'revoked', 'billing_retry']) {
            const payload = externalPurchase({ ...row, state }, 'alice').purchase;
            assert.equal(payload.gives_access, false);
            assert.equal(Date.parse(payload.current_period_ends_at), f.time);
        }
        const cancelled = externalPurchase({ ...row, state: 'active', autoRenewal: 'will_not_renew' }, 'alice').purchase;
        assert.equal(cancelled.gives_access, true);
        assert.equal(Date.parse(cancelled.current_period_ends_at), future);
        const past = externalPurchase({ ...row, state: 'expired', expiresAt: f.time - 500 }, 'alice').purchase;
        assert.equal(Date.parse(past.current_period_ends_at), f.time - 500);
        assert.throws(() => externalPurchase({ ...row, state: 'expired', purchasedAt: f.time + 1 }, 'alice'), /period/);
    } finally { f.close(); }
});
