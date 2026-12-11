import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Purchases } from '../dist/core/Purchases.js';
import { PurchasesError, ErrorCode, ProductType } from '../dist/core/Types.js';
import { customerInfo } from './helpers.mjs';

const product = { id: 'premium.monthly', type: ProductType.AUTO_RENEWABLE, title: 'Monthly', description: '', priceString: '¥9.90' };
function setup() {
    const events = []; const info = customerInfo();
    const result = { customerInfo: info, delivery: { productID: product.id, productType: product.type, purchaseToken: 'token', purchaseOrderID: 'order', shouldFinish: true } };
    const backend = { async getSession() { return { appUserID: 'alice', accountBinding: 'binding' }; }, async getCustomerInfo() { return info; },
        async syncReceipt(receipt) { events.push('sync:' + receipt); return result; } };
    const store = { async checkEnvironment() { events.push('environment'); }, async getProducts() { return [product]; },
        async purchase(p, binding) { assert.equal(binding, 'binding'); events.push('purchase'); return 'receipt'; },
        async queryPurchases() { return { receipts: [], continuationToken: '' }; },
        async finish() { events.push('finish'); }, async manageSubscriptions(id) { events.push('manage:' + id); } };
    return { sdk: new Purchases(store, backend), store, backend, result, events, info };
}
const isCode = code => error => error instanceof PurchasesError && error.code === code;

