import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function sandboxResources(config, source) {
    if (config.environment !== 'SANDBOX') throw Error('Only SANDBOX deployments are permitted');
    if (!/^[a-z0-9-]{3,40}$/.test(config.name) || !config.namespace || !config.hostname ||
        !config.applicationID || !config.packageName || !Array.isArray(config.products) || !config.products.length) throw Error('Incomplete sandbox deployment configuration');
    const name = config.name; const ns = config.namespace;
    const labels = { app: name, 'app.kubernetes.io/part-of': 'purchases-harmonyos', 'cloud.sealos.io/app-deploy-manager': name };
    const meta = suffix => ({ name: name + suffix, namespace: ns, labels });
    const nginx = `pid /tmp/nginx.pid;
events { worker_connections 128; }
http {
  client_body_temp_path /tmp/client_temp; proxy_temp_path /tmp/proxy_temp;
  access_log off; error_log /dev/stderr warn;
  limit_req_zone $http_x_real_ip zone=api:1m rate=8r/s;
  server { listen 8080; server_name _; client_max_body_size 70k;
    location / { limit_req zone=api burst=16 nodelay; proxy_pass http://127.0.0.1:8787;
      proxy_set_header Authorization $http_authorization; proxy_set_header Host $host;
      proxy_connect_timeout 5s; proxy_read_timeout 60s; }
  }
}`;
    const runtimeFile = key => '/run/secrets/' + key;
    const env = [
        { name: 'HUAWEI_ENVIRONMENT', value: 'SANDBOX' },
        { name: 'HUAWEI_APPLICATION_ID', value: config.applicationID },
        { name: 'HUAWEI_PACKAGE_NAME', value: config.packageName },
        { name: 'HUAWEI_KEY_ID', value: config.keyID }, { name: 'HUAWEI_ISSUER_ID', value: config.issuerID },
        { name: 'HUAWEI_PRIVATE_KEY_FILE', value: runtimeFile('huawei-key.pem') },
        { name: 'HUAWEI_TRUSTED_ROOT_FILE', value: runtimeFile('huawei-root.pem') },
        { name: 'ACCOUNT_BINDING_SECRET_FILE', value: runtimeFile('binding.secret') },
        { name: 'SANDBOX_ADMIN_TOKEN_FILE', value: runtimeFile('admin-token') },
        { name: 'HUAWEI_PRODUCTS_FILE', value: '/config/products.json' },
        { name: 'HUAWEI_SUBSCRIPTION_GROUP', value: config.subscriptionGroup ?? '' },
        { name: 'REVENUECAT_ENTITLEMENT', value: 'premium' },
        { name: 'HUAWEI_CREDENTIALS_VERIFIED', value: config.iapCredentialsVerified === true ? 'true' : 'false' },
        ...(config.revenueCatWebhookAuthorizationFile ? [
            { name: 'REVENUECAT_APP_ID', value: config.revenueCatAppID },
            { name: 'REVENUECAT_WEBHOOK_AUTHORIZATION_FILE', value: runtimeFile('revenuecat-webhook-authorization') }
        ] : []),
        ...(config.revenueCatWebhookSigningSecretFile ? [
            { name: 'REVENUECAT_WEBHOOK_SIGNING_SECRET_FILE', value: runtimeFile('revenuecat-webhook-signing') }
        ] : []),
        { name: 'DATABASE_PATH', value: '/data/deliveries.db' }, { name: 'PORT', value: '8787' },
        { name: 'NODE_OPTIONS', value: '--max-old-space-size=256' },
        ...[['REVENUECAT_EXTERNAL_SECRET_KEY', 'revenuecat-secret'], ['REVENUECAT_PUBLIC_API_KEY', 'revenuecat-public']]
            .map(([variable, key]) => ({ name: variable, valueFrom: { secretKeyRef: { name: name + '-runtime', key } } }))
    ];
    const probe = path => ({ exec: { command: ['node', '-e', `fetch('http://127.0.0.1:8787${path}').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))`] },
        initialDelaySeconds: 8, periodSeconds: 15, timeoutSeconds: 5 });
    const digest = createHash('sha256').update(source).digest('hex');
    return [
        { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('-source'), binaryData: { 'source.tgz': source.toString('base64') } },
        { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('-config'), data: { 'products.json': JSON.stringify(config.products), 'nginx.conf': nginx } },
        { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: meta('-data'), spec: {
            accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } } } },
        { apiVersion: 'v1', kind: 'Service', metadata: meta(''), spec: { selector: { app: name }, ports: [{ name: 'http', port: 8080, targetPort: 8080 }] } },
        { apiVersion: 'apps/v1', kind: 'Deployment', metadata: meta(''), spec: { replicas: 1, strategy: { type: 'Recreate' },
            selector: { matchLabels: { app: name } }, template: { metadata: { labels, annotations: {
                'purchases-harmonyos/source-sha256': digest,
                'purchases-harmonyos/products-sha256': createHash('sha256').update(JSON.stringify(config.products)).digest('hex')
            } },
                spec: { securityContext: { fsGroup: 1000 }, automountServiceAccountToken: false, terminationGracePeriodSeconds: 45,
                    initContainers: [{ name: 'prepare', image: 'node:22.22.1-bookworm-slim', command: ['sh', '-c',
                        'tar -xzf /source/source.tgz -C /app && npm ci --prefix /app --ignore-scripts --omit=dev --no-audit --no-fund'],
                        env: [{ name: 'npm_config_cache', value: '/app/.npm' }],
                        resources: { requests: { cpu: '100m', memory: '128Mi' }, limits: { cpu: '1', memory: '384Mi' } },
                        volumeMounts: [{ name: 'source', mountPath: '/source', readOnly: true }, { name: 'app', mountPath: '/app' }] }],
                    containers: [
                        { name: 'api', image: 'node:22.22.1-bookworm-slim', command: ['node', '/app/scripts/serve-sandbox.mjs'], env,
                            securityContext: { runAsUser: 1000, runAsGroup: 1000, runAsNonRoot: true },
                            resources: { requests: { cpu: '100m', memory: '128Mi' }, limits: { cpu: '500m', memory: '384Mi' } },
                            readinessProbe: probe('/health/ready'), livenessProbe: { ...probe('/health/live'), initialDelaySeconds: 40 },
                            volumeMounts: [{ name: 'app', mountPath: '/app', readOnly: true }, { name: 'runtime', mountPath: '/run/secrets', readOnly: true },
                                { name: 'config', mountPath: '/config', readOnly: true }, { name: 'data', mountPath: '/data' }] },
                        { name: 'gateway', image: 'nginxinc/nginx-unprivileged:1.28-alpine', ports: [{ containerPort: 8080 }],
                            resources: { requests: { cpu: '20m', memory: '32Mi' }, limits: { cpu: '200m', memory: '64Mi' } },
                            volumeMounts: [{ name: 'config', mountPath: '/etc/nginx/nginx.conf', subPath: 'nginx.conf', readOnly: true }] }
                    ],
                    volumes: [{ name: 'source', configMap: { name: name + '-source' } }, { name: 'app', emptyDir: {} },
                        { name: 'config', configMap: { name: name + '-config' } }, { name: 'runtime', secret: { secretName: name + '-runtime', defaultMode: 288 } },
                        { name: 'data', persistentVolumeClaim: { claimName: name + '-data' } }]
                } } } },
        { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: { ...meta(''), annotations: {
            'nginx.ingress.kubernetes.io/backend-protocol': 'HTTP', 'nginx.ingress.kubernetes.io/ssl-redirect': 'true',
            'nginx.ingress.kubernetes.io/proxy-body-size': '70k', 'nginx.ingress.kubernetes.io/proxy-read-timeout': '60' } },
            spec: { ingressClassName: 'nginx', tls: [{ hosts: [config.hostname], ...(config.tlsSecretName ? { secretName: config.tlsSecretName } : {}) }], rules: [{ host: config.hostname,
                http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name, port: { number: 8080 } } } }] } }] } }
    ];
}

