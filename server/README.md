# HarmonyOS purchases bridge

Unofficial reference implementation, Node.js 22.13+.

Exports `HuaweiJWSVerifier`, `HuaweiAPI`, `HuaweiPurchaseVerifier`, `RevenueCatClient`,
`DeliveryLedger`, and `PurchasesBridge`. See `../docs/integration.md` for authentication,
trust root provisioning, products/entitlements, durable storage and background reconciliation.
This library has no unauthenticated default server. Supply your application's real authenticator.

The SQLite adapter and serialized query/report pipeline target a **single process**.
Multiple workers need shared transactional ownership, per-subscription serialization,
and an outbox implementation designed for concurrent workers.