test('unconfigured calls fail and do not lock future configuration', async () => {
    const f = setup(); await assert.rejects(f.sdk.getCustomerInfo(), isCode(ErrorCode.NOT_CONFIGURED));
    await f.sdk.configure(); assert.deepEqual(await f.sdk.getCustomerInfo(), customerInfo());
});
test('purchase verifies and delivers before acknowledging Huawei', async () => {
    const f = setup(); await f.sdk.configure(); await f.sdk.purchaseProduct(product);
    assert.deepEqual(f.events, ['environment', 'purchase', 'sync:receipt', 'finish']);
});
test('backend rejection never acknowledges', async () => {
    const f = setup(); f.backend.syncReceipt = async () => { throw Error('offline'); };
    await f.sdk.configure(); await assert.rejects(f.sdk.purchaseProduct(product)); assert(!f.events.includes('finish'));
});
test('wrong verified product never acknowledges', async () => {
    const f = setup(); f.result.delivery.productID = 'foreign'; await f.sdk.configure();
    await assert.rejects(f.sdk.purchaseProduct(product), isCode(ErrorCode.INVALID_RESPONSE)); assert(!f.events.includes('finish'));
});
test('wrong customer never acknowledges', async () => {
    const f = setup(); f.result.customerInfo = customerInfo('bob'); await f.sdk.configure();
    await assert.rejects(f.sdk.purchaseProduct(product), isCode(ErrorCode.INVALID_RESPONSE)); assert(!f.events.includes('finish'));
});
test('acknowledgement failure is explicitly recoverable', async () => {
    const f = setup(); f.store.finish = async () => { throw Error('offline'); }; await f.sdk.configure();
    await assert.rejects(f.sdk.purchaseProduct(product), e => isCode(ErrorCode.DELIVERY_PENDING)(e) && e.recoverable);
});
test('already delivered order does not finish again', async () => {
    const f = setup(); f.result.delivery.shouldFinish = false; await f.sdk.configure(); await f.sdk.purchaseProduct(product);
    assert(!f.events.includes('finish'));
});
test('cancellation does not reach verification', async () => {
    const f = setup(); f.store.purchase = async () => { throw new PurchasesError(ErrorCode.PURCHASE_CANCELLED, 'cancelled'); }; await f.sdk.configure();
    await assert.rejects(f.sdk.purchaseProduct(product), isCode(ErrorCode.PURCHASE_CANCELLED)); assert(!f.events.some(e => e.startsWith('sync')));
});
test('concurrent purchase, logout, reconfigure and customer calls cannot race identity', async () => {
    const f = setup(); let release; f.store.purchase = () => new Promise(resolve => { release = resolve; }); await f.sdk.configure();
    const pending = f.sdk.purchaseProduct(product); await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(f.sdk.purchaseProduct(product), isCode(ErrorCode.OPERATION_IN_PROGRESS));
    await assert.rejects(f.sdk.configure(), isCode(ErrorCode.OPERATION_IN_PROGRESS));
    await assert.rejects(f.sdk.getCustomerInfo(), isCode(ErrorCode.OPERATION_IN_PROGRESS));
    assert.throws(() => f.sdk.logOut(), isCode(ErrorCode.OPERATION_IN_PROGRESS));
    release('receipt'); await pending; f.sdk.logOut(); await assert.rejects(f.sdk.getCustomerInfo(), isCode(ErrorCode.NOT_CONFIGURED));
});
test('failed reconfiguration clears previous identity', async () => {
    const f = setup(); await f.sdk.configure(); f.backend.getSession = async () => { throw Error('unauthorized'); };
    await assert.rejects(f.sdk.configure()); await assert.rejects(f.sdk.getCustomerInfo(), isCode(ErrorCode.NOT_CONFIGURED));
});
test('restore paginates both types and deduplicates receipts', async () => {
    const f = setup(); const calls = [];
    f.store.queryPurchases = async (type, token) => { calls.push([type, token]); return { receipts: ['one'], continuationToken: token ? '' : 'next' }; };
    await f.sdk.configure(); const r = await f.sdk.restorePurchases(); assert.equal(r.restoredCount, 1);
    assert.deepEqual(calls, [[1, ''], [1, 'next'], [2, ''], [2, 'next']]);
});
test('restore continues other purchases after one invalid receipt and reports partial failure', async () => {
    const f = setup(); f.store.queryPurchases = async () => ({ receipts: ['bad', 'good'], continuationToken: '' });
    f.backend.syncReceipt = async receipt => { if (receipt === 'bad') throw Error('invalid'); f.events.push('good'); return f.result; };
    await f.sdk.configure(); await assert.rejects(f.sdk.restorePurchases(), isCode(ErrorCode.RESTORE_INCOMPLETE)); assert(f.events.includes('good'));
});
test('restore catches repeated continuation token and does not report success', async () => {
    const f = setup(); let count = 0; f.store.queryPurchases = async () => { count++; return { receipts: [], continuationToken: 'loop' }; };
    await f.sdk.configure(); await assert.rejects(f.sdk.restorePurchases(), isCode(ErrorCode.RESTORE_INCOMPLETE)); assert.equal(count, 4);
});
test('restore of empty account returns fresh customer info', async () => {
    const f = setup(); await f.sdk.configure(); assert.equal((await f.sdk.restorePurchases()).restoredCount, 0);
});
for (const requests of [[], [{ id: '', type: 1 }], [{ id: 'id', type: 0 }], [{ id: 'id', type: 3 }], [{ id: 'id', type: 1 }, { id: 'id', type: 2 }]]) {
    test('invalid catalog fails: ' + JSON.stringify(requests), async () => {
        const f = setup(); await f.sdk.configure(); await assert.rejects(f.sdk.getProducts(requests), isCode(ErrorCode.INVALID_ARGUMENT));
    });
}
test('catalog rejects partial store result and wrong product type', async () => {
    const f = setup(); await f.sdk.configure(); assert.equal((await f.sdk.getProducts([{ id: product.id, type: 2 }])).length, 1);
    await assert.rejects(f.sdk.getProducts([{ id: product.id, type: 1 }]), isCode(ErrorCode.STORE_ERROR));
});
test('listener errors and mutation cannot affect purchase result or other listeners', async () => {
    const f = setup(); const seen = []; const throwing = () => { throw Error('host callback'); };
    f.sdk.addCustomerInfoUpdateListener(throwing); f.sdk.addCustomerInfoUpdateListener(throwing);
    f.sdk.addCustomerInfoUpdateListener(info => { info.appUserID = 'changed'; });
    f.sdk.addCustomerInfoUpdateListener(info => seen.push(info.appUserID));
    await f.sdk.configure(); const result = await f.sdk.purchaseProduct(product);
    assert.equal(result.customerInfo.appUserID, 'alice'); assert.deepEqual(seen, ['alice', 'alice']);
    f.sdk.removeCustomerInfoUpdateListener(throwing);
});
for (const entitlement of [
    { isActive: true, expirationDateMillis: 2000, expected: true },
    { isActive: true, expirationDateMillis: 1000, expected: false },
    { isActive: false, expirationDateMillis: null, expected: false },
    { isActive: true, expirationDateMillis: null, expected: true }
]) test('entitlement expiry: ' + JSON.stringify(entitlement), () => {
    assert.equal(Purchases.hasActiveEntitlement({ appUserID: 'alice', entitlements: [{ identifier: 'premium', productIdentifier: 'p', ...entitlement }] }, 'premium', 1000), entitlement.expected);
});
test('subscription manager forwards the group', async () => {
    const f = setup(); await f.sdk.configure(); await f.sdk.showManageSubscriptions('premium'); assert(f.events.includes('manage:premium'));
});
for (const bad of [null, { appUserID: 'bob', entitlements: [] }, { appUserID: 'alice', entitlements: [{}] },
    { appUserID: 'alice', entitlements: [{ identifier: 'p', productIdentifier: 'p', isActive: true, expirationDateMillis: 'forever' }] }]) {
    test('invalid customer response is rejected: ' + JSON.stringify(bad), async () => {
        const f = setup(); f.backend.getCustomerInfo = async () => bad; await assert.rejects(f.sdk.configure());
    });
}
for (const receipt of ['', 'x'.repeat(65537)]) test('invalid receipt length fails before bridge: ' + receipt.length, async () => {
    const f = setup(); f.store.purchase = async () => receipt; await f.sdk.configure();
    await assert.rejects(f.sdk.purchaseProduct(product), isCode(ErrorCode.INVALID_RESPONSE)); assert(!f.events.includes('finish'));
});
for (const delivery of [null, { productID: 'p', productType: 2, purchaseToken: 42, purchaseOrderID: 'o', shouldFinish: true }]) test('malformed delivery never finishes: ' + JSON.stringify(delivery), async () => {
    const f = setup(); f.result.delivery = delivery; await f.sdk.configure();
    await assert.rejects(f.sdk.purchaseProduct(product), isCode(ErrorCode.INVALID_RESPONSE)); assert(!f.events.includes('finish'));
});
test('null verification response fails closed', async () => {
    const f = setup(); f.backend.syncReceipt = async () => null; await f.sdk.configure();
    await assert.rejects(f.sdk.purchaseProduct(product), isCode(ErrorCode.INVALID_RESPONSE));
});
test('restore malformed pagination fails and unlocks SDK for a subsequent call', async () => {
    const f = setup(); f.store.queryPurchases = async () => ({ receipts: null, continuationToken: '' }); await f.sdk.configure();
    await assert.rejects(f.sdk.restorePurchases(), isCode(ErrorCode.RESTORE_INCOMPLETE)); await f.sdk.getCustomerInfo();
});
test('unsupported consumable purchase is rejected before opening store', async () => {
    const f = setup(); await f.sdk.configure(); await assert.rejects(f.sdk.purchaseProduct({ ...product, type: 0 }), isCode(ErrorCode.INVALID_ARGUMENT)); assert.equal(f.events.length, 0);
});
