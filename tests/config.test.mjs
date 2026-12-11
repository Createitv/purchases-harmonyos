import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { createBridgeFromEnvironment } from '../server/config.mjs';
import { certificates } from './helpers.mjs';

function configFixture() {
    const certs = certificates(); const dir = mkdtempSync(join(tmpdir(), 'harmony-config-'));
    const save = (name, value) => { const path = join(dir, name); writeFileSync(path, value, { mode: 0o600 }); return path; };
    const env = { HUAWEI_APPLICATION_ID: 'test-app', HUAWEI_PACKAGE_NAME: 'org.example.app', HUAWEI_ENVIRONMENT: 'SANDBOX',
        HUAWEI_ISSUER_ID: 'issuer', HUAWEI_KEY_ID: 'key', HUAWEI_PRIVATE_KEY_FILE: save('private.key', certs.key),
        HUAWEI_TRUSTED_ROOT_FILE: save('root.pem', certs.root), HUAWEI_PRODUCTS_FILE: save('products.json', JSON.stringify([{ id: 'premium.monthly', type: 2 }])),
        REVENUECAT_EXTERNAL_SECRET_KEY: 'test-secret', REVENUECAT_PUBLIC_API_KEY: 'test-public',
        ACCOUNT_BINDING_SECRET_FILE: save('binding.secret', Buffer.alloc(32, 1)), DATABASE_PATH: join(dir, 'ledger.db') };
    return { env, save, close: () => { certs.close(); rmSync(dir, { recursive: true, force: true }); } };
}
test('environment factory fails without complete configuration and authenticator', async () => {
    await assert.rejects(createBridgeFromEnvironment({}, async () => 'alice'), /Missing configuration/);
    const f = configFixture(); try { await assert.rejects(createBridgeFromEnvironment(f.env, null), /authenticator/); }
    finally { f.close(); }
});
test('environment factory wires real verifier, durable ledger and authenticated session without provider requests', async () => {
    const f = configFixture(); let bridge;
    try {
        bridge = await createBridgeFromEnvironment(f.env, async () => 'alice');
        const response = await bridge.handle(new Request('https://bridge.example/v1/session'));
        const session = await response.json(); assert.equal(session.appUserID, 'alice'); assert.equal(session.environment, 'SANDBOX'); assert.equal(session.applicationID, 'test-app');
    } finally { bridge?.ledger.close(); f.close(); }
});
test('weak binding secret is rejected before opening delivery database', async () => {
    const f = configFixture(); try {
        f.env.ACCOUNT_BINDING_SECRET_FILE = f.save('weak.secret', 'short');
        await assert.rejects(createBridgeFromEnvironment(f.env, async () => 'alice'), /32 random bytes/);
    } finally { f.close(); }
});
test('standalone reference server starts from file configuration and protects session endpoint', async () => {
    const f = configFixture(); let child;
    const reserve = createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening'); const port = reserve.address().port;
    await new Promise(resolve => reserve.close(resolve));
    try {
        const auth = f.save('auth.mjs', `export async function authenticate(request){if(request.headers.get('authorization')!=='Bearer test-session')throw Error('unauthorized');return 'alice';}`);
        child = spawn(process.execPath, ['scripts/serve.mjs'], { env: { ...f.env, AUTHENTICATOR_MODULE: auth, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('Reference server did not start')), 10000);
            child.stdout.once('data', () => { clearTimeout(timer); resolve(); });
            child.once('exit', code => { clearTimeout(timer); reject(Error('Reference server exited: ' + code)); });
        });
        assert.equal((await fetch(`http://127.0.0.1:${port}/v1/session`)).status, 401);
        const response = await fetch(`http://127.0.0.1:${port}/v1/session`, { headers: { Authorization: 'Bearer test-session' } });
        assert.equal((await response.json()).appUserID, 'alice');
    } finally {
        if (child && child.exitCode === null) { const done = once(child, 'exit'); child.kill('SIGTERM'); await done; }
        f.close();
    }
});
test('live-check explicitly reports BLOCKED without credentials', () => {
    const result = spawnSync(process.execPath, ['scripts/live-check.mjs'], { env: {}, encoding: 'utf8' });
    assert.equal(result.status, 2); assert.equal(JSON.parse(result.stdout).status, 'BLOCKED'); assert(!result.stdout.includes('test-secret'));
});
