import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createSandboxApplication } from '../server/sandbox-app.mjs';
import { certificates, verifierFixture, order, customerInfo } from './helpers.mjs';

let certs; before(() => { certs = certificates(); }); after(() => certs.close());
const request = (path, token, body) => new Request('https://sandbox.example' + path, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
});
async function fixture(withWebhooks = false) {
    const dir = mkdtempSync(join(tmpdir(), 'sandbox-app-'));
    const save = (name, value) => { const file = join(dir, name); writeFileSync(file, value, { mode: 0o600 }); return file; };
    const env = { HUAWEI_APPLICATION_ID: 'test-app', HUAWEI_PACKAGE_NAME: 'org.example.app', HUAWEI_ENVIRONMENT: 'SANDBOX',
        HUAWEI_ISSUER_ID: 'issuer', HUAWEI_KEY_ID: 'kid', HUAWEI_PRIVATE_KEY_FILE: save('private.key', certs.key),
        HUAWEI_TRUSTED_ROOT_FILE: save('root.pem', certs.root), HUAWEI_PRODUCTS_FILE: save('products.json', JSON.stringify([{ id: 'premium.lifetime', type: 1 }])),
        ACCOUNT_BINDING_SECRET_FILE: save('binding.secret', Buffer.alloc(32, 1)), DATABASE_PATH: join(dir, 'deliveries.db'),
        SANDBOX_ADMIN_TOKEN_FILE: save('admin.secret', 'a'.repeat(48)), REVENUECAT_EXTERNAL_SECRET_KEY: 'test-secret', REVENUECAT_PUBLIC_API_KEY: 'test-public',
        ...(withWebhooks ? { REVENUECAT_APP_ID: 'app-test', REVENUECAT_WEBHOOK_AUTHORIZATION_FILE: save('hook.secret', 'Bearer ' + 'w'.repeat(48)) } : {}) };
    const app = await createSandboxApplication(env); const f = verifierFixture(certs); app.bridge.verifier = f.verifier;
    app.bridge.revenueCat = { async report() {}, async customer(id) { return customerInfo(id); } };
    if (app.bridge.revenueCatWebhooks) app.bridge.revenueCatWebhooks.revenueCat = app.bridge.revenueCat;
    return { ...f, app, env, token(customer) { return app.auth.exchange(app.auth.issuePairingCode(customer).code).accessToken; },
        close() { app.close(); rmSync(dir, { recursive: true, force: true }); } };
}
test('sandbox application refuses production and missing configuration before serving', async () => {
    await assert.rejects(createSandboxApplication({ HUAWEI_ENVIRONMENT: 'NORMAL' }), /SANDBOX/);
    await assert.rejects(createSandboxApplication({ HUAWEI_ENVIRONMENT: 'SANDBOX' }), /paths/);
});
test('health and authenticated test configuration disclose no provider keys or admin token', async () => {
    const f = await fixture(); try {
        assert.equal((await f.app.handle(request('/health/ready'))).status, 200);
        assert.equal((await f.app.handle(request('/v1/test-config'))).status, 401);
        const response = await f.app.handle(request('/v1/test-config', f.token('sdk-test:alice')));
        const body = await response.text(); const value = JSON.parse(body);
        assert.equal(value.environment, 'SANDBOX'); assert.equal(value.iapCredentialsVerified, false); assert.equal(value.packageName, 'org.example.app'); assert.equal(value.products[0].id, 'premium.lifetime');
        assert(!body.includes('test-secret')); assert(!body.includes('test-public')); assert(!body.includes('a'.repeat(48)));
    } finally { f.close(); }
});
test('full pairing endpoint flow creates a bridge session with the authenticated test identity', async () => {
    const f = await fixture(); try {
        const issued = await (await f.app.handle(request('/v1/test-admin/pairing-codes', 'a'.repeat(48), { customer: 'sdk-test:alice' }))).json();
        const paired = await (await f.app.handle(request('/v1/test-auth/exchange', null, { code: issued.code }), 'client')).json();
        const session = await (await f.app.handle(request('/v1/session', paired.accessToken))).json();
        assert.equal(session.appUserID, 'sdk-test:alice'); assert.equal(session.accountBinding, f.app.bridge.binding('sdk-test:alice'));
        assert.equal((await f.app.handle(request('/v1/test-auth/exchange', null, { code: issued.code }), 'client')).status, 401);
        assert.equal((await f.app.handle(request('/v1/test-auth/logout', paired.accessToken, {}))).status, 200);
        assert.equal((await f.app.handle(request('/v1/session', paired.accessToken))).status, 401);
    } finally { f.close(); }
});
test('test status and reconciliation are scoped to the authenticated customer', async () => {
    const f = await fixture(); try {
        const alice = f.token('sdk-test:alice'); const bob = f.token('sdk-test:bob');
        const initial = order(f.time, { developerPayload: f.app.bridge.binding('sdk-test:alice') }); f.setCurrent(initial);
        const receipt = certs.jws(initial);
        assert.equal((await f.app.handle(request('/v1/receipts', alice, { receipt }))).status, 200);
        const a = await (await f.app.handle(request('/v1/test-status', alice))).json();
        const b = await (await f.app.handle(request('/v1/test-status', bob))).json();
        assert.equal(a.deliveryCount, 1); assert.equal(a.lastObservedDelivery.state, 'active'); assert.equal(b.deliveryCount, 0);
        assert.equal(a.lastObservedDelivery.purchaseOrderID, initial.purchaseOrderId);
        assert.equal(a.lastObservedDelivery.purchaseToken, undefined); assert.equal(b.lastObservedDelivery, null);
        const empty = await (await f.app.handle(request('/v1/test-reconcile', bob, {}))).json(); assert.equal(empty.synced, 0);
        f.setCurrent({ ...initial, revocationTime: f.time });
        const reconciled = await (await f.app.handle(request('/v1/test-reconcile', alice, {}))).json(); assert.equal(reconciled.synced, 1);
        const refreshed = await (await f.app.handle(request('/v1/test-status', alice))).json(); assert.equal(refreshed.lastObservedDelivery.state, 'revoked');
    } finally { f.close(); }
});
test('refund target uses the latest purchase rather than the most recently reconciled old order', async () => {
    const f = await fixture(); try {
        const customer = 'sdk-test:alice'; const alice = f.token(customer);
        const initial = order(f.time, { developerPayload: f.app.bridge.binding(customer) }); f.setCurrent(initial);
        const receipt = certs.jws(initial);
        assert.equal((await f.app.handle(request('/v1/receipts', alice, { receipt }))).status, 200);
        const older = JSON.parse(f.app.bridge.ledger.deliveriesForCustomer(customer)[0].row);
        const newer = { ...older, orderID: 'newer-order', purchasedAt: older.purchasedAt + 1, updatedAt: older.updatedAt + 1 };
        f.app.bridge.ledger.stage(newer, customer, receipt);
        f.app.bridge.ledger.stage({ ...older, state: 'revoked', updatedAt: newer.updatedAt + 1 }, customer, receipt);
        const status = await (await f.app.handle(request('/v1/test-status', alice))).json();
        assert.equal(status.lastObservedDelivery.state, 'revoked');
        assert.deepEqual(status.latestRefundableDelivery, { productID: newer.productID, purchaseOrderID: newer.orderID });
        const empty = await (await f.app.handle(request('/v1/test-status', f.token('sdk-test:bob')))).json();
        assert.equal(empty.latestRefundableDelivery, null);
        f.app.bridge.ledger.stage({ ...newer, state: 'revoked', updatedAt: newer.updatedAt + 2 }, customer, receipt);
        const refunded = await (await f.app.handle(request('/v1/test-status', alice))).json();
        assert.equal(refunded.latestRefundableDelivery, null);
    } finally { f.close(); }
});
test('configured webhook endpoint authenticates independently and reports durable processing to its customer and admin', async () => {
    const f = await fixture(true); try {
        const body = { event: { id: 'provider-event', type: 'EXPIRATION', app_id: 'app-test', environment: 'SANDBOX', app_user_id: 'sdk-test:alice' } };
        const alice = f.token('sdk-test:alice');
        assert.equal((await f.app.handle(request('/v1/revenuecat/notifications', alice, body))).status, 401);
        assert.equal((await f.app.handle(request('/v1/revenuecat/notifications', 'w'.repeat(48), body))).status, 200);
        await f.app.process();
        const own = await (await f.app.handle(request('/v1/test-status', alice))).json();
        assert.equal(own.revenueCatNotifications.received, 1); assert.equal(own.revenueCatNotifications.pending, 0);
        assert.equal((await f.app.handle(request('/v1/test-admin/notifications', alice))).status, 401);
        const admin = await (await f.app.handle(request('/v1/test-admin/notifications', 'a'.repeat(48)))).json();
        assert.equal(admin.revenueCat.latest.processed, true);
    } finally { f.close(); }
});
