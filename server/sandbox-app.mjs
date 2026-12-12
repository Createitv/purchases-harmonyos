import { readFile } from 'node:fs/promises';
import { SandboxAuth } from './sandbox-auth.mjs';
import { createBridgeFromEnvironment } from './config.mjs';

const reply = (value, status = 200) => new Response(JSON.stringify(value), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});

export async function createSandboxApplication(env) {
    if (env.HUAWEI_ENVIRONMENT !== 'SANDBOX') throw Error('The test application requires a dedicated SANDBOX deployment');
    if (!env.SANDBOX_ADMIN_TOKEN_FILE || !env.DATABASE_PATH) throw Error('Sandbox admin token and database paths are required');
    const adminToken = (await readFile(env.SANDBOX_ADMIN_TOKEN_FILE, 'utf8')).trim();
    const auth = new SandboxAuth({ environment: env.HUAWEI_ENVIRONMENT,
        database: env.SANDBOX_AUTH_DATABASE_PATH ?? env.DATABASE_PATH + '.sessions', adminToken });
    let bridge;
    try { bridge = await createBridgeFromEnvironment(env, request => auth.authenticate(request)); }
    catch (failure) { auth.close(); throw failure; }
    const products = JSON.parse(await readFile(env.HUAWEI_PRODUCTS_FILE, 'utf8'));
    const application = {
        auth, bridge,
        async handle(request, client = 'unknown') {
            const path = new URL(request.url).pathname;
            if (path === '/health/live' || path === '/health/ready') {
                if (request.method !== 'GET') return reply({ error: 'method_not_allowed' }, 405);
                try {
                    bridge.ledger.db.prepare('SELECT 1').get(); auth.db.prepare('SELECT 1').get();
                    return reply({ service: 'purchases-harmonyos-sandbox', status: 'ready', environment: 'SANDBOX' });
                } catch { return reply({ status: 'unavailable' }, 503); }
            }
            if (path === '/v1/test-admin/notifications') {
                if (!auth.isAdmin(request)) return reply({ error: 'unauthorized' }, 401);
                if (request.method !== 'GET') return reply({ error: 'method_not_allowed' }, 405);
                return reply({ revenueCat: bridge.revenueCatWebhooks?.status() ?? null,
                    huawei: bridge.ledger.db.prepare('SELECT COUNT(*) AS received,SUM(CASE WHEN processed=0 THEN 1 ELSE 0 END) AS pending FROM notifications').get() });
            }
            if (path.startsWith('/v1/test-auth/') || path.startsWith('/v1/test-admin/')) return auth.handle(request, client);
            if (path === '/v1/huawei/notifications') return bridge.acceptNotification(request);
            if (['/v1/test-config', '/v1/test-status', '/v1/test-reconcile'].includes(path)) {
                const method = path === '/v1/test-reconcile' ? 'POST' : 'GET';
                if (request.method !== method) return reply({ error: 'method_not_allowed' }, 405);
                let customer;
                try { customer = await auth.authenticate(request); } catch { return reply({ error: 'unauthorized' }, 401); }
                if (path === '/v1/test-config') return reply({ environment: 'SANDBOX', iapCredentialsVerified: env.HUAWEI_CREDENTIALS_VERIFIED === 'true', applicationID: env.HUAWEI_APPLICATION_ID,
                    packageName: env.HUAWEI_PACKAGE_NAME, products, subscriptionGroup: env.HUAWEI_SUBSCRIPTION_GROUP ?? '',
                    entitlement: env.REVENUECAT_ENTITLEMENT ?? 'premium' });
                if (path === '/v1/test-reconcile') {
                    let synced = 0; let failed = 0;
                    for (const item of bridge.ledger.deliveriesForCustomer(customer)) {
                        try { await bridge.deliver(item.receipt, customer); synced++; } catch { failed++; }
                    }
                    return reply({ synced, failed }, failed ? 503 : 200);
                }
                const rows = bridge.ledger.deliveriesForCustomer(customer);
                const latest = rows.slice().sort((a, b) => b.version - a.version)[0];
                const row = latest ? JSON.parse(latest.row) : null;
                const refundable = rows.map(item => JSON.parse(item.row)).filter(item => item.state !== 'revoked')
                    .sort((a, b) => b.purchasedAt - a.purchasedAt)[0];
                return reply({ appUserID: customer, environment: 'SANDBOX', deliveryCount: rows.length,
                    pendingSyncCount: rows.filter(item => !item.synced).length,
                    latestRefundableDelivery: refundable ? { productID: refundable.productID, purchaseOrderID: refundable.orderID } : null,
                    revenueCatNotifications: bridge.revenueCatWebhooks?.status(customer) ?? null,
                    lastObservedDelivery: row ? { productID: row.productID, purchaseOrderID: row.orderID, state: row.state,
                        updatedAt: row.updatedAt, acknowledgementRequired: row.shouldFinish } : null });
            }
            return bridge.handle(request);
        },
        async process() { auth.prune(); return { notifications: await bridge.processNotifications(), reconciliation: await bridge.reconcile(),
            revenueCatNotifications: await bridge.revenueCatWebhooks?.process() }; },
        close() { bridge.ledger.close(); auth.close(); }
    };
    return application;
}
