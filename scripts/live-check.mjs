import { readFile } from 'node:fs/promises';

const required = ['BRIDGE_ORIGIN', 'BRIDGE_ACCESS_TOKEN'];
const missing = required.filter(key => !process.env[key]);
if (missing.length) {
    console.log(JSON.stringify({ status: 'BLOCKED', missing, explanation: 'An authenticated sandbox bridge and a signed Huawei sandbox receipt are required for live verification.' }, null, 2));
    process.exit(2);
}
const origin = new URL(process.env.BRIDGE_ORIGIN);
if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw Error('Bare HTTPS bridge origin required');
const headers = { Authorization: 'Bearer ' + process.env.BRIDGE_ACCESS_TOKEN, 'Content-Type': 'application/json' };
async function call(path, body) {
    const response = await fetch(origin.origin + path, { method: body ? 'POST' : 'GET', headers,
        redirect: 'error', signal: AbortSignal.timeout(45000), ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!response.ok) throw Error('Bridge HTTP ' + response.status);
    return response.json();
}
const session = await call('/v1/session');
if (session.environment !== 'SANDBOX' || !session.applicationID || !session.appUserID || !session.accountBinding) throw Error('A SANDBOX bridge session is required');
const info = await call('/v1/customer');
if (info.appUserID !== session.appUserID || !Array.isArray(info.entitlements)) throw Error('Customer identity mismatch');
const checks = { session: 'PASS', customerReadback: 'PASS', livePurchase: 'NOT_RUN' };
if (process.argv.includes('--sync-sandbox-receipt')) {
    if (!process.env.HUAWEI_SANDBOX_RECEIPT_FILE) throw Error('HUAWEI_SANDBOX_RECEIPT_FILE required');
    const receipt = (await readFile(process.env.HUAWEI_SANDBOX_RECEIPT_FILE, 'utf8')).trim();
    const delivered = await call('/v1/receipts', { receipt });
    if (delivered.customerInfo?.appUserID !== session.appUserID || !delivered.delivery?.purchaseOrderID) throw Error('Invalid live delivery');
    const reread = await call('/v1/customer');
    if (JSON.stringify(reread) !== JSON.stringify(delivered.customerInfo)) throw Error('Independent entitlement readback differs');
    checks.livePurchase = 'VERIFIED_RECEIPT_SYNC_PASS_DEVICE_ACK_STILL_REQUIRED';
}
console.log(JSON.stringify({ status: 'PASS', environment: 'SANDBOX', checks }, null, 2));
