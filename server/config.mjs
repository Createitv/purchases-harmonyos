import { readFile } from 'node:fs/promises';
import { HuaweiAPI, HuaweiJWSVerifier, HuaweiPurchaseVerifier } from './huawei.mjs';
import { RevenueCatClient } from './revenuecat.mjs';
import { DeliveryLedger } from './ledger.mjs';
import { PurchasesBridge } from './bridge.mjs';
import { RevenueCatWebhooks } from './revenuecat-webhooks.mjs';

export async function createBridgeFromEnvironment(env, authenticate) {
    const required = ['HUAWEI_APPLICATION_ID', 'HUAWEI_PACKAGE_NAME', 'HUAWEI_ENVIRONMENT', 'HUAWEI_ISSUER_ID', 'HUAWEI_KEY_ID',
        'HUAWEI_PRIVATE_KEY_FILE', 'HUAWEI_TRUSTED_ROOT_FILE', 'HUAWEI_PRODUCTS_FILE', 'REVENUECAT_EXTERNAL_SECRET_KEY',
        'REVENUECAT_PUBLIC_API_KEY', 'ACCOUNT_BINDING_SECRET_FILE', 'DATABASE_PATH'];
    const missing = required.filter(key => typeof env[key] !== 'string' || !env[key].trim());
    if (missing.length) throw Error('Missing configuration: ' + missing.join(', '));
    if (typeof authenticate !== 'function') throw Error('Application authenticator required');
    const [privateKey, trustedRoot, bindingSecret, productsText] = await Promise.all([
        readFile(env.HUAWEI_PRIVATE_KEY_FILE, 'utf8'), readFile(env.HUAWEI_TRUSTED_ROOT_FILE, 'utf8'),
        readFile(env.ACCOUNT_BINDING_SECRET_FILE), readFile(env.HUAWEI_PRODUCTS_FILE, 'utf8')
    ]);
    const api = new HuaweiAPI({ applicationID: env.HUAWEI_APPLICATION_ID, issuerID: env.HUAWEI_ISSUER_ID,
        keyID: env.HUAWEI_KEY_ID, privateKey });
    const jws = new HuaweiJWSVerifier({ trustedRoots: [trustedRoot] });
    const verifier = new HuaweiPurchaseVerifier({ applicationID: env.HUAWEI_APPLICATION_ID, packageName: env.HUAWEI_PACKAGE_NAME,
        environment: env.HUAWEI_ENVIRONMENT, products: JSON.parse(productsText), api, jws });
    const revenueCat = new RevenueCatClient({ externalSecretKey: env.REVENUECAT_EXTERNAL_SECRET_KEY, publicAPIKey: env.REVENUECAT_PUBLIC_API_KEY });
    // Validate before opening a DB, and do not leave a DB open if a later constructor rejects.
    if (!Buffer.isBuffer(bindingSecret) || bindingSecret.length < 32) throw Error('Binding secret must contain at least 32 random bytes');
    const ledger = new DeliveryLedger(env.DATABASE_PATH);
    try {
        const bridge = new PurchasesBridge({ authenticate, verifier, revenueCat, ledger, bindingSecret });
        if (env.REVENUECAT_WEBHOOK_AUTHORIZATION_FILE) {
            bridge.revenueCatWebhooks = new RevenueCatWebhooks({ ledger, revenueCat, appID: env.REVENUECAT_APP_ID,
                environment: env.HUAWEI_ENVIRONMENT === 'SANDBOX' ? 'SANDBOX' : 'PRODUCTION',
                authorization: (await readFile(env.REVENUECAT_WEBHOOK_AUTHORIZATION_FILE, 'utf8')).trim(),
                ...(env.REVENUECAT_WEBHOOK_SIGNING_SECRET_FILE ? { signingSecret: (await readFile(env.REVENUECAT_WEBHOOK_SIGNING_SECRET_FILE, 'utf8')).trim() } : {}) });
        }
        return bridge;
    } catch (failure) { ledger.close(); throw failure; }
}
