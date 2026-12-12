# RevenueCat community review submission

Submitted on December 12, 2026 through RevenueCat’s official Support form. Independently verified in the support ticket list and detail page:

- Ticket [#91253](https://app.revenuecat.com/settings/support/tickets/91253): **Waiting on support**.
- The stored message matches the submitted English text and includes the public video link.
- Submitted implementation: `5156034795c42a76fdfdc461f0bda2aad113441e`.
- [CI passed on Node 22 and 24](https://github.com/Createitv/purchases-harmonyos/actions/runs/48928658500): 141 tests, zero failures/skips.
- [Public review release](https://github.com/Createitv/purchases-harmonyos/releases/tag/v0.1.0-community.1): HAR, unsigned HAP, 2:34 English video, chapter list and checksums. Public video download and SHA-256 were independently verified.

Official feedback and acceptance are pending. The ticket may require the submitting RevenueCat account to view it. See [submission evidence](verification/revenuecat-submission.json) and [the contribution route](upstream-requirements.md).

## Submitted message

Community HarmonyOS / ArkTS SDK contribution: Huawei IAP through External Purchases API

Hi RevenueCat team,

I build native HarmonyOS apps and would like to contribute a maintained ArkTS community SDK connecting Huawei IAP to RevenueCat through the External Purchases API. Before proposing an upstream PR or repository transfer, I would appreciate your guidance on the appropriate integration and contribution route.

I know HarmonyOS is a smaller ecosystem and your team may not have a compatible device. To make the proposal easier to assess, I prepared a 2:34 English walkthrough using actual hardware captures and RevenueCat dashboard readbacks. Payment-password entry and private provider/signing data are omitted. I can run follow-up tests on hardware and maintain the implementation if this would be useful.

Source and English setup documentation:
https://github.com/Createitv/purchases-harmonyos
Review release, HAR, unsigned sample, video and SHA-256 checksums:
https://github.com/Createitv/purchases-harmonyos/releases/tag/v0.1.0-community.1
Video:
https://github.com/Createitv/purchases-harmonyos/releases/download/v0.1.0-community.1/harmonyos-revenuecat-review.mp4
Validation report:
https://github.com/Createitv/purchases-harmonyos/blob/5156034795c42a76fdfdc461f0bda2aad113441e/docs/test-report.md
CI for 5156034795c42a76fdfdc461f0bda2aad113441e:
https://github.com/Createitv/purchases-harmonyos/actions/runs/48928658500

Recorded validation:
- 141 automated tests pass on Node 22 and 24, with zero failures or skipped tests.
- Real Huawei sandbox lifetime purchase, acknowledgement, restore and refund.
- Real monthly purchase, restore, automatic renewal, cancellation and expiration. Renewal and expiration synchronized while the app was force-stopped.
- Real RevenueCat INITIAL_PURCHASE, RENEWAL, CANCELLATION and EXPIRATION callbacks processed, plus Authorization/HMAC verification and durable deduplication.
- Refunded/expired receipt replay, cross-account ownership rejection, native checkout cancellation and controlled dedicated-backend outage/retry.

The real-device checks exposed a sandbox-calendar issue: Huawei may mark a subscription expired while retaining a future virtual-calendar expiry. The bridge now bounds inactive periods to the authoritative observation time; four repeated deliveries and independent readbacks remained inactive after the fix.

For clarity, the annual product was fetched but not separately purchased. Billing retry/recovery and subscription refunds have automated/provider transport coverage, not real Huawei lifecycle evidence. This is a community preview, not an official SDK or production-readiness certification. It does not provide Offerings, Paywalls, Customer Center, consumables or anonymous-account merging.

Could you confirm whether Huawei HarmonyOS IAP is an appropriate use of the External Purchases API, and whether a separately maintained community SDK, a documentation contribution, or another route would be most helpful? Any additional API, packaging, lifecycle or acceptance requirements would be welcome. I am happy to adapt the work to your feedback without creating a device-support burden for your team.

Thank you for taking a look.
