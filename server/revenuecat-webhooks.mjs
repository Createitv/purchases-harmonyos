import { createHash, timingSafeEqual, createHmac } from 'node:crypto';

const text = v => typeof v === 'string' && v.length > 0 && v.length <= 512;
const hash = v => createHash('sha256').update(v).digest();
const reply = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});

/** Durable incoming RevenueCat events. Event claims never directly grant or revoke access. */
export class RevenueCatWebhooks {
    constructor({ ledger, revenueCat, authorization, appID, environment, signingSecret, now = Date.now }) {
        if (!text(authorization) || authorization.length < 32 || /[\r\n]/.test(authorization) || !text(appID) ||
            !['SANDBOX', 'PRODUCTION'].includes(environment) || (signingSecret !== undefined && !text(signingSecret))) throw Error('Webhook authentication and scope required');
        this.db = ledger.db; this.revenueCat = revenueCat; this.authorization = hash(authorization);
        this.appID = appID; this.environment = environment; this.signingSecret = signingSecret; this.now = now;
        this.db.exec(`CREATE TABLE IF NOT EXISTS rc_events (
            id TEXT PRIMARY KEY, type TEXT NOT NULL, customers TEXT NOT NULL, received INTEGER NOT NULL,
            processed INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, retry_after INTEGER NOT NULL DEFAULT 0
        ) STRICT;
        CREATE TABLE IF NOT EXISTS rc_customer_observations (
            customer TEXT PRIMARY KEY, observed INTEGER NOT NULL, info TEXT NOT NULL
        ) STRICT;`);
        this.pending = null;
    }
    async handle(request) {
        if (request.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
        const auth = request.headers.get('authorization');
        if (!auth || auth.length > 1024 || !timingSafeEqual(hash(auth), this.authorization)) return reply({ error: 'unauthorized' }, 401);
        if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply({ error: 'invalid_request' }, 400);
        try {
            const reader = request.body?.getReader(); if (!reader) throw Error('Body required');
            const chunks = []; let size = 0;
            try {
                while (true) {
                    const { done, value } = await reader.read(); if (done) break;
                    size += value.length; if (size > 70000) { await reader.cancel(); throw Error('Body too large'); }
                    chunks.push(value);
                }
            } finally { reader.releaseLock(); }
            const raw = Buffer.concat(chunks);
            if (this.signingSecret) {
                const signature = request.headers.get('x-revenuecat-webhook-signature') ?? '';
                const match = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(signature);
                if (!match || Math.abs(Math.floor(this.now() / 1000) - Number(match[1])) > 300) return reply({ error: 'unauthorized' }, 401);
                const expected = createHmac('sha256', this.signingSecret).update(match[1] + '.').update(raw).digest();
                if (!timingSafeEqual(expected, Buffer.from(match[2], 'hex'))) return reply({ error: 'unauthorized' }, 401);
            }
            const event = JSON.parse(raw.toString('utf8'))?.event;
            if (!event || !text(event.id) || !text(event.type)) throw Error('Invalid event');
            // Dashboard TEST payloads may contain sample app/environment values. They perform no customer work.
            if (event.type !== 'TEST' && (event.app_id !== this.appID || event.environment !== this.environment)) return reply({ error: 'wrong_scope' }, 400);
            let customers = [];
            if (event.type !== 'TEST') {
                const arrays = [event.aliases, event.transferred_from, event.transferred_to, event.redeemed_by];
                if (arrays.some(a => a != null && (!Array.isArray(a) || a.length > 100 || a.some(v => !text(v))))) throw Error('Invalid customer IDs');
                customers = [...new Set([event.app_user_id, event.original_app_user_id, ...arrays.flatMap(a => a ?? [])].filter(v => v != null))];
                if (customers.length > 100 || customers.some(v => !text(v))) throw Error('Invalid customer IDs');
            }
            // Persist the job before acknowledging. A duplicate cannot replace or replay an existing event.
            const inserted = this.db.prepare('INSERT OR IGNORE INTO rc_events(id,type,customers,received,processed) VALUES(?,?,?,?,?)')
                .run(event.id, event.type, JSON.stringify(customers), this.now(), event.type === 'TEST' || customers.length === 0 ? 1 : 0);
            return reply({ accepted: true, duplicate: inserted.changes === 0 });
        } catch { return reply({ error: 'invalid_notification' }, 400); }
    }
    async process() {
        if (this.pending) return this.pending;
        this.pending = this.processJobs().finally(() => { this.pending = null; });
        return this.pending;
    }
    async processJobs() {
        let processed = 0; let failed = 0;
        for (const event of this.db.prepare('SELECT * FROM rc_events WHERE processed=0 AND retry_after<=? ORDER BY received LIMIT 100').all(this.now())) {
            try {
                const observations = [];
                for (const customer of JSON.parse(event.customers)) observations.push({ customer, info: await this.revenueCat.customer(customer) });
                this.db.exec('BEGIN IMMEDIATE');
                try {
                    for (const item of observations) this.db.prepare(`INSERT INTO rc_customer_observations(customer,observed,info) VALUES(?,?,?)
                        ON CONFLICT(customer) DO UPDATE SET observed=excluded.observed,info=excluded.info WHERE excluded.observed>=observed`)
                        .run(item.customer, this.now(), JSON.stringify(item.info));
                    this.db.prepare('UPDATE rc_events SET processed=1 WHERE id=?').run(event.id);
                    this.db.exec('COMMIT'); processed++;
                } catch (failure) { this.db.exec('ROLLBACK'); throw failure; }
            } catch {
                this.db.prepare('UPDATE rc_events SET attempts=attempts+1,retry_after=? WHERE id=?')
                    .run(this.now() + Math.min(3600000, 15000 * 2 ** Math.min(event.attempts, 8)), event.id); failed++;
            }
        }
        return { processed, failed };
    }
    status(customer) {
        const rows = customer
            ? this.db.prepare('SELECT id,type,received,processed FROM rc_events WHERE EXISTS(SELECT 1 FROM json_each(rc_events.customers) WHERE value=?) ORDER BY received DESC').all(customer)
            : this.db.prepare('SELECT id,type,received,processed FROM rc_events ORDER BY received DESC').all();
        return { received: rows.length, pending: rows.filter(r => !r.processed).length,
            latest: rows[0] ? { id: rows[0].id, type: rows[0].type, receivedAt: rows[0].received, processed: !!rows[0].processed } : null };
    }
}
