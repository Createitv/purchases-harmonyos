# Draft: Community HarmonyOS / ArkTS SDK and Huawei IAP bridge

Status: local proposal only. Not submitted to RevenueCat. No official endorsement.

I would like to contribute a community HarmonyOS SDK for native ArkTS applications. The prototype uses Huawei's HarmonyOS IAP Kit for purchases and a server-side integration with RevenueCat's External Purchases API.

The implementation currently includes non-consumable products and auto-renewable subscriptions, authenticated account binding, paginated restore, acknowledgement after durable verified delivery, signed Huawei current-status queries, external purchase/payment reporting, notification processing and reconciliation. It includes an ArkUI sample that consumes a packaged HAR and automated tests with temporary X.509 chains and real ES256 signatures.

This is an external-provider bridge, not a native Huawei store integration in RevenueCat's backend. It does not provide API parity with the existing official SDKs, RevenueCat Paywalls, Offerings, Customer Center, anonymous user migration, or consumable products.

Before proposing an upstream repository or PR, could the SDK team clarify:

1. Is Huawei HarmonyOS IAP an acceptable use of the External Purchases API? Are there additional product, lifecycle or billing constraints?
2. Would RevenueCat consider hosting a community ArkTS SDK, or prefer a separately maintained integration?
3. What API shape, backend contracts, packaging, licensing and CI/device test requirements would you expect?
4. Is there a preferred way to map Huawei subscription group generations, product changes, payments, refunds and account ownership?
5. Would you prefer an integration guide first, followed by a minimal SDK after the bridge is validated with real sandbox transactions?

Local validation and limitations are recorded in `docs/test-report.md`. Real Huawei sandbox purchase/renewal/refund and RevenueCat production interoperability have not yet been validated. No production-readiness claim is intended.

Contribution guidance checked: https://github.com/RevenueCat/purchases-android/blob/main/CONTRIBUTING.md
