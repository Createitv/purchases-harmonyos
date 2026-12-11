import { readFile, writeFile } from 'node:fs/promises';
const args = process.argv.slice(2);
function argument(name) { const i = args.indexOf(name); if (i < 0 || !args[i + 1]) throw Error('Required argument: ' + name); return args[i + 1]; }
const config = JSON.parse(await readFile(argument('--config'), 'utf8'));
const origin = new URL(config.origin);
if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw Error('Bare HTTPS origin required');
const response = await fetch(origin.origin + '/v1/test-admin/pairing-codes', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + config.adminToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ customer: argument('--customer') }) });
if (!response.ok) throw Error('Pairing request HTTP ' + response.status);
const value = await response.json();
if (typeof value.code !== 'string' || !Number.isSafeInteger(value.expiresAt)) throw Error('Invalid pairing response');
const destination = argument('--out');
await writeFile(destination, JSON.stringify({ origin: origin.origin, code: value.code, expiresAt: value.expiresAt }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
console.log(JSON.stringify({ savedTo: destination, expiresAt: new Date(value.expiresAt).toISOString(), environment: 'SANDBOX' }));
