# purchases-harmonyos

[![SDK and bridge tests](https://github.com/Createitv/purchases-harmonyos/actions/workflows/ci.yml/badge.svg)](https://github.com/Createitv/purchases-harmonyos/actions/workflows/ci.yml)

A native HarmonyOS IAP SDK and RevenueCat external purchases bridge. Community preview **0.1.0**.

**This is an unofficial SDK and has not been accepted by RevenueCat.** The HarmonyOS client uses Huawei IAP Kit. Your backend verifies Huawei transactions and synchronizes entitlements and payments through RevenueCat's External Purchases API, which is currently in beta.

## Features

- Store product names and localized prices for non-consumable products and auto-renewable subscriptions.
- Purchases, server verification, durable delivery, RevenueCat synchronization, and Huawei acknowledgement.
- Paginated restore, receipt deduplication, retries, and subscription management.
- Authenticated account binding, prevention of account transfers, operation serialization, and entitlement listeners.
- ES256 signatures, x5c certificate chains, Huawei IAP certificate purpose verification, and authoritative current-status queries.
- Sandbox/production separation and mappings for expiration, billing retry, cancellation, refunds, and revocation.
- SQLite delivery records, retryable synchronization, signed notification processing, and periodic reconciliation.
- Verified payment and full-refund reporting with stable identifiers for deduplication.
- An English sandbox test app with one-time device pairing, live connection checks, purchase/restore controls, and delivery diagnostics.
- Automated tests and GitHub Actions configuration.

Your application needs its own authentication system and backend. This preview does not support consumables, non-renewing subscriptions, anonymous purchases or automatic account merging, a native RevenueCat Huawei store integration, RevenueCatUI / Paywalls, Customer Center, Offerings, or offline entitlement grants. Its API is not identical to the official iOS/Android SDKs.

## Getting started

Requirements: Node.js 22.13+, npm, and OpenSSL. Native compilation has been verified with the HarmonyOS **6.1.1(24)** SDK bundled with DevEco Studio. Earlier SDK versions have not been verified.

```sh
npm ci
npm test
npm run build:har
npm run build:example
```

`build:har` produces `artifacts/purchases-harmonyos-0.1.0.har`.
`build:example` installs that packaged HAR as a file dependency and produces `artifacts/purchases-example-unsigned.hap`, validating compilation in a consumer application.

Hvigor rejects project paths containing non-ASCII characters. The scripts copy the project to `/tmp/purchases-harmonyos-build` for compilation and leave the source in its original directory. Set `HARMONY_BUILD_ROOT` to another dedicated ASCII-only build directory and `DEVECO_ROOT` to your DevEco installation as needed.

The `purchases-harmonyos@0.1.0` OHPM submission is **under review** as of December 12, 2026. Public registry metadata and an isolated install are not available yet. After registry approval:

```sh
ohpm install purchases-harmonyos@0.1.0
```

During review, download the matching Release HAR from the [OHPM submission candidate release](https://github.com/Createitv/purchases-harmonyos/releases/tag/v0.1.0-ohpm.1) and add it as a file dependency. For a source dependency, see `example/oh-package.json5`. See [publication evidence](docs/verification/ohpm-publication.json).

```json
{
  "dependencies": {
    "purchases-harmonyos": "file:../purchases-harmonyos-0.1.0.har"
  }
}
```

Declare `ohos.permission.INTERNET` in the host application. Initialize after signing in:

```typescript
import { Purchases, HuaweiStore, BridgeBackend, ProductType } from 'purchases-harmonyos';

const sdk = new Purchases(
    new HuaweiStore(context),
    new BridgeBackend('https://your-bridge.example', async () => applicationSession.accessToken)
);
await sdk.configure();
const products = await sdk.getProducts([
    { id: 'premium.monthly', type: ProductType.AUTO_RENEWABLE }
]);
const purchase = await sdk.purchaseProduct(products[0]);
const premium = Purchases.hasActiveEntitlement(purchase.customerInfo, 'premium');
```

`context` is a `UIAbilityContext`; `applicationSession` is your application's authenticated session. The sample contains no built-in accounts or credentials. The bridge derives the customer identity from authentication. To switch accounts, call `sdk.logOut()`, replace the host session, and call `configure()` again. Account switching is blocked while a purchase is in progress.

## Repository layout

| Path | Contents |
| --- | --- |
| `purchases/` | Distributable HAR, SDK core, and HarmonyOS adapters |
| `server/` | Huawei verification, RevenueCat client, persistence, notifications, and HTTP handlers |
| `example/` | Compilable ArkUI integration sample |
| `tests/` | Core, native adapter, cryptographic, bridge, configuration, and HTTP integration tests |
| `docs/integration.md` | Real-service configuration, deployment, and API usage |
| `docs/distribution.md` | OHPM, npm, and GitHub distribution roles and release prerequisites |
| `docs/testing.md` | Automated and real sandbox validation procedures |
| `docs/test-lab.md` | Signed sandbox app, private deployment configuration, pairing, and device acceptance checklist |
| `docs/test-report.md` | Recorded execution results and unverified items |
| `docs/upstream-proposal.md` | Draft English proposal to RevenueCat; not submitted |

## Real purchase validation

Provide your Huawei IAP application, matching package name and signing configuration, available sandbox products, a sandbox test account, and the RevenueCat External Billing Provider's keys, products, and entitlement mappings. Configure the bridge using the [integration guide](docs/integration.md), then update `example/src/main/ets/Config.ets` and test on a physical device.

**Automated tests simulate Huawei and RevenueCat services and generate real ES256 signatures using temporary test certificates. Compilation and automated tests do not establish successful Huawei sandbox transactions, actual RevenueCat entitlement synchronization, or store approval.**

An independent HTTPS sandbox bridge and dedicated Huawei/RevenueCat applications have now been configured. Live RevenueCat transport probes verify entitlement grants, refunds, cancellation, billing retry, recovery, and expiration using explicitly synthetic sandbox events. Huawei server authentication has passed a read-only positive/negative signature comparison. The signed test HAP compiles successfully. A physical-device non-consumable purchase, acknowledgement, real Huawei purchase notification and independent RevenueCat dashboard/API readback have now passed. RevenueCat incoming webhooks also pass Authorization/HMAC verification and real delivery tests. **Real lifetime refund and monthly purchase, restore, background renewal, cancellation and expiration have passed. Expired-receipt replay remains inactive after the sandbox calendar mapping correction.** Production readiness and official RevenueCat endorsement are not claimed. See the [current validation report](docs/test-report.md).

## Official references

- [RevenueCat SDK installation](https://www.revenuecat.com/docs/getting-started/installation)
- [External Billing Providers](https://www.revenuecat.com/docs/web/external-stores/overview)
- [External Purchases API](https://www.revenuecat.com/docs/web/external-stores/external-purchases-api/overview)
- [External Purchases API reference](https://www.revenuecat.com/docs/external-purchases-api)
- [Huawei IAP Kit](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/iap-iap/)
- [Huawei response signature verification](https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/iap-verifying-signature)
- [Huawei API request authentication](https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/iap-jwt-description)
- [Huawei subscription status query](https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/iap-query-subscription-status)
- [Huawei order data model](https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/iap-server-data-model)

MIT License. Third-party dependencies retain their respective licenses.

## Community review materials

The [0.1.0 community preview release](https://github.com/Createitv/purchases-harmonyos/releases/tag/v0.1.0-community.1) includes the HAR, unsigned sample HAP and a 2:34 English physical-device walkthrough. [RevenueCat Support submission #91253](docs/upstream-proposal.md) is waiting on support; no official acceptance or endorsement has been received.
