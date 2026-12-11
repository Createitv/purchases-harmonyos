import { readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';

// This runs only in the disposable ASCII build copy. Never put credentials in source.
const [root, filename] = process.argv.slice(2);
if (!root || !filename) throw Error('Build directory and private configuration required');
const config = JSON.parse(readFileSync(filename, 'utf8'));
const origin = new URL(config.origin);
if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) throw Error('Bare HTTPS origin required');
if (!/^\d+$/.test(config.applicationID)) throw Error('Huawei application ID required');
const signing = config.signing;
if (signing?.type !== 'HarmonyOS' || !signing.name || !signing.material) throw Error('HarmonyOS signing configuration required');
for (const key of ['certpath', 'profile', 'storeFile']) if (!existsSync(signing.material[key])) throw Error('Missing signing file: ' + key);
const profile = resolve(root, 'build-profile.json5');
const build = JSON.parse(readFileSync(profile, 'utf8'));
build.app.signingConfigs = [signing];
build.app.products[0].signingConfig = signing.name;
writeFileSync(profile, JSON.stringify(build, null, 2), { mode: 0o600 }); chmodSync(profile, 0o600);
const moduleFile = resolve(root, 'example/src/main/module.json5');
const module = JSON.parse(readFileSync(moduleFile, 'utf8'));
module.module.metadata = ['app_id', 'client_id'].map(name => ({ name, value: config.applicationID }));
writeFileSync(moduleFile, JSON.stringify(module, null, 2));
writeFileSync(resolve(root, 'example/src/main/ets/Config.ets'),
    'export const BRIDGE_ORIGIN: string = ' + JSON.stringify(origin.origin) + ';\n');
console.log('Applied sandbox app metadata, HTTPS origin and private signing configuration to build copy.');
