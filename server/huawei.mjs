import 'reflect-metadata';
import { createPrivateKey, createHash, sign, verify, X509Certificate } from 'node:crypto';
import { X509Certificate as ParsedCertificate } from '@peculiar/x509';

const ORDER_PATH = '/order/harmony/v1/application/order/status/query';
const SUBSCRIPTION_PATH = '/subscription/harmony/v1/application/subscription/status/query';
const text = v => typeof v === 'string' && v.length > 0 && v.length <= 512;
const timestamp = v => Number.isSafeInteger(v) && v >= 0;
const fail = message => { throw new Error(message); };

export async function boundedJSON(response, limit = 131072) {
    if (!response.ok) { await response.body?.cancel(); fail(`Provider HTTP ${response.status}`); }
    const reader = response.body?.getReader();
    if (!reader) fail('Empty provider response');
    const chunks = []; let length = 0;
    try {
        while (true) {
            const { value, done } = await reader.read(); if (done) break;
            length += value.length;
            if (length > limit) { await reader.cancel(); fail('Oversized provider response'); }
            chunks.push(value);
        }
    } finally { reader.releaseLock(); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** Pin roots out of band from Huawei documentation. Never trust an x5c root on its own. */
export class HuaweiJWSVerifier {
    constructor({ trustedRoots, now = Date.now }) {
        if (!Array.isArray(trustedRoots) || !trustedRoots.length) fail('Huawei trust roots required');
        this.roots = trustedRoots.map(pem => new X509Certificate(pem)); this.now = now;
        if (this.roots.some(c => !c.ca)) fail('Trust roots must be CA certificates');
    }
    verify(compact, { historical = false } = {}) {
        if (typeof compact !== 'string' || compact.length > 65536) fail('Invalid signed purchase');
        const parts = compact.split('.');
        if (parts.length !== 3 || parts.some(p => !p || !/^[A-Za-z0-9_-]+$/.test(p))) fail('Invalid compact JWS');
        const decode = s => {
            const b = Buffer.from(s, 'base64url');
            if (b.toString('base64url') !== s) fail('Noncanonical JWS');
            return b;
        };
        const header = JSON.parse(decode(parts[0]).toString('utf8'));
        if (!header || header.alg !== 'ES256' || (header.typ !== undefined && header.typ !== 'JWT') || header.crit !== undefined || header.b64 !== undefined ||
            !Array.isArray(header.x5c) || header.x5c.length < 1 || header.x5c.length > 5) fail('Unsupported JWS header');
        const chain = header.x5c.map(s => {
            if (typeof s !== 'string' || s.length > 8192 || Buffer.from(s, 'base64').toString('base64') !== s) fail('Invalid x5c');
            return new X509Certificate(Buffer.from(s, 'base64'));
        });
        const leaf = chain[0];
        const parsedLeaf = new ParsedCertificate(leaf.raw);
        const purpose = parsedLeaf.getExtension('1.3.6.1.4.1.2011.2.415.1.1');
        if (leaf.ca || !purpose || purpose.critical) fail('Not a Huawei IAP leaf');
        for (let i = 0; i < chain.length - 1; i++) {
            if (!chain[i + 1].ca || !chain[i].checkIssued(chain[i + 1]) || !chain[i].verify(chain[i + 1].publicKey)) fail('Invalid certificate chain');
        }
        const tail = chain.at(-1);
        const root = this.roots.find(r => r.fingerprint256 === tail.fingerprint256 || (tail.checkIssued(r) && tail.verify(r.publicKey)));
        if (!root) fail('Untrusted signing certificate');
        const path = tail.fingerprint256 === root.fingerprint256 ? chain : [...chain, root];
        for (let i = 1; i < path.length; i++) {
            const constraints = new ParsedCertificate(path[i].raw).getExtension('2.5.29.19');
            if (constraints?.pathLength !== undefined && i - 1 > constraints.pathLength) fail('Certificate path length exceeded');
        }
        if (leaf.publicKey.asymmetricKeyType !== 'ec' || leaf.publicKey.asymmetricKeyDetails.namedCurve !== 'prime256v1') fail('Not a P-256 signer');
        const signature = decode(parts[2]);
        if (signature.length !== 64 || !verify('sha256', Buffer.from(parts[0] + '.' + parts[1]),
            { key: leaf.publicKey, dsaEncoding: 'ieee-p1363' }, signature)) fail('Invalid purchase signature');
        const claims = JSON.parse(decode(parts[1]).toString('utf8'));
        if (!claims || typeof claims !== 'object' || Array.isArray(claims)) fail('Invalid purchase claims');
        const now = this.now();
        const signedTime = (claims.lastSubscriptionStatus?.lastPurchaseOrder ?? claims).signedTime;
        if (!timestamp(signedTime) || signedTime > now + 30000) fail('Invalid signing time');
        // Historical receipts are only locators. A fresh signed server query is mandatory below.
        const certs = [...chain, root];
        const currentlyValid = certs.every(c => Date.parse(c.validFrom) <= now && now < Date.parse(c.validTo));
        const at = historical && !currentlyValid ? signedTime : now;
        if (!certs.every(c => Date.parse(c.validFrom) <= at && at < Date.parse(c.validTo))) fail('Certificate expired or not yet valid');
        return claims;
    }
}

export class HuaweiAPI {
    constructor({ applicationID, issuerID, keyID, privateKey, fetchImpl = fetch, now = Date.now }) {
        if (![applicationID, issuerID, keyID].every(text)) fail('Huawei API credentials required');
        this.applicationID = applicationID; this.issuerID = issuerID; this.keyID = keyID;
        this.privateKey = createPrivateKey(privateKey); this.fetch = fetchImpl; this.now = now;
        if (this.privateKey.asymmetricKeyType !== 'ec' || this.privateKey.asymmetricKeyDetails.namedCurve !== 'prime256v1') fail('P-256 private key required');
    }
    token(body) {
        const encode = v => Buffer.from(JSON.stringify(v)).toString('base64url');
        const iat = Math.floor(this.now() / 1000);
        const input = encode({ alg: 'ES256', typ: 'JWT', kid: this.keyID }) + '.' + encode({
            iss: this.issuerID, aud: 'iap-v1', iat, exp: iat + 300, aid: this.applicationID,
            digest: createHash('sha256').update(body).digest('hex')
        });
        return input + '.' + sign('sha256', Buffer.from(input), { key: this.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    }
    async query(type, purchaseOrderId, purchaseToken) {
        if (![1, 2].includes(type) || !text(purchaseOrderId) || !text(purchaseToken)) fail('Invalid order query');
        const body = JSON.stringify({ purchaseOrderId, purchaseToken });
        const response = await this.fetch('https://iap.cloud.huawei.com' + (type === 2 ? SUBSCRIPTION_PATH : ORDER_PATH), {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
            headers: { 'Content-Type': 'application/json;charset=UTF-8', Authorization: 'Bearer ' + this.token(body) }, body
        });
        const value = await boundedJSON(response);
        if (value?.responseCode !== '0') fail('Huawei rejected order query');
        return value;
    }
}

/** Client JWS + authenticated Huawei current-status query + current response JWS verification. */
export class HuaweiPurchaseVerifier {
    constructor({ applicationID, packageName, environment, products, jws, api, now = Date.now }) {
        if (!text(applicationID) || !text(packageName) || !['SANDBOX', 'NORMAL'].includes(environment) ||
            !Array.isArray(products) || !products.length || products.some(p => !text(p.id) || ![1, 2].includes(p.type))) fail('Invalid Huawei configuration');
        this.applicationID = applicationID; this.packageName = packageName; this.environment = environment;
        this.products = new Map(products.map(p => [p.id, p.type])); this.jws = jws; this.api = api; this.now = now;
    }
    scope(value) {
        if (!value || value.applicationId !== this.applicationID || value.environment !== this.environment ||
            (value.packageName !== undefined && value.packageName !== this.packageName)) fail('Wrong purchase app or environment');
    }
    order(value, accountBinding) {
        this.scope(value);
        if (!text(accountBinding) || value.developerPayload !== accountBinding ||
            !['1', '2'].includes(value.productType) || this.products.get(value.productId) !== Number(value.productType) ||
            !text(value.purchaseOrderId) || !text(value.purchaseToken) ||
            !timestamp(value.purchaseTime) || value.purchaseTime > this.now() + 30000 ||
            !timestamp(value.signedTime) || value.signedTime < value.purchaseTime || value.signedTime > this.now() + 30000 ||
            (value.finishStatus !== undefined && !['1', '2'].includes(value.finishStatus)) ||
            (value.needFinish !== undefined && typeof value.needFinish !== 'boolean') ||
            !Number.isSafeInteger(value.price) || value.price < 0 || !/^[A-Z]{3}$/.test(value.currency ?? '') ||
            !/^[A-Z]{2}$/.test(value.countryCode ?? '') ||
            (value.revocationTime !== undefined && (!timestamp(value.revocationTime) || value.revocationTime > this.now() + 30000))) fail('Invalid purchase order or account binding');
        return value;
    }
    async verifyReceipt(receipt, accountBinding) {
        if (typeof receipt !== 'string' || !receipt || receipt.length > 65536) fail('Invalid receipt');
        let claims; let wrapper;
        if (receipt.startsWith('{')) {
            wrapper = JSON.parse(receipt);
            if (![1, 2].includes(wrapper.type)) fail('Unsupported purchase wrapper');
            const primary = wrapper.type === 2 ? wrapper.jwsSubscriptionStatus ?? wrapper.jwsPurchaseOrder : wrapper.jwsPurchaseOrder;
            claims = this.jws.verify(primary, { historical: true });
            if (wrapper.jwsPurchaseOrder && wrapper.jwsSubscriptionStatus) {
                const companion = this.jws.verify(wrapper.jwsPurchaseOrder, { historical: true });
                const contained = claims.lastSubscriptionStatus?.lastPurchaseOrder;
                if (!contained || ['applicationId', 'environment', 'purchaseOrderId', 'purchaseToken', 'productId', 'productType', 'developerPayload']
                    .some(key => contained[key] !== companion[key])) fail('Conflicting purchase wrapper');
            }
        } else { claims = this.jws.verify(receipt, { historical: true }); }
        this.scope(claims);
        const initial = this.order(claims.lastSubscriptionStatus?.lastPurchaseOrder ?? claims, accountBinding);
        const type = Number(initial.productType);
        if (wrapper && wrapper.type !== type) fail('Wrong wrapper product type');
        const response = await this.api.query(type, initial.purchaseOrderId, initial.purchaseToken);
        const current = this.jws.verify(type === 2 ? response.jwsSubGroupStatus : response.jwsPurchaseOrder);
        this.scope(current);
        let latest; let state; let expiresAt = null; let subscriptionID = null; let autoRenewal = 'unknown'; let paymentOrders;
        if (type === 2) {
            const group = current.lastSubscriptionStatus;
            if (current.packageName !== this.packageName || !text(current.subGroupId) || !group ||
                !['1', '2', '3', '5'].includes(group.status) || !timestamp(group.expiresTime) ||
                !text(group.subGroupGenerationId) ||
                (claims.lastSubscriptionStatus && (claims.subGroupId !== current.subGroupId ||
                    claims.lastSubscriptionStatus.subGroupGenerationId !== group.subGroupGenerationId))) fail('Invalid subscription status');
            latest = this.order(group.lastPurchaseOrder, accountBinding);
            if (latest.productType !== '2') fail('Wrong current subscription type');
            expiresAt = group.expiresTime; subscriptionID = group.subGroupGenerationId;
            if (initial.subGroupGenerationId !== subscriptionID || initial.subGroupId !== current.subGroupId) fail('Initial subscription identity mismatch');
            if (latest.subGroupGenerationId !== subscriptionID || latest.subGroupId !== current.subGroupId) fail('Subscription order identity mismatch');
            paymentOrders = [...(group.recentPurchaseOrderList ?? []), latest].map(p => this.order(p, accountBinding));
            if (paymentOrders.some(p => p.subGroupGenerationId !== subscriptionID || p.productType !== '2')) fail('Mixed subscription payment history');
            const renewal = group.renewalInfo;
            if (renewal) {
                if (renewal.environment !== this.environment || renewal.subGroupGenerationId !== subscriptionID || !['0', '1'].includes(renewal.autoRenewStatusCode)) fail('Invalid renewal metadata');
                autoRenewal = renewal.autoRenewStatusCode === '1' ? 'will_renew' : 'will_not_renew';
            }
            if (expiresAt < latest.purchaseTime) fail('Invalid subscription period');
            state = group.status === '5' ? 'revoked' : group.status === '1' && expiresAt > this.now() ? 'active' : group.status === '3' ? 'billing_retry' : 'expired';
        } else {
            latest = this.order(current, accountBinding);
            if (['purchaseOrderId', 'purchaseToken', 'productId', 'productType'].some(k => latest[k] !== initial[k])) fail('Order query mismatch');
            state = 'active'; paymentOrders = [latest];
        }
        if (latest.revocationTime !== undefined && latest.revocationTime <= this.now()) state = 'revoked';
        return { applicationID: this.applicationID, environment: this.environment, accountBinding,
            productID: latest.productId, productType: type, orderID: latest.purchaseOrderId, purchaseToken: latest.purchaseToken,
            subscriptionID, state, purchasedAt: latest.purchaseTime, expiresAt,
            updatedAt: Math.max(latest.signedTime, latest.revocationTime ?? 0), autoRenewal,
            payments: Array.from(new Map(paymentOrders.map(p => [p.purchaseOrderId, {
                orderID: p.purchaseOrderId, purchasedAt: p.purchaseTime, amount: p.price / 100,
                currency: p.currency, country: p.countryCode, revokedAt: p.revocationTime ?? null
            }])).values()),
            shouldFinish: state === 'active' && latest.finishStatus !== '1' };
    }
}
