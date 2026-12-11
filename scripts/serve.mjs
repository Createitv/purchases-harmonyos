import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { isAbsolute } from 'node:path';
import { createBridgeFromEnvironment } from '../server/config.mjs';

const authPath = process.env.AUTHENTICATOR_MODULE;
if (!authPath || !isAbsolute(authPath)) throw Error('AUTHENTICATOR_MODULE must point to your application authenticator module (absolute path).');
const auth = await import(pathToFileURL(authPath).href);
const bridge = await createBridgeFromEnvironment(process.env, auth.authenticate);
const port = Number(process.env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) { bridge.ledger.close(); throw Error('Invalid PORT'); }
const server = createServer(async (incoming, outgoing) => {
    try {
        const chunks = []; let bytes = 0;
        for await (const chunk of incoming) {
            bytes += chunk.length;
            if (bytes > 70000) { outgoing.writeHead(413); outgoing.end(); return; }
            chunks.push(chunk);
        }
        const request = new Request('http://localhost' + incoming.url, { method: incoming.method,
            headers: incoming.headers, ...(['GET', 'HEAD'].includes(incoming.method) ? {} : { body: Buffer.concat(chunks) }) });
        const response = new URL(request.url).pathname === '/v1/huawei/notifications'
            ? await bridge.acceptNotification(request) : await bridge.handle(request);
        outgoing.writeHead(response.status, Object.fromEntries(response.headers)); outgoing.end(await response.text());
    } catch { outgoing.writeHead(503); outgoing.end(); }
});
let running = false;
const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await bridge.processNotifications(); await bridge.reconcile(); await bridge.revenueCatWebhooks?.process(); }
    catch { console.error('Background reconciliation deferred.'); }
    finally { running = false; }
}, 60000);
timer.unref();
server.listen(port, '127.0.0.1', () => console.log('Purchases bridge listening on loopback; place behind your HTTPS reverse proxy.'));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    clearInterval(timer); server.close(() => { bridge.ledger.close(); process.exit(0); });
});
