import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, verify, generateKeyPairSync } from 'node:crypto';
import { HuaweiJWSVerifier, HuaweiAPI, boundedJSON } from '../server/huawei.mjs';
import { certificates, order, group, verifierFixture } from './helpers.mjs';
let certs;
before(() => { certs = certificates(); }); after(() => certs.close());

test('cryptographic chain and ES256 signature verify against pinned root', () => {
    const f = verifierFixture(certs); assert.deepEqual(f.jws.verify(certs.jws(order(f.time))), order(f.time));
});
for (const patch of [{ alg: 'none' }, { alg: 'HS256' }, { crit: [] }, { b64: false }, { x5c: [] }, { x5c: ['not-a-cert'] }]) {
    test('reject unsupported protected header ' + JSON.stringify(patch), () => {
        const f = verifierFixture(certs); assert.throws(() => f.jws.verify(certs.jws(order(f.time), patch)));
    });
}
test('reject tampered signed payload', () => {
    const f = verifierFixture(certs); const parts = certs.jws(order(f.time)).split('.');
    parts[1] = Buffer.from(JSON.stringify(order(f.time, { productId: 'foreign' }))).toString('base64url');
    assert.throws(() => f.jws.verify(parts.join('.')), /signature/);
});
test('reject truncated signature and malformed compact JWS', () => {
    const f = verifierFixture(certs); const signed = certs.jws(order(f.time));
    for (const value of ['', 'x.y', 'x.y.z.q', signed + '=', signed.slice(0, -4), 'a'.repeat(65537)]) assert.throws(() => f.jws.verify(value));
});
test('reject untrusted root, CA used as leaf, and future signing time', () => {
    const f = verifierFixture(certs); const other = certificates();
    try {
        assert.throws(() => new HuaweiJWSVerifier({ trustedRoots: [other.root] }).verify(certs.jws(order(f.time))), /Untrusted/);
        assert.throws(() => f.jws.verify(certs.jws(order(f.time), { x5c: [Buffer.from(certs.root.replace(/-----[^-]+-----|\s/g, ''), 'base64').toString('base64')] })));
        assert.throws(() => f.jws.verify(certs.jws(order(f.time + 60000))), /signing time/);
    } finally { other.close(); }
});
test('current certificates must be valid now; historical receipt cannot replace current server verification', () => {
    const now = Date.now(); const future = now + 5 * 86400000;
    const checker = new HuaweiJWSVerifier({ trustedRoots: [certs.root], now: () => future });
    assert.throws(() => checker.verify(certs.jws(order(now))), /expired/);
    assert.equal(checker.verify(certs.jws(order(now)), { historical: true }).productType, '1');
});
test('Huawei API JWT authenticates exact body with ES256, correct audience and bounded expiry', async () => {
    const now = Date.now(); let inspected = false;
    const api = new HuaweiAPI({ applicationID: 'app', issuerID: 'issuer', keyID: 'kid', privateKey: certs.key, now: () => now,
        fetchImpl: async (url, init) => {
            assert.equal(url, 'https://iap.cloud.huawei.com/order/harmony/v1/application/order/status/query');
            assert.equal(init.redirect, 'error');
            const jwt = init.headers.Authorization.slice(7).split('.');
            const header = JSON.parse(Buffer.from(jwt[0], 'base64url')); const claims = JSON.parse(Buffer.from(jwt[1], 'base64url'));
            assert.equal(header.kid, 'kid'); assert.equal(claims.aud, 'iap-v1'); assert.equal(claims.aid, 'app');
            assert.equal(claims.exp - claims.iat, 300); assert.equal(claims.digest, createHash('sha256').update(init.body).digest('hex'));
            assert(verify('sha256', Buffer.from(jwt[0] + '.' + jwt[1]), { key: certs.leaf.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(jwt[2], 'base64url')));
            inspected = true; return Response.json({ responseCode: '0' });
        } });
    await api.query(1, 'order', 'token'); assert(inspected);
});
test('reject wrong signing key and unsupported query type', async () => {
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    assert.throws(() => new HuaweiAPI({ applicationID: 'app', issuerID: 'iss', keyID: 'kid', privateKey: key }));
    const f = verifierFixture(certs); await assert.rejects(f.api.query(0, 'order', 'token'));
});
test('provider error and oversized JSON fail closed', async () => {
    await assert.rejects(boundedJSON(new Response('error', { status: 401 })));
    await assert.rejects(boundedJSON(new Response('x'.repeat(1000)), 10), /Oversized/);
    await assert.rejects(boundedJSON(new Response('not-json')));
});
test('fresh authoritative query required before nonconsumable delivery', async () => {
    const f = verifierFixture(certs); const result = await f.verifier.verifyReceipt(certs.jws(order(f.time)), 'binding');
    assert.equal(f.calls(), 1); assert.equal(result.state, 'active'); assert.equal(result.shouldFinish, true);
    assert.deepEqual(result.payments[0], { orderID: 'order-1', purchasedAt: f.time - 1000, amount: 9.9, currency: 'CNY', country: 'CN', revokedAt: null });
});
test('finishStatus=1 is already delivered, =2 and omitted are acknowledged after delivery', async () => {
    const f = verifierFixture(certs); const receipt = certs.jws(order(f.time));
    for (const [status, expected] of [['1', false], ['2', true], [undefined, true]]) {
        f.setCurrent(order(f.time, { finishStatus: status }));
        assert.equal((await f.verifier.verifyReceipt(receipt, 'binding')).shouldFinish, expected);
    }
});
for (const overrides of [
    { applicationId: 'foreign' }, { environment: 'NORMAL' }, { packageName: 'foreign' },
    { developerPayload: 'bob' }, { productId: 'unknown' }, { productType: '0' },
    { purchaseTime: -1 }, { finishStatus: 'bad' }, { price: -1 }, { currency: 'bad' },
    { revocationTime: Number.MAX_SAFE_INTEGER }
]) test('reject wrong signed scope or malformed order ' + JSON.stringify(overrides), async () => {
    const f = verifierFixture(certs);
    await assert.rejects(f.verifier.verifyReceipt(certs.jws(order(f.time, overrides)), 'binding')); assert.equal(f.calls(), 0);
});
test('valid historical receipt cannot hide current refund', async () => {
    const f = verifierFixture(certs); const initial = order(f.time); f.setCurrent({ ...initial, revocationTime: f.time });
    const result = await f.verifier.verifyReceipt(certs.jws(initial), 'binding'); assert.equal(result.state, 'revoked'); assert.equal(result.shouldFinish, false);
});
test('current server order mismatch and invalid current signature fail', async () => {
    const f = verifierFixture(certs); f.setCurrent(order(f.time, { purchaseOrderId: 'foreign' }));
    await assert.rejects(f.verifier.verifyReceipt(certs.jws(order(f.time)), 'binding'));
    f.api.query = async () => ({ jwsPurchaseOrder: 'bad' });
    await assert.rejects(f.verifier.verifyReceipt(certs.jws(order(f.time)), 'binding'));
});
for (const [status, expiryOffset, state] of [['1', 10000, 'active'], ['1', -1, 'expired'], ['2', 10000, 'expired'], ['3', 10000, 'billing_retry'], ['5', 10000, 'revoked']]) {
    test('authoritative subscription lifecycle ' + status + ' ' + expiryOffset, async () => {
        const f = verifierFixture(certs); const g = group(f.time, { status, expiresTime: f.time + expiryOffset }); f.setCurrent(g);
        const result = await f.verifier.verifyReceipt(certs.jws(g), 'binding'); assert.equal(result.state, state); assert.equal(result.subscriptionID, 'generation-1');
    });
}
test('subscription cancellation keeps access until expiry and carries renewal setting', async () => {
    const f = verifierFixture(certs); const g = group(f.time, { renewalInfo: { environment: 'SANDBOX', subGroupGenerationId: 'generation-1', autoRenewStatusCode: '0' } }); f.setCurrent(g);
    const result = await f.verifier.verifyReceipt(certs.jws(g), 'binding'); assert.equal(result.state, 'active'); assert.equal(result.autoRenewal, 'will_not_renew');
});
test('reject subscription generation substitution and mixed signed wrapper', async () => {
    const f = verifierFixture(certs); const g = group(f.time); f.setCurrent(group(f.time, { subGroupGenerationId: 'foreign' }));
    await assert.rejects(f.verifier.verifyReceipt(certs.jws(g), 'binding'));
    const wrapper = JSON.stringify({ type: 2, jwsSubscriptionStatus: certs.jws(g), jwsPurchaseOrder: certs.jws(order(f.time)) });
    await assert.rejects(f.verifier.verifyReceipt(wrapper, 'binding'));
});
test('valid purchase wrapper is supported', async () => {
    const f = verifierFixture(certs); const signed = certs.jws(order(f.time));
    assert.equal((await f.verifier.verifyReceipt(JSON.stringify({ type: 1, jwsPurchaseOrder: signed }), 'binding')).productType, 1);
});
test('reject valid ES256 leaf without the Huawei IAP certificate purpose', () => {
    const fixture = certificates({ iapPurpose: false });
    try { assert.throws(() => new HuaweiJWSVerifier({ trustedRoots: [fixture.root] }).verify(fixture.jws(order(Date.now()))), /IAP leaf/); }
    finally { fixture.close(); }
});
test('reject signature-valid chain that exceeds trusted root path length', () => {
    const fixture = certificates({ rootPathLength: 0 });
    try { assert.throws(() => new HuaweiJWSVerifier({ trustedRoots: [fixture.root] }).verify(fixture.jws(order(Date.now()))), /path length/); }
    finally { fixture.close(); }
});
