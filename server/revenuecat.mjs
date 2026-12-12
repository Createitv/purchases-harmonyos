import { boundedJSON } from './huawei.mjs';

const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
const iso = value => {
    if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid transaction timestamp');
    return new Date(value).toISOString();
};

/** Only accepts a normalized, signature-verified CURRENT Huawei status. No client fields. */
export function externalPurchase(row, customerID) {
    if (!identifier(customerID) || !identifier(row.applicationID) || !identifier(row.productID) || !identifier(row.orderID) ||
        !['SANDBOX', 'NORMAL'].includes(row.environment) || !['active', 'expired', 'billing_retry', 'revoked'].includes(row.state)) throw Error('Invalid verified purchase');
    const prefix = `huawei:${row.environment}:${row.applicationID}:`;
    const common = { customer_id: customerID, source_product_identifier: row.productID,
        environment: row.environment === 'SANDBOX' ? 'sandbox' : 'production', updated_at: iso(row.updatedAt) };
    if (row.productType === 1) {
        if (!['active', 'revoked'].includes(row.state)) throw Error('Invalid one-time status');
        return { purchase: { ...common, object: 'external_purchase', source_purchase_identifier: prefix + row.orderID,
            // The live External Purchases API matches one-time updates using the original purchase timestamp.
            // A later observation timestamp is accepted but does not revoke the original entitlement.
            updated_at: iso(row.purchasedAt),
            status: row.state === 'revoked' ? 'refunded' : 'owned' } };
    }
    if (row.productType !== 2 || !identifier(row.subscriptionID) || row.expiresAt < row.purchasedAt) throw Error('Invalid subscription identity');
    // Huawei sandbox dates use a virtual calendar. Once access ends, forwarding a
    // future period end can regrant access when an existing payment is replayed.
    const periodEnd = row.state === 'active' ? row.expiresAt : Math.min(row.expiresAt, row.updatedAt);
    if (periodEnd < row.purchasedAt) throw Error('Invalid subscription period');
    return { purchase: { ...common, object: 'external_subscription', source_subscription_identifier: prefix + row.subscriptionID,
        current_period_starts_at: iso(row.purchasedAt), current_period_ends_at: iso(periodEnd),
        gives_access: row.state === 'active', status: row.state === 'active' ? 'active' : row.state === 'billing_retry' ? 'in_billing_retry' : 'expired',
        auto_renewal_status: row.autoRenewal ?? 'unknown' } };
}

export function externalPayments(row) {
    const prefix = `huawei:${row.environment}:${row.applicationID}:`;
    if (!Array.isArray(row.payments)) throw Error('Verified payment history required');
    const result = [];
    for (const payment of row.payments) {
        if (!identifier(payment.orderID) || !Number.isFinite(payment.amount) || payment.amount < 0 ||
            !/^[A-Z]{3}$/.test(payment.currency) || !/^[A-Z]{2}$/.test(payment.country)) throw Error('Invalid verified payment');
        const base = { object: row.productType === 2 ? 'external_subscription_payment' : 'external_purchase_payment',
            ...(row.productType === 2 ? { source_subscription_identifier: prefix + row.subscriptionID } : { source_purchase_identifier: prefix + row.orderID }),
            country: payment.country };
        result.push({ payment: { ...base, payment_identifier: prefix + payment.orderID + ':charge',
            processed_at: iso(payment.purchasedAt), amount_in_local_currency: { gross: payment.amount, currency: payment.currency } } });
        if (payment.revokedAt !== null) result.push({ payment: { ...base, payment_identifier: prefix + payment.orderID + ':refund',
            processed_at: iso(payment.revokedAt), amount_in_local_currency: { gross: -payment.amount, currency: payment.currency } } });
    }
    return result;
}

export class RevenueCatClient {
    constructor({ externalSecretKey, publicAPIKey, fetchImpl = fetch, now = Date.now }) {
        if (![externalSecretKey, publicAPIKey].every(v => typeof v === 'string' && v.length > 0 && !/\s/.test(v))) throw Error('RevenueCat provider keys required');
        this.secret = externalSecretKey; this.publicKey = publicAPIKey; this.fetch = fetchImpl; this.now = now;
    }
    async post(body) {
        const response = await this.fetch('https://api.revenuecat.com/v1/receipts/external', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
            headers: { Authorization: 'Bearer ' + this.secret, 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        await boundedJSON(response);
    }
    async report(row, customerID) {
        await this.post(externalPurchase(row, customerID));
        for (const body of externalPayments(row)) await this.post(body);
    }
    async customer(customerID) {
        if (!identifier(customerID)) throw Error('Invalid customer ID');
        const response = await this.fetch('https://api.revenuecat.com/v1/subscribers/' + encodeURIComponent(customerID), {
            method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
            headers: { Authorization: 'Bearer ' + this.publicKey, Accept: 'application/json' }
        });
        const result = await boundedJSON(response);
        if (!result?.subscriber || typeof result.subscriber.entitlements !== 'object' || result.subscriber.entitlements === null) throw Error('Invalid RevenueCat customer response');
        const entitlements = Object.entries(result.subscriber.entitlements).map(([identifier, e]) => {
            if (!e || typeof e.product_identifier !== 'string' || (e.expires_date !== null &&
                (typeof e.expires_date !== 'string' || !Number.isFinite(Date.parse(e.expires_date))))) throw Error('Invalid RevenueCat entitlement');
            const expires = e.expires_date === null ? null : Date.parse(e.expires_date);
            return { identifier, productIdentifier: e.product_identifier,
                isActive: expires === null || expires > this.now(), expirationDateMillis: expires };
        });
        return { appUserID: customerID, entitlements };
    }
}
