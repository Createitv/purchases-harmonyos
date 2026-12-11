import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeliveryLedger } from '../server/ledger.mjs';
import { RevenueCatWebhooks } from '../server/revenuecat-webhooks.mjs';

const authorization = 'Bearer ' + 'a'.repeat(48);
const envelope = patch => ({ api_version: '1.0', event: { id: 'event-1', type: 'CANCELLATION', environment: 'SANDBOX', app_id: 'app-test',
    app_user_id: 'alice', aliases: ['alice'], entitlement_ids: ['premium'], ...patch } });
const request = (body, auth = authorization, signature) => new Request('https://bridge.example/v1/revenuecat/notifications', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: auth,
        ...(signature ? { 'X-RevenueCat-Webhook-Signature': signature } : {}) }, body: JSON.stringify(body)
});
function fixture(options = {}) {
    const ledger = new DeliveryLedger(':memory:'); const calls = [];
    const revenueCat = { async customer(id) { calls.push(id); return { appUserID: id, entitlements: [{ identifier: 'premium', isActive: true }] }; } };
    const hooks = new RevenueCatWebhooks({ ledger, revenueCat, authorization, appID: 'app-test', environment: 'SANDBOX', ...options });
    return { ledger, calls, revenueCat, hooks };
}
test('webhook authenticates, enforces app/environment and tolerates new fields', async () => {
    const f = fixture(); try {
        assert.equal((await f.hooks.handle(request(envelope(), 'wrong'))).status, 401);
        assert.equal((await f.hooks.handle(request(envelope({ app_id: 'another' })))).status, 400);
        assert.equal((await f.hooks.handle(request(envelope({ environment: 'PRODUCTION' })))).status, 400);
        assert.equal((await f.hooks.handle(request(envelope({ future_field: { example: true } })))).status, 200);
        assert.equal(f.hooks.status().received, 1);
    } finally { f.ledger.close(); }
});
test('duplicate/out-of-order cancellation is durable and observes fresh access instead of revoking', async () => {
    const f = fixture(); try {
        assert.equal((await f.hooks.handle(request(envelope()))).status, 200);
        const duplicate = await (await f.hooks.handle(request(envelope()))).json(); assert.equal(duplicate.duplicate, true);
        assert.equal(f.calls.length, 0); assert.equal(f.hooks.status('alice').pending, 1);
        assert.deepEqual(await f.hooks.process(), { processed: 1, failed: 0 });
        assert.equal(f.calls.length, 1);
        const state = JSON.parse(f.ledger.db.prepare('SELECT info FROM rc_customer_observations WHERE customer=?').get('alice').info);
        assert.equal(state.entitlements[0].isActive, true);
        await f.hooks.process(); assert.equal(f.calls.length, 1);
    } finally { f.ledger.close(); }
});
test('test events acknowledge once and never read or grant a sample customer', async () => {
    const f = fixture(); try {
        assert.equal((await f.hooks.handle(request(envelope({ type: 'TEST', environment: 'PRODUCTION', app_id: 'sample-app' })))).status, 200);
        assert.deepEqual(await f.hooks.process(), { processed: 0, failed: 0 });
        assert.equal(f.hooks.status().pending, 0); assert.equal(f.calls.length, 0);
    } finally { f.ledger.close(); }
});
test('transfer re-reads both sides and aliases without mutating purchase ownership', async () => {
    const f = fixture(); try {
        await f.hooks.handle(request(envelope({ type: 'TRANSFER', app_user_id: undefined, aliases: undefined,
            transferred_from: ['alice'], transferred_to: ['bob'] })));
        await f.hooks.process(); assert.deepEqual(f.calls, ['alice', 'bob']);
        assert.equal(f.ledger.deliveries().length, 0);
    } finally { f.ledger.close(); }
});
test('nullable optional identity fields do not reject an otherwise valid event', async () => {
    const f = fixture(); try {
        assert.equal((await f.hooks.handle(request(envelope({ aliases: null, original_app_user_id: null,
            transferred_from: null, transferred_to: null, redeemed_by: null })))).status, 200);
        await f.hooks.process(); assert.deepEqual(f.calls, ['alice']);
    } finally { f.ledger.close(); }
});
test('provider failure remains queued across restart and retries with backoff', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rc-hooks-')); let ledger = new DeliveryLedger(join(dir, 'ledger.db')); let now = 100000;
    const options = { authorization, appID: 'app-test', environment: 'SANDBOX', now: () => now };
    try {
        let hooks = new RevenueCatWebhooks({ ...options, ledger, revenueCat: { async customer() { throw Error('offline'); } } });
        await hooks.handle(request(envelope())); assert.deepEqual(await hooks.process(), { processed: 0, failed: 1 });
        ledger.close(); ledger = new DeliveryLedger(join(dir, 'ledger.db'));
        const calls = []; hooks = new RevenueCatWebhooks({ ...options, ledger, revenueCat: { async customer(id) { calls.push(id); return { appUserID: id, entitlements: [] }; } } });
        await hooks.process(); assert.equal(calls.length, 0); now += 15000;
        assert.deepEqual(await hooks.process(), { processed: 1, failed: 0 }); assert.equal(hooks.status().pending, 0);
    } finally { ledger.close(); rmSync(dir, { recursive: true, force: true }); }
});
test('optional webhook HMAC checks raw body, freshness and signature', async () => {
    const secret = 'signing-secret', now = 1700000000000, body = envelope();
    const f = fixture({ signingSecret: secret, now: () => now });
    try {
        const timestamp = Math.floor(now / 1000);
        const mac = createHmac('sha256', secret).update(timestamp + '.' + JSON.stringify(body)).digest('hex');
        assert.equal((await f.hooks.handle(request(body))).status, 401);
        assert.equal((await f.hooks.handle(request(body, authorization, `t=${timestamp},v1=${'0'.repeat(64)}`))).status, 401);
        assert.equal((await f.hooks.handle(request(body, authorization, `t=${timestamp - 301},v1=${mac}`))).status, 401);
        assert.equal((await f.hooks.handle(request(body, authorization, `t=${timestamp},v1=${mac}`))).status, 200);
    } finally { f.ledger.close(); }
});
