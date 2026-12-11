import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sandboxResources } from '../scripts/deploy-sandbox.mjs';
const config = { name: 'sdk-sandbox', namespace: 'test-namespace', hostname: 'sdk-sandbox.example', applicationID: 'test-app',
    packageName: 'org.example.app', keyID: 'kid', issuerID: 'issuer', environment: 'SANDBOX', products: [{ id: 'premium.lifetime', type: 1 }] };
test('deployment refuses production and does not place secret values in public resources', () => {
    assert.throws(() => sandboxResources({ ...config, environment: 'NORMAL' }, Buffer.from('archive')), /SANDBOX/);
    const resources = sandboxResources(config, Buffer.from('archive'));
    const deployment = resources.find(x => x.kind === 'Deployment'); const api = deployment.spec.template.spec.containers.find(x => x.name === 'api');
    const key = api.env.find(x => x.name === 'REVENUECAT_EXTERNAL_SECRET_KEY'); assert.equal(key.value, undefined); assert(key.valueFrom.secretKeyRef);
    assert.equal(api.env.find(x => x.name === 'HUAWEI_CREDENTIALS_VERIFIED').value, 'false');
    assert.equal(deployment.spec.replicas, 1); assert.equal(deployment.spec.template.spec.automountServiceAccountToken, false);
    assert.equal(api.securityContext.runAsNonRoot, true);
});
test('a changed product catalog changes the deployed pod template', () => {
    const before = sandboxResources(config, Buffer.from('archive')).find(x => x.kind === 'Deployment');
    const after = sandboxResources({ ...config, products: [{ id: 'premium.monthly', type: 2 }] }, Buffer.from('archive')).find(x => x.kind === 'Deployment');
    assert.notDeepEqual(before.spec.template, after.spec.template);
});
