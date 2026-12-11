# Validation report — 2026-12-12

The English test app compiles and signs successfully, and its dedicated HTTPS backend is deployed. Real RevenueCat sandbox transport probes and a Huawei authentication comparison have passed. **Physical-device Huawei payments, device acknowledgement, real Huawei notifications, and production readiness remain unverified.**

## Executed checks

| Check | Recorded result | Scope |
| --- | --- | --- |
| Strict TypeScript compilation | Passed | SDK core types and declaration output |
| Automated tests (Node 25.8.1) | **129 / 129 passed; 0 failed, 0 skipped** | Core, native adapters, cryptography, bridge, configuration, and HTTP integration |
| Compatibility tests (Node 22.22.1) | **116 / 116 passed; 0 failed, 0 skipped** | Earlier baseline; current matrix is verified in GitHub Actions |
| Implementation coverage | Lines **99.25%**, branches **89.68%**, functions **98.51%** | Loaded core/native/server implementations; not physical-device or store coverage |
| Dependency audit | **0 known vulnerabilities** | npm audit database at execution time; not a security certification |
| Native HAR build | **BUILD SUCCESSFUL** | DevEco / HarmonyOS 6.1.1(24), ArkTS compilation and HAR packaging |
| HAR consumer build | **BUILD SUCCESSFUL** | Test app consumes the packaged HAR and compiles both unsigned and signed sandbox HAPs |
| Bridge package consumer | Passed | An isolated temporary project installs the tarball, loads all public exports on Node 22, and opens SQLite |
| Bridge startup | Passed | Temporary file configuration, real loopback HTTP server, valid/invalid authentication |
| SDK HTTP flow | Passed | Real local socket; simulated Huawei/RevenueCat responses with real JWS signatures |
| Public HTTPS sandbox | **Passed** | Pairing, session, real RevenueCat customer read, configuration, status, reconciliation, logout and revoked-token rejection |
| Live RevenueCat probes | **Passed** | Synthetic sandbox one-time grant/refund; subscription grant, cancellation, billing retry, recovery and expiration |
| Huawei API authentication | **Accepted** | Valid signature reaches invalid-payment-token validation (HTTP 200); deliberately invalid signature returns HTTP 401. No real order was supplied |
| GitHub Actions baseline | **Passed on Node 22 and 24** | [Run 48776316925](https://github.com/Createitv/purchases-harmonyos/actions/runs/48776316925), commit `0039ec0cb699b860829e70a5bd028fd4a5b190cf`; later runs are listed in Actions |

## Verified behaviors

- Unconfigured use, failed sign-in, and failed reconfiguration never retain a previous customer identity.
- Duplicate actions and account switching during purchases are rejected. Clients cannot choose another customer ID.
- Verification, persistence, RevenueCat synchronization, and entitlement readback precede Huawei acknowledgement.
- User cancellation, invalid receipts, bridge failure, wrong products/accounts, and malformed responses never acknowledge delivery.
- Failed Huawei acknowledgement produces a recoverable error; already-delivered errors are treated idempotently.
- Restore covers every page for both supported product types and deduplicates receipts. Pagination loops and partial failures are explicit errors.
- Temporary root, intermediate, and Huawei-purpose leaf certificates produce real ES256 JWS signatures. Verification rejects tampering, unsupported algorithms, untrusted roots, invalid certificates, future signing times, wrong scopes, missing IAP purpose, and excessive certificate path length.
- Historical receipts cannot grant access directly. Current Huawei order/subscription status must be queried and signature-verified again.
- Coverage includes non-consumables, active/expired/billing-retry/revoked subscriptions, cancellation before expiration, refunds, and environment separation.
- SQLite preserves ownership and pending synchronization across restarts. Recovery re-queries current refunds instead of replaying old grants.
- Notifications are signature/scope checked, persisted, and deduplicated by event ID. Unknown ownership is deferred; background processing verifies current status again.
- RevenueCat status precedes payment reporting. Charges/refunds use distinct stable identifiers; refunds use negative amounts.
- The single-process bridge assigns durable increasing observation versions, including status changes that retain the last order's signing timestamp.

## Build notes

The installed Hvigor warns about the valid preview version `0.1.0`: its validation expression requires a nonzero major version. The package remains a preview rather than claiming stable 1.0 status to suppress the warning. Remote OHPM publication compatibility has not been verified.

Build output also contains a deprecated legacy price-field fallback and a sample `loadContent` exception-handling warning. Both HAR and HAP compilation succeeded. A debug-signed sandbox HAP was also generated with the dedicated app ID, package, backend origin and matching provisioning profile. Physical-device installation or launch has not been established.

The source directory contains non-ASCII characters, so scripts compile in an isolated ASCII-only temporary directory. This project uses a dedicated Huawei app, RevenueCat project, backend deployment and database. The signed debug build references an existing valid developer debug certificate and its matching private key; no certificate was revoked. Signing material stays outside Git.

## Real backend configuration

- Huawei app: **Purchases SDK Test Lab**, package `org.community.purchases.demo`, app ID `6917624194032227941`.
- RevenueCat: dedicated **HarmonyOS Purchases SDK Sandbox** project, External Billing Provider, `premium` entitlement, monthly/annual/lifetime product mappings. Synthetic probes use a separate `transport_probe` entitlement and products.
- Dedicated Sealos HTTPS deployment, persistent SQLite storage, pairing authentication, signed notification ingestion and background reconciliation.
- Huawei IAP activated, dedicated server key generated, sandbox notification URL saved and independently read back. Product records remain drafts; store review was not submitted.
- Huawei authentication initially failed before activation/key propagation. Current positive and deliberately corrupted-signature responses differ as documented above; this does not verify an order.
- A live one-time refund probe exposed an API behavior: a later `updated_at` was accepted without revoking access. The one-time payload now uses the original purchase timestamp. The actual `RevenueCatClient` subsequently passed grant and refund readback. A regression test preserves this behavior.

## Pending device acceptance

`hdc list targets` returned `[Empty]`. Installation, launch, Huawei product availability for a real tester, purchase, acknowledgement, restore, renewal, cancellation, expiration, refund and closed-app notification delivery have not run. A connected, authorized HarmonyOS device and Huawei sandbox tester account are required. Draft catalog records are not evidence of device-visible availability.

Synthetic events sent directly to RevenueCat prove transport and mapping behavior only. They do not establish the Huawei receipt-to-RevenueCat-to-device flow. Real order and payment records must still be independently read after device tests.

Public repository: https://github.com/Createitv/purchases-harmonyos. No RevenueCat upstream issue/PR or OHPM publication has been performed. See [test-lab.md](test-lab.md) for installation and pairing instructions.

## Evidence files

- `verification/test-lab-tests.log` (129 tests)
- `verification/test-lab-signed-build.log`
- `verification/https-sandbox-check.json`
- `verification/huawei-live-auth-probe.json`
- `verification/revenuecat-live-purchase-probe.json`
- `verification/revenuecat-live-subscription-probe.json`
- `verification/node25-tests.log` (earlier 116-test baseline)
- `verification/node22-tests.log`
- `verification/native-build.log`
- `verification/npm-audit.json`
- `verification/live-check.json`
- `verification/packaged-bridge-smoke.log`
- `verification/artifact-manifest.json`

Build artifacts are under `artifacts/`. That directory and local dependencies are excluded from Git.
