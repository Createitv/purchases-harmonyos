# Test procedures and scope

## Reproducible automation

```sh
npm ci
npm test
npm run test:integration
npm audit --omit=dev --audit-level=high
npm run build:example
```

Node tests compile the SDK core and transpile the actual HarmonyOS `.ets` adapters. Native system modules use test doubles; DevEco separately verifies HAR compilation and consumer application compatibility. Tests generate temporary root, intermediate, and leaf certificates with the Huawei IAP purpose OID and use real ES256 signatures to exercise cryptographic verification. These are test certificates, not Huawei-issued purchase credentials.

The HTTP integration test starts a real loopback server on a random port. It exercises the SDK, actual HTTP adapter code, authentication, Huawei response verification, SQLite, RevenueCat payloads, entitlement readback, and acknowledgement ordering. Huawei payment UI and external service responses remain simulated.

Coverage includes loaded implementation files under `dist/core`, `dist/native`, and `server`. It excludes test helpers and native module doubles. Coverage does not establish successful store transactions, real network compatibility, signed installation, or platform approval.

GitHub Actions configuration is in `.github/workflows/ci.yml`, with Node 22/24 jobs. See https://github.com/Createitv/purchases-harmonyos/actions for cloud results. Local and cloud validation are recorded separately. Native builds require a machine with DevEco and the SDK installed; generic Linux CI does not compile HarmonyOS code or test physical-device payments.

## Real sandbox acceptance

Complete the application, signing, IAP, sandbox account, bridge authentication, RevenueCat external provider, product, and entitlement configuration described in integration.md.

| Scenario | Required external evidence |
| --- | --- |
| Environment and products | A physical device passes IAP environment checks and displays Huawei product names and prices |
| Non-consumable purchase | Real sandbox order, independent server verification, RevenueCat entitlement, and Huawei delivered status |
| Auto-renewable subscription | Purchase, sandbox renewal, stable subscription identity, payment deduplication, and updated entitlement expiration |
| Checkout cancellation | No entitlement grant or acknowledgement after user cancellation |
| Network recovery | Simulate bridge/synchronization failure after purchase; restart and restore without duplicate accounting |
| Repeated restore | No account transfer, duplicate payment, or duplicate delivery |
| Account switching | Another application account cannot claim a bound order |
| Renewal cancellation | Current access remains valid until expiration, then ends |
| Billing retry | The bridge reflects current store status and does not grant retry-period access under the current policy |
| Refund and revocation | Signed notifications/reconciliation remove RevenueCat access and report refunds while the app is closed |
| Environment isolation | Production bridge rejects sandbox receipts and sandbox bridge rejects production receipts |
| Independent readback | Query Huawei orders and RevenueCat entitlements separately; record redacted identifiers and timestamps |

Start with a read-only check of a deployed sandbox bridge:

```sh
npm run test:live
```

Set `BRIDGE_ORIGIN` and `BRIDGE_ACCESS_TOKEN`. The script requires the session environment to be `SANDBOX`. If you also have a complete physical-device receipt bound to that user:

```sh
npm run test:live -- --sync-sandbox-receipt
```

Set `HUAWEI_SANDBOX_RECEIPT_FILE` as well. This command verifies and synchronizes the receipt, then independently reads bridge entitlements. It does not replace device-side `finishPurchase` or the complete renewal, cancellation, and refund matrix. Never include receipts or tokens in reports or Git.

Without configuration, the script explicitly returns `BLOCKED` and exit code 2. Missing real-service validation is never counted as a passing test.