async function run() {
    const args = process.argv.slice(2); const index = args.indexOf('--config');
    if (index < 0 || !args[index + 1]) throw Error('Use --config /absolute/path/to/private-deployment.json');
    const config = JSON.parse(readFileSync(args[index + 1], 'utf8'));
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const source = execFileSync('tar', ['-czf', '-', '--exclude=._*', '-C', root, 'server', 'package.json', 'package-lock.json', 'scripts/serve-sandbox.mjs'],
        { env: { ...process.env, COPYFILE_DISABLE: '1' }, maxBuffer: 4 * 1024 * 1024 });
    const resources = sandboxResources(config, source);
    console.log(JSON.stringify({ environment: 'SANDBOX', namespace: config.namespace, hostname: config.hostname,
        resources: resources.map(x => ({ kind: x.kind, name: x.metadata.name })), sourceBytes: source.length, apply: args.includes('--apply') }));
    if (!args.includes('--apply')) return;
    let cliRoot = config.sealosCliRoot;
    if (!cliRoot) {
        let directory = dirname(realpathSync(execFileSync('which', ['sealos-cli'], { encoding: 'utf8' }).trim()));
        while (true) {
            const file = join(directory, 'package.json');
            if (existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).name === 'sealos-cli') { cliRoot = directory; break; }
            const parent = dirname(directory); if (parent === directory) throw Error('Sealos CLI installation not found'); directory = parent;
        }
    }
    const require = createRequire(join(cliRoot, 'package.json')); const k = require('@kubernetes/client-node');
    const kc = new k.KubeConfig(); kc.loadFromFile(config.kubeconfig);
    const context = kc.getContextObject(kc.getCurrentContext());
    if (context.namespace !== config.namespace || kc.getCurrentCluster()?.server !== config.clusterServer) throw Error('Kubernetes workspace mismatch');
    const core = kc.makeApiClient(k.CoreV1Api), apps = kc.makeApiClient(k.AppsV1Api), networking = kc.makeApiClient(k.NetworkingV1Api);
    const bytes = path => readFileSync(path).toString('base64');
    const runtime = { apiVersion: 'v1', kind: 'Secret', type: 'Opaque', metadata: { name: config.name + '-runtime', namespace: config.namespace,
        labels: { app: config.name, 'app.kubernetes.io/part-of': 'purchases-harmonyos' } }, data: {
            'huawei-key.pem': bytes(config.privateKeyFile), 'huawei-root.pem': bytes(config.trustedRootFile),
            'binding.secret': bytes(config.bindingSecretFile), 'admin-token': bytes(config.adminTokenFile),
            'revenuecat-secret': bytes(config.revenueCatSecretFile), 'revenuecat-public': bytes(config.revenueCatPublicFile),
            ...(config.revenueCatWebhookAuthorizationFile ? { 'revenuecat-webhook-authorization': bytes(config.revenueCatWebhookAuthorizationFile) } : {}),
            ...(config.revenueCatWebhookSigningSecretFile ? { 'revenuecat-webhook-signing': bytes(config.revenueCatWebhookSigningSecretFile) } : {})
        } };
    async function upsert(body) {
        const kind = body.kind; const api = kind === 'Deployment' ? apps : kind === 'Ingress' ? networking : core;
        try {
            const old = await api['readNamespaced' + kind]({ name: body.metadata.name, namespace: config.namespace });
            if (old.metadata.labels?.['app.kubernetes.io/part-of'] !== 'purchases-harmonyos') throw Error('Existing resource belongs to another project');
            body.metadata.resourceVersion = old.metadata.resourceVersion;
            if (kind === 'PersistentVolumeClaim') {
                if (old.spec.resources?.requests?.storage !== '1Gi') throw Error('Unexpected existing storage size');
                return;
            }
            await api['replaceNamespaced' + kind]({ name: body.metadata.name, namespace: config.namespace, body });
        } catch (failure) {
            if (failure.code !== 404) throw failure;
            await api['createNamespaced' + kind]({ namespace: config.namespace, body });
        }
        console.log(JSON.stringify({ applied: kind, name: body.metadata.name }));
    }
    await upsert(runtime);
    // Process credentials are loaded at startup. Rotate pods when secret files change too.
    resources.find(resource => resource.kind === 'Deployment').spec.template.metadata.annotations['purchases-harmonyos/runtime-sha256'] =
        createHash('sha256').update(JSON.stringify(runtime.data)).digest('hex');
    for (const resource of resources) await upsert(resource);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    run().catch(error => { console.error('Sandbox deployment failed: ' + (error.code ?? error.message)); process.exitCode = 1; });
}
