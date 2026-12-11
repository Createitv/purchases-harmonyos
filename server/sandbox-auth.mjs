import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync } from 'node:fs';

const hash = value => createHash('sha256').update(value).digest('hex');
const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});
async function smallJSON(request) {
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw Error('JSON required');
    const reader = request.body?.getReader(); if (!reader) throw Error('Body required');
    const chunks = []; let bytes = 0;
    try {
        while (true) {
            const { done, value } = await reader.read(); if (done) break;
            bytes += value.length; if (bytes > 2048) { await reader.cancel(); throw Error('Body too large'); }
            chunks.push(value);
        }
    } finally { reader.releaseLock(); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** Optional test-app authentication. Explicitly forbidden outside a dedicated sandbox deployment. */
export class SandboxAuth {
    constructor({ environment, database, adminToken, now = Date.now, sessionLifetimeMillis = 86400000 }) {
        if (environment !== 'SANDBOX') throw Error('Test authentication requires SANDBOX');
        if (typeof adminToken !== 'string' || adminToken.length < 32 || /\s/.test(adminToken)) throw Error('A dedicated sandbox admin token is required');
        if (!Number.isSafeInteger(sessionLifetimeMillis) || sessionLifetimeMillis < 60000 || sessionLifetimeMillis > 86400000) throw Error('Invalid sandbox session lifetime');
        this.adminHash = Buffer.from(hash(adminToken), 'hex'); this.now = now; this.lifetime = sessionLifetimeMillis;
        this.db = new DatabaseSync(database); if (database !== ':memory:') chmodSync(database, 0o600);
        this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS pairing_codes (
                hash TEXT PRIMARY KEY, customer TEXT NOT NULL, expires INTEGER NOT NULL, consumed INTEGER NOT NULL DEFAULT 0
            ) STRICT;
            CREATE TABLE IF NOT EXISTS test_sessions (
                hash TEXT PRIMARY KEY, customer TEXT NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
            ) STRICT;`);
        this.attempts = new Map();
    }
    isAdmin(request) {
        const token = request.headers.get('authorization');
        if (!token?.startsWith('Bearer ') || token.length > 1024) return false;
        return timingSafeEqual(Buffer.from(hash(token.slice(7)), 'hex'), this.adminHash);
    }
    issuePairingCode(customer) {
        if (typeof customer !== 'string' || !/^sdk-test:[a-zA-Z0-9_-]{1,80}$/.test(customer)) throw Error('A sandbox-only customer ID is required');
        const code = randomBytes(12).toString('hex'); const expiresAt = this.now() + 600000;
        this.db.prepare('INSERT INTO pairing_codes(hash,customer,expires) VALUES(?,?,?)').run(hash(code), customer, expiresAt);
        return { code, expiresAt };
    }
    exchange(code) {
        if (typeof code !== 'string' || !/^[a-f0-9]{24}$/.test(code)) throw Error('Invalid pairing code');
        this.db.exec('BEGIN IMMEDIATE');
        try {
            const entry = this.db.prepare('SELECT * FROM pairing_codes WHERE hash=? AND consumed=0 AND expires>?').get(hash(code), this.now());
            if (!entry) throw Error('Invalid or expired pairing code');
            this.db.prepare('UPDATE pairing_codes SET consumed=1 WHERE hash=?').run(hash(code));
            const accessToken = randomBytes(32).toString('base64url'); const expiresAt = this.now() + this.lifetime;
            this.db.prepare('INSERT INTO test_sessions(hash,customer,expires) VALUES(?,?,?)').run(hash(accessToken), entry.customer, expiresAt);
            this.db.exec('COMMIT'); return { accessToken, expiresAt, appUserID: entry.customer };
        } catch (failure) { this.db.exec('ROLLBACK'); throw failure; }
    }
    async authenticate(request) {
        const header = request.headers.get('authorization');
        if (!header?.startsWith('Bearer ') || header.length > 1024) throw Error('Unauthorized');
        const session = this.db.prepare('SELECT customer FROM test_sessions WHERE hash=? AND revoked=0 AND expires>?').get(hash(header.slice(7)), this.now());
        if (!session) throw Error('Unauthorized');
        return session.customer;
    }
    allowAttempt(client) {
        const now = this.now();
        for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
        const entry = this.attempts.get(client) ?? { count: 0, until: now + 60000 };
        entry.count++; this.attempts.set(client, entry);
        return entry.count <= 10;
    }
    async handle(request, client = 'unknown') {
        const path = new URL(request.url).pathname;
        if (!['/v1/test-auth/exchange', '/v1/test-auth/logout', '/v1/test-admin/pairing-codes'].includes(path)) return json({ error: 'not_found' }, 404);
        if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
        if (path === '/v1/test-admin/pairing-codes') {
            if (!this.isAdmin(request)) return json({ error: 'unauthorized' }, 401);
            try { return json(this.issuePairingCode((await smallJSON(request)).customer)); }
            catch { return json({ error: 'invalid_request' }, 400); }
        }
        if (path === '/v1/test-auth/logout') {
            try {
                await this.authenticate(request);
                this.db.prepare('UPDATE test_sessions SET revoked=1 WHERE hash=?').run(hash(request.headers.get('authorization').slice(7)));
                return json({ revoked: true });
            } catch { return json({ error: 'unauthorized' }, 401); }
        }
        if (!this.allowAttempt(client)) return json({ error: 'rate_limited' }, 429);
        try { return json(this.exchange((await smallJSON(request)).code)); }
        catch { return json({ error: 'invalid_or_expired_pairing_code' }, 401); }
    }
    prune() {
        this.db.prepare('DELETE FROM pairing_codes WHERE expires<=? OR consumed=1').run(this.now());
        this.db.prepare('DELETE FROM test_sessions WHERE expires<=? OR revoked=1').run(this.now());
    }
    close() { this.db.close(); }
}
