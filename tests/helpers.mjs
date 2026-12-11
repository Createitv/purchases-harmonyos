import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sign, X509Certificate } from 'node:crypto';
import { HuaweiJWSVerifier, HuaweiAPI, HuaweiPurchaseVerifier } from '../server/huawei.mjs';

export function certificates({ rootPathLength, iapPurpose = true } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'harmony-iap-certs-'));
    const run = args => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
    run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'root.key']);
    run(['req', '-new', '-x509', '-key', 'root.key', '-out', 'root.pem', '-days', '3', '-subj', '/CN=SDK Test Root', '-addext', 'basicConstraints=critical,CA:TRUE' + (rootPathLength === undefined ? '' : ',pathlen:' + rootPathLength)]);
    run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'inter.key']);
    run(['req', '-new', '-key', 'inter.key', '-out', 'inter.csr', '-subj', '/CN=SDK Test Intermediate']);
    writeFileSync(join(dir, 'inter-extensions'), 'basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\n');
    run(['x509', '-req', '-in', 'inter.csr', '-CA', 'root.pem', '-CAkey', 'root.key', '-CAcreateserial', '-out', 'inter.pem', '-days', '3', '-extfile', 'inter-extensions']);
    run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'leaf.key']);
    run(['req', '-new', '-key', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=SDK Test IAP']);
    writeFileSync(join(dir, 'extensions'), 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n' + (iapPurpose ? '1.3.6.1.4.1.2011.2.415.1.1=ASN1:UTF8String:Huawei IAP test\n' : ''));
    run(['x509', '-req', '-in', 'leaf.csr', '-CA', 'inter.pem', '-CAkey', 'inter.key', '-CAcreateserial', '-out', 'leaf.pem', '-days', '2', '-extfile', 'extensions']);
    const root = readFileSync(join(dir, 'root.pem'), 'utf8');
    const key = readFileSync(join(dir, 'leaf.key'), 'utf8');
    const intermediate = new X509Certificate(readFileSync(join(dir, 'inter.pem')));
    const rootCert = new X509Certificate(root);
    const leaf = new X509Certificate(readFileSync(join(dir, 'leaf.pem')));
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    return { root, key, leaf, intermediate, jws(claims, overrides = {}) {
        const input = encode({ alg: 'ES256', x5c: [leaf.raw.toString('base64'), intermediate.raw.toString('base64'), rootCert.raw.toString('base64')], ...overrides }) + '.' + encode(claims);
        return input + '.' + sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    }, close: () => rmSync(dir, { recursive: true, force: true }) };
}

export function order(now, overrides = {}) {
    return { applicationId: 'test-app', environment: 'SANDBOX', productId: 'premium.lifetime', productType: '1',
        developerPayload: 'binding', purchaseOrderId: 'order-1', purchaseToken: 'purchase-token-1',
        purchaseTime: now - 1000, signedTime: now, finishStatus: '2', price: 990, currency: 'CNY', countryCode: 'CN', ...overrides };
}
export function group(now, overrides = {}, orderOverrides = {}) {
    return { applicationId: 'test-app', environment: 'SANDBOX', packageName: 'org.example.app', subGroupId: 'premium',
        lastSubscriptionStatus: { status: '1', subGroupGenerationId: 'generation-1', expiresTime: now + 10000,
            lastPurchaseOrder: order(now, { productType: '2', productId: 'premium.monthly', subGroupGenerationId: 'generation-1', subGroupId: 'premium', ...orderOverrides }),
            ...overrides } };
}
export function verifierFixture(certs) {
    const time = Date.now(); let current = order(time); let calls = 0;
    const jws = new HuaweiJWSVerifier({ trustedRoots: [certs.root], now: () => time });
    const api = new HuaweiAPI({ applicationID: 'test-app', issuerID: 'issuer', keyID: 'key', privateKey: certs.key, now: () => time,
        fetchImpl: async () => { calls++; return Response.json({ responseCode: '0',
            jwsPurchaseOrder: certs.jws(current), jwsSubGroupStatus: certs.jws(current) }); } });
    const verifier = new HuaweiPurchaseVerifier({ applicationID: 'test-app', packageName: 'org.example.app', environment: 'SANDBOX',
        products: [{ id: 'premium.lifetime', type: 1 }, { id: 'premium.monthly', type: 2 }], jws, api, now: () => time });
    return { time, jws, api, verifier, setCurrent: value => { current = value; }, calls: () => calls };
}
export const customerInfo = (id = 'alice') => ({ appUserID: id, entitlements: [] });
