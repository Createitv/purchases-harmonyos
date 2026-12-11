# Validation report — 2026-12-11

The community preview completed local automated and native compilation checks. **Real Huawei sandbox payments, real RevenueCat entitlement synchronization, device installation, and production readiness remain unverified.**

## Executed checks

| Check | Recorded result | Scope |
| --- | --- | --- |
| Strict TypeScript compilation | Passed | SDK core types and declaration output |
| Automated tests (Node 25.8.1) | **116 / 116 passed; 0 failed, 0 skipped** | Core, native adapters, cryptography, bridge, configuration, and HTTP integration |
| Compatibility tests (Node 22.22.1) | **116 / 116 passed; 0 failed, 0 skipped** | Same suite, including Node SQLite and standalone server startup |
| Implementation coverage | Lines **99.12%**, branches **90.23%**, functions **100%** | Loaded core/native/server implementations; not physical-device or store coverage |
| Dependency audit | **0 known vulnerabilities** | npm audit database at execution time; not a security certification |
| Native HAR build | **BUILD SUCCESSFUL** | DevEco / HarmonyOS 6.1.1(24), ArkTS compilation and HAR packaging |
| HAR consumer build | **BUILD SUCCESSFUL** | Sample installs the packaged HAR and compiles an unsigned HAP |
| Bridge package consumer | Passed | An isolated temporary project installs the tarball, loads all public exports on Node 22, and opens SQLite |
| Bridge startup | Passed | Temporary file configuration, real loopback HTTP server, valid/invalid authentication |
| SDK HTTP flow | Passed | Real local socket; simulated Huawei/RevenueCat responses with real JWS signatures |
| Real-service check script | **BLOCKED, exit code 2** | No independent sandbox bridge URL or application token configured; no real store/RevenueCat writes |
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

Build output also contains a deprecated legacy price-field fallback and a sample `loadContent` exception-handling warning. Both HAR and HAP compilation succeeded. The HAP is unsigned; physical-device installation or launch has not been established.

The source directory contains non-ASCII characters, so scripts compile in an isolated ASCII-only temporary directory. This project has its own configuration and does not reuse another application's production settings.

## Pending real-service validation

1. Configure an independent Huawei test application: App ID, package name, signing, available products, sandbox account, and IAP server credentials.
2. Configure an independent RevenueCat External Billing Provider with dedicated keys, products, and entitlement mappings.
3. Integrate real application authentication into an HTTPS deployment with durable bridge storage and notification/reconciliation workers.
4. Install on a physical device and test purchase, acknowledgement, restore, renewal, cancellation, expiration, refunds, and notifications while the app is closed.
5. Independently read Huawei orders, RevenueCat entitlements, and payment records; retain redacted evidence.
6. Confirm the external-provider integration route and contribution requirements with RevenueCat.

Public repository: https://github.com/Createitv/purchases-harmonyos. No RevenueCat upstream issue/PR, OHPM publication, or payment-service deployment has been performed.

## Evidence files

- `verification/node25-tests.log`
- `verification/node22-tests.log`
- `verification/native-build.log`
- `verification/npm-audit.json`
- `verification/live-check.json`
- `verification/packaged-bridge-smoke.log`
- `verification/artifact-manifest.json`

Build artifacts are under `artifacts/`. That directory and local dependencies are excluded from Git.
