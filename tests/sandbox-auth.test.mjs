import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SandboxAuth } from '../server/sandbox-auth.mjs';

const admin = 'a'.repeat(48);
const request = (path, body, token) => new Request('https://sandbox.example' + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
const fixture = options => new SandboxAuth({ environment: 'SANDBOX', database: ':memory:', adminToken: admin, ...options });

test('test authentication cannot start in production or with weak admin credentials', () => {
    assert.throws(() => fixture({ environment: 'NORMAL' }), /SANDBOX/);
    assert.throws(() => fixture({ adminToken: 'short' }));
    assert.throws(() => fixture({ sessionLifetimeMillis: 86400001 }));
});
test('pairing requires admin credentials and a dedicated test customer identity', async () => {
    const auth = fixture(); try {
        assert.equal((await auth.handle(request('/v1/test-admin/pairing-codes', { customer: 'sdk-test:alice' }))).status, 401);
        assert.equal((await auth.handle(request('/v1/test-admin/pairing-codes', { customer: 'production-customer' }, admin))).status, 400);
        const result = await auth.handle(request('/v1/test-admin/pairing-codes', { customer: 'sdk-test:alice' }, admin));
        assert.equal(result.status, 200); assert.equal((await result.json()).code.length, 24);
    } finally { auth.close(); }
});
test('pairing code is one-use and creates an opaque customer-bound session', async () => {
    const auth = fixture(); try {
        const { code } = auth.issuePairingCode('sdk-test:alice'); const session = auth.exchange(code);
        assert.notEqual(session.accessToken, code); assert.equal(session.appUserID, 'sdk-test:alice');
        assert.equal(await auth.authenticate(request('/v1/customer', {}, session.accessToken)), 'sdk-test:alice');
        assert.throws(() => auth.exchange(code));
        assert(!auth.db.prepare('SELECT hash FROM test_sessions').get().hash.includes(session.accessToken));
    } finally { auth.close(); }
});
test('expired pairing codes and sessions are rejected and pruned', async () => {
    let now = 1000; const auth = fixture({ now: () => now, sessionLifetimeMillis: 60000 }); try {
        const first = auth.issuePairingCode('sdk-test:alice'); const second = auth.issuePairingCode('sdk-test:bob');
        const session = auth.exchange(first.code); now += 600001;
        assert.throws(() => auth.exchange(second.code));
        await assert.rejects(auth.authenticate(request('/v1/customer', {}, session.accessToken)));
        auth.prune(); assert.equal(auth.db.prepare('SELECT COUNT(*) AS n FROM test_sessions').get().n, 0);
        assert.equal(auth.db.prepare('SELECT COUNT(*) AS n FROM pairing_codes').get().n, 0);
    } finally { auth.close(); }
});
test('logout revokes persisted session without affecting another tester', async () => {
    const auth = fixture(); try {
        const alice = auth.exchange(auth.issuePairingCode('sdk-test:alice').code);
        const bob = auth.exchange(auth.issuePairingCode('sdk-test:bob').code);
        assert.equal((await auth.handle(request('/v1/test-auth/logout', {}, alice.accessToken))).status, 200);
        await assert.rejects(auth.authenticate(request('/v1/customer', {}, alice.accessToken)));
        assert.equal(await auth.authenticate(request('/v1/customer', {}, bob.accessToken)), 'sdk-test:bob');
    } finally { auth.close(); }
});
test('pairing exchange is rate-limited by client and cannot select a customer', async () => {
    const auth = fixture(); try {
        for (let i = 0; i < 10; i++) assert.equal((await auth.handle(request('/v1/test-auth/exchange', { code: 'wrong', customer: 'sdk-test:admin' }), 'client')).status, 401);
        assert.equal((await auth.handle(request('/v1/test-auth/exchange', { code: 'wrong' }), 'client')).status, 429);
        const code = auth.issuePairingCode('sdk-test:alice').code;
        const response = await auth.handle(request('/v1/test-auth/exchange', { code, customer: 'sdk-test:admin' }), 'other-client');
        assert.equal((await response.json()).appUserID, 'sdk-test:alice');
    } finally { auth.close(); }
});
test('authentication persists across restart and bearer/admin credentials are not interchangeable', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sandbox-auth-')); const path = join(dir, 'sessions.db'); let auth = fixture({ database: path });
    try {
        const session = auth.exchange(auth.issuePairingCode('sdk-test:alice').code); auth.close(); auth = fixture({ database: path });
        assert.equal(await auth.authenticate(request('/v1/customer', {}, session.accessToken)), 'sdk-test:alice');
        assert.equal(auth.isAdmin(request('/v1/test-admin/pairing-codes', {}, session.accessToken)), false);
        await assert.rejects(auth.authenticate(request('/v1/customer', {}, admin)));
    } finally { auth.close(); rmSync(dir, { recursive: true, force: true }); }
});
