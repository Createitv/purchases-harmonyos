import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Purchases } from '../dist/core/Purchases.js';
import { BridgeBackend } from '../dist/native/BridgeBackend.js';
import { PurchasesBridge } from '../server/bridge.mjs';
import { DeliveryLedger } from '../server/ledger.mjs';
import { RevenueCatClient } from '../server/revenuecat.mjs';
import { certificates, verifierFixture, order } from './helpers.mjs';

test('socket integration: SDK -> native HTTP adapter -> authenticated bridge -> signed Huawei query -> SQLite -> RC -> finish; then refund reconciliation', async () => {
    const certs = certificates(); const ledger = new DeliveryLedger(':memory:');
    const f = verifierFixture(certs); const records = []; const entitlement = new Map(); let providerOffline = false;
    const revenueCat = new RevenueCatClient({ externalSecretKey: 'test-external-secret', publicAPIKey: 'test-public-key', now: () => f.time,
        fetchImpl: async (url, init) => {
            if (providerOffline) return new Response('', { status: 503 });
            if (init.method === 'POST') {
                const body = JSON.parse(init.body); records.push(body);
                if (body.purchase) entitlement.set(body.purchase.customer_id, body.purchase.status === 'owned');
                return Response.json({ purchase: 'external-test-id' });
            }
            const customer = decodeURIComponent(url.split('/').at(-1));
            return Response.json({ subscriber: { entitlements: entitlement.get(customer) ? { premium: { product_identifier: 'premium.lifetime', expires_date: null } } : {} } });
        } });
    const bridge = new PurchasesBridge({ verifier: f.verifier, ledger, revenueCat, bindingSecret: Buffer.alloc(32, 1),
        authenticate: async r => { if (r.headers.get('authorization') !== 'Bearer test-session') throw Error('unauthorized'); return 'alice'; } });
    const initial = order(f.time, { developerPayload: bridge.binding('alice') }); const receipt = certs.jws(initial); f.setCurrent(initial);
    const server = createServer(async (req, res) => {
        try {
            const chunks = []; for await (const chunk of req) chunks.push(chunk);
            const response = await bridge.handle(new Request('https://bridge.example' + req.url, { method: req.method, headers: req.headers,
                ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) }));
            res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(await response.text());
        } catch { res.writeHead(500); res.end(); }
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); const origin = 'http://127.0.0.1:' + server.address().port;
    let acknowledgements = 0;
    globalThis.harmonyHTTP = { createHttp: () => ({ async request(url, options) {
        const response = await fetch(url.replace('https://bridge.example', origin), { method: options.method,
            headers: options.header, ...(options.method === 'POST' ? { body: options.extraData } : {}), redirect: 'error' });
        return { responseCode: response.status, result: await response.text() };
    }, destroy() {} }) };
    const store = { async checkEnvironment() {}, async getProducts() { return []; }, async purchase() { return receipt; },
        async queryPurchases() { return { receipts: [receipt], continuationToken: '' }; },
        async finish() { assert.equal(ledger.deliveries()[0].synced, 1); assert(records.some(r => r.purchase)); acknowledgements++; }, async manageSubscriptions() {} };
    const sdk = new Purchases(store, new BridgeBackend('https://bridge.example', async () => 'test-session'));
    const product = { id: 'premium.lifetime', type: 1, title: 'Lifetime', description: '', priceString: '¥9.90' };
    try {
        await sdk.configure(); providerOffline = true;
        await assert.rejects(sdk.purchaseProduct(product)); assert.equal(acknowledgements, 0); assert.equal(ledger.deliveries()[0].synced, 0);
        providerOffline = false; const restored = await sdk.restorePurchases(); assert.equal(restored.restoredCount, 1); assert.equal(acknowledgements, 1);
        assert(Purchases.hasActiveEntitlement(restored.customerInfo, 'premium'));
        assert.equal(records.filter(r => r.payment?.payment_identifier.endsWith(':charge')).length, 1);
        f.setCurrent({ ...initial, revocationTime: f.time });
        assert.deepEqual(await bridge.reconcile(), { synced: 1, failed: 0 });
        assert.equal(Purchases.hasActiveEntitlement(await sdk.getCustomerInfo(), 'premium'), false);
        assert(records.some(r => r.payment?.amount_in_local_currency.gross === -9.9));
    } finally {
        server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); ledger.close(); certs.close();
    }
});
