import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HuaweiStore } from '../dist/native/HuaweiStore.js';
import { BridgeBackend } from '../dist/native/BridgeBackend.js';
import { ErrorCode, PurchasesError } from '../dist/core/Types.js';
const product = { id: 'premium.monthly', type: 2, title: '', description: '', priceString: '' };
const code = expected => e => e instanceof PurchasesError && e.code === expected;

test('native store uses Huawei API with binding and supported product types', async () => {
    const calls = [];
    globalThis.harmonyIAP = {
        queryEnvironmentStatus: async () => {},
        queryProducts: async (_, args) => { calls.push(args); return args.productIds.map(id => ({ id, type: args.productType, name: 'Test', description: 'Description', localPrice: '¥9.90' })); },
        createPurchase: async (_, args) => { assert.equal(args.developerPayload, 'binding'); assert.equal(args.applicationUserName, 'binding'); return { purchaseData: 'signed' }; }
    };
    const store = new HuaweiStore({}); const products = await store.getProducts([{ id: 'lifetime', type: 1 }, { id: 'monthly', type: 2 }]);
    assert.equal(products.length, 2); assert.equal(products[1].priceString, '¥9.90'); assert.equal(await store.purchase(product, 'binding'), 'signed'); assert.equal(calls.length, 2);
});
for (const [nativeCode, expected] of [[1001860000, ErrorCode.PURCHASE_CANCELLED], [1001860001, ErrorCode.STORE_ERROR]]) {
    test('native purchase maps actual Huawei error ' + nativeCode, async () => {
        globalThis.harmonyIAP = { createPurchase: async () => { throw { code: nativeCode }; } };
        await assert.rejects(new HuaweiStore({}).purchase(product, 'binding'), code(expected));
    });
}
test('native restore explicitly queries ALL and forwards pagination', async () => {
    globalThis.harmonyIAP = { queryPurchases: async (_, args) => {
        assert.equal(args.productType, 2); assert.equal(args.queryType, 0); assert.equal(args.continuationToken, 'next'); return { purchaseDataList: ['signed'], continuationToken: 'last' };
    } };
    assert.deepEqual(await new HuaweiStore({}).queryPurchases(2, 'next'), { receipts: ['signed'], continuationToken: 'last' });
});
test('native acknowledgement only suppresses already-finished error', async () => {
    const store = new HuaweiStore({}); const delivery = { productType: 1, purchaseToken: 'token', purchaseOrderID: 'order' };
    globalThis.harmonyIAP = { finishPurchase: async (_, args) => { assert.equal(args.purchaseOrderId, 'order'); throw { code: 1001860053 }; } };
    await store.finish(delivery);
    globalThis.harmonyIAP.finishPurchase = async () => { throw { code: 1001860001 }; };
    await assert.rejects(store.finish(delivery), code(ErrorCode.STORE_ERROR));
});
for (const origin of ['http://example.com', 'https://example.com/path', 'https://user:pass@example.com', 'https://example.com?key=a', 'https://example.com/']) {
    test('native bridge rejects unsafe/noncanonical origin ' + origin, () => assert.throws(() => new BridgeBackend(origin, async () => 'token')));
}
test('native HTTP sets bounded responses, no redirect, no cache; destroys request after success', async () => {
    let destroyed = false;
    globalThis.harmonyHTTP = { createHttp: () => ({ request: async (url, options) => {
        assert.equal(url, 'https://bridge.example/v1/session'); assert.equal(options.header.Authorization, 'Bearer token');
        assert.equal(options.maxRedirects, 0); assert.equal(options.maxLimit, 262144); assert.equal(options.usingCache, false);
        return { responseCode: 200, result: JSON.stringify({ appUserID: 'alice', accountBinding: 'binding' }) };
    }, destroy: () => { destroyed = true; } }) };
    assert.equal((await new BridgeBackend('https://bridge.example', async () => 'token').getSession()).appUserID, 'alice'); assert(destroyed);
});
test('native bridge includes only receipt in POST and handles errors without response leaks', async () => {
    let destroyed = 0;
    globalThis.harmonyHTTP = { createHttp: () => ({ request: async (_, options) => {
        assert.equal(options.method, 'POST'); assert.deepEqual(JSON.parse(options.extraData), { receipt: 'signed' });
        return { responseCode: 503, result: 'sensitive server detail' };
    }, destroy: () => { destroyed++; } }) };
    await assert.rejects(new BridgeBackend('https://bridge.example', async () => 'token').syncReceipt('signed'), e => code(ErrorCode.BACKEND_ERROR)(e) && !e.message.includes('sensitive')); assert.equal(destroyed, 1);
});
test('native bridge categorizes transport failure and invalid token', async () => {
    globalThis.harmonyHTTP = { createHttp: () => ({ request: async () => { throw Error('raw transport detail'); }, destroy() {} }) };
    await assert.rejects(new BridgeBackend('https://bridge.example', async () => 'token').getCustomerInfo(), code(ErrorCode.NETWORK_ERROR));
    await assert.rejects(new BridgeBackend('https://bridge.example', async () => '').getSession(), code(ErrorCode.NOT_CONFIGURED));
});
test('native environment and catalog errors retain safe store error category', async () => {
    const store = new HuaweiStore({});
    globalThis.harmonyIAP = { queryEnvironmentStatus: async () => { throw { code: 1001860054 }; } };
    await assert.rejects(store.checkEnvironment(), code(ErrorCode.STORE_ERROR));
    await assert.rejects(store.getProducts([{ id: 'p', type: 1 }]), code(ErrorCode.STORE_ERROR));
});
test('native subscription management forwards group and reports store rejection', async () => {
    const store = new HuaweiStore({}); globalThis.harmonyIAP = { showManagedSubscriptions: async (_, ui, group) => { assert.equal(group, 'premium'); } };
    await store.manageSubscriptions('premium'); globalThis.harmonyIAP.showManagedSubscriptions = async () => { throw { code: 1001860001 }; };
    await assert.rejects(store.manageSubscriptions('premium'), code(ErrorCode.STORE_ERROR));
});
test('native restore maps store error and empty continuation correctly', async () => {
    const store = new HuaweiStore({}); globalThis.harmonyIAP = { queryPurchases: async () => ({ purchaseDataList: [] }) };
    assert.deepEqual(await store.queryPurchases(1, ''), { receipts: [], continuationToken: '' });
    globalThis.harmonyIAP.queryPurchases = async () => { throw { code: 1001860001 }; };
    await assert.rejects(store.queryPurchases(1, ''), code(ErrorCode.STORE_ERROR));
});
test('native restore accepts Huawei empty purchase results with an omitted purchaseDataList', async () => {
    globalThis.harmonyIAP = { queryPurchases: async () => ({}) };
    assert.deepEqual(await new HuaweiStore({}).queryPurchases(2, ''), { receipts: [], continuationToken: '' });
});
test('native HTTP rejects oversized response and destroys client', async () => {
    let destroyed = false; globalThis.harmonyHTTP = { createHttp: () => ({ request: async () => ({ responseCode: 200, result: 'x'.repeat(262145) }), destroy: () => { destroyed = true; } }) };
    await assert.rejects(new BridgeBackend('https://bridge.example', async () => 'token').getSession(), code(ErrorCode.INVALID_RESPONSE)); assert(destroyed);
});
