import { DatabaseSync } from 'node:sqlite';
import { chmodSync } from 'node:fs';

/** Single-host durable delivery/outbox. Use a transactional DB implementation when scaling out. */
export class DeliveryLedger {
    constructor(path) {
        this.db = new DatabaseSync(path);
        if (path !== ':memory:') chmodSync(path, 0o600);
        this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS deliveries (
                identity TEXT PRIMARY KEY, customer TEXT NOT NULL, binding TEXT NOT NULL,
                version INTEGER NOT NULL, row TEXT NOT NULL, receipt TEXT NOT NULL,
                synced INTEGER NOT NULL DEFAULT 0
            ) STRICT;
            CREATE TABLE IF NOT EXISTS notifications (
                id TEXT PRIMARY KEY, digest TEXT NOT NULL, token TEXT NOT NULL,
                subscription TEXT, processed INTEGER NOT NULL DEFAULT 0
            ) STRICT;`);
    }
    identity(row) {
        return JSON.stringify([row.applicationID, row.environment, row.productType, row.productType === 2 ? row.subscriptionID : row.orderID]);
    }
    nextVersion(row, now) {
        const prior = this.db.prepare('SELECT version FROM deliveries WHERE identity=?').get(this.identity(row));
        return Math.max(now, prior ? prior.version + 1 : 0);
    }
    stage(row, customer, receipt) {
        const identity = this.identity(row);
        if (!Number.isSafeInteger(row.updatedAt) || row.updatedAt < 0 || !customer || !row.accountBinding) throw Error('Invalid delivery');
        this.db.exec('BEGIN IMMEDIATE');
        try {
            const prior = this.db.prepare('SELECT * FROM deliveries WHERE identity=?').get(identity);
            if (prior && (prior.customer !== customer || prior.binding !== row.accountBinding)) throw Error('Purchase already belongs to another account');
            if (prior && prior.version > row.updatedAt) throw Error('Stale purchase status; query again');
            if (prior && prior.version === row.updatedAt && JSON.parse(prior.row).state !== row.state) throw Error('Conflicting purchase status');
            this.db.prepare(`INSERT INTO deliveries(identity,customer,binding,version,row,receipt,synced) VALUES(?,?,?,?,?,?,0)
                ON CONFLICT(identity) DO UPDATE SET version=excluded.version,row=excluded.row,receipt=excluded.receipt,synced=0`)
                .run(identity, customer, row.accountBinding, row.updatedAt, JSON.stringify(row), receipt);
            this.db.exec('COMMIT'); return identity;
        } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    }
    markSynced(identity, version) {
        this.db.prepare('UPDATE deliveries SET synced=1 WHERE identity=? AND version=?').run(identity, version);
    }
    deliveries(limit = 100) {
        return this.db.prepare('SELECT * FROM deliveries ORDER BY synced,version LIMIT ?').all(limit);
    }
    deliveriesForCustomer(customer, limit = 100) {
        return this.db.prepare('SELECT * FROM deliveries WHERE customer=? ORDER BY synced,version LIMIT ?').all(customer, limit);
    }
    byNotification(token, subscription) {
        return this.deliveries(100000).find(item => {
            const row = JSON.parse(item.row);
            return row.purchaseToken === token || (subscription && row.subscriptionID === subscription);
        });
    }
    addNotification(id, digest, token, subscription) {
        const prior = this.db.prepare('SELECT digest FROM notifications WHERE id=?').get(id);
        if (prior && prior.digest !== digest) throw Error('Conflicting notification');
        this.db.prepare('INSERT OR IGNORE INTO notifications(id,digest,token,subscription) VALUES(?,?,?,?)').run(id, digest, token, subscription ?? null);
    }
    notifications() { return this.db.prepare('SELECT * FROM notifications WHERE processed=0 LIMIT 100').all(); }
    finishNotification(id) { this.db.prepare('UPDATE notifications SET processed=1 WHERE id=?').run(id); }
    close() { this.db.close(); }
}
