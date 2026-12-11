import { createServer } from 'node:http';
import { createSandboxApplication } from '../server/sandbox-app.mjs';

const port = Number(process.env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT');
const app = await createSandboxApplication(process.env);
const server = createServer(async (incoming, outgoing) => {
    try {
        const chunks = []; let bytes = 0;
        for await (const chunk of incoming) {
            bytes += chunk.length;
            if (bytes > 70000) { outgoing.writeHead(413); outgoing.end(); return; }
            chunks.push(chunk);
        }
        const request = new Request('http://localhost' + incoming.url, { method: incoming.method, headers: incoming.headers,
            ...(['GET', 'HEAD'].includes(incoming.method) ? {} : { body: Buffer.concat(chunks) }) });
        const response = await app.handle(request, incoming.socket.remoteAddress ?? 'unknown');
        outgoing.writeHead(response.status, Object.fromEntries(response.headers)); outgoing.end(await response.text());
    } catch { outgoing.writeHead(503); outgoing.end(); }
});
server.requestTimeout = 45000;
server.headersTimeout = 15000;
let pending;
const timer = setInterval(() => {
    if (!pending) pending = app.process().catch(() => console.error('Sandbox reconciliation deferred.')).finally(() => { pending = undefined; });
}, 15000);
timer.unref();
server.listen(port, '127.0.0.1', () => console.log('Dedicated SANDBOX bridge listening on loopback.'));
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    if (stopping) return; stopping = true; clearInterval(timer);
    server.close(async () => { await pending; app.close(); process.exit(0); });
});
