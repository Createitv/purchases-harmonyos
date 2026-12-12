# RevenueCat review preparation

Checked 2026-12-12. This is a community implementation; no RevenueCat maintainer has accepted it or issued HarmonyOS-specific acceptance criteria.

## Official submission route

RevenueCat's current Android feature-request template explicitly directs feature requests to [RevenueCat Support](https://app.revenuecat.com/settings/support), rather than GitHub issues. Follow that route to ask the SDK team whether an ArkTS community integration is appropriate before proposing a new upstream repository or a cross-platform PR.

The Android contribution guide asks contributors to search existing issues, read the documentation, discuss a proposed feature, follow project style, add tests, and explain the implementation and results. Its requirement that SDK bugs reproduce on a physical device is relevant to the evidence supplied here; Android-specific build steps do not certify an ArkTS implementation.

Sources:

- [Feature request template](https://github.com/RevenueCat/purchases-android/blob/main/.github/ISSUE_TEMPLATE/feature_request.md)
- [Contribution guide](https://github.com/RevenueCat/purchases-android/blob/main/CONTRIBUTING.md)
- [Webhook security and processing](https://www.revenuecat.com/docs/integrations/webhooks)
- [External Purchases API](https://www.revenuecat.com/docs/web/external-stores/external-purchases-api/overview)

## Evidence to include

- Public English source, MIT license, packaged HAR, minimal ArkUI tester and reproducible build instructions.
- CI results tied to the submitted commit, plus physical-device runtime results tied to the signed artifact hash.
- A short English walkthrough with the actual Huawei sandbox purchase, bridge verification, acknowledgement, RevenueCat customer readback, restore and notification delivery. Omit password entry and all provider/signing secrets.
- Separate evidence for native Huawei lifecycle events, RevenueCat dashboard TEST events, and synthetic transport probes. A TEST event proves endpoint delivery and authentication, not a real subscription renewal.
- Explicit support boundaries: External Billing Provider bridge, supported product types, backend requirement, account ownership policy, no official SDK API parity, no Offerings/Paywalls/Customer Center integration.
- Maintenance and device-testing offer. Do not assume reviewers have HarmonyOS hardware or ask them to grant production credentials to evaluate the proposal.

## Submission gate

Do not describe a pending, skipped, synthetic or failed device scenario as a passing end-to-end test. Keep each physical-device result tied to its installed artifact and server revision, and preserve the coverage limitations in the validation report. Ask RevenueCat to confirm the supported integration route and any additional requirements; passing local tests cannot guarantee acceptance or official Huawei store support.
