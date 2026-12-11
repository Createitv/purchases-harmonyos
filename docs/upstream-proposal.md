# Draft support submission: HarmonyOS / ArkTS community SDK

**Not sent.** Device restore regression verification and the remaining real Huawei subscription/refund lifecycle checks must pass before submitting a readiness claim. Follow the [official submission route and evidence checklist](upstream-requirements.md).

## Subject

Community HarmonyOS / ArkTS SDK: Huawei IAP through External Purchases API

## Message draft

Hi RevenueCat team,

I am building native HarmonyOS apps and would like to contribute a maintained ArkTS community SDK that lets developers connect Huawei IAP to RevenueCat through the External Purchases API.

The source is public and in English: https://github.com/Createitv/purchases-harmonyos. It includes a packaged HAR, an ArkUI test app, a Node.js verification bridge, automated tests and reproducible setup instructions.

I realize HarmonyOS is a smaller ecosystem and your team may not have a compatible device available. I am preparing a short English walkthrough showing the actual device, Huawei sandbox checkout, server verification, acknowledgement, RevenueCat customer readback, restore and notification handling. Password entry and private keys are omitted. The test report distinguishes real device transactions from simulated tests and synthetic events sent directly to RevenueCat.

A physical-device non-consumable sandbox purchase has already completed the full Huawei verification → durable delivery → RevenueCat synchronization → device acknowledgement flow. Independent RevenueCat API and dashboard readbacks show the mapped lifetime entitlement. A real Huawei purchase notification was received and processed, and a dashboard-issued RevenueCat TEST event returned HTTP 200 with Authorization and HMAC validation. Current detailed evidence is in [the validation report](https://github.com/Createitv/purchases-harmonyos/blob/main/docs/test-report.md).

This is an external-provider bridge, rather than a native Huawei store integration in RevenueCat's backend. The initial scope is non-consumables and auto-renewable subscriptions, with authenticated account binding, paginated restore, signed current-status verification, deduplicated payment/refund reporting, durable notifications and reconciliation. It does not claim official SDK API parity, Offerings, RevenueCat Paywalls, Customer Center, anonymous-account migration or consumables.

Before proposing a repository transfer or an upstream PR, could you advise whether Huawei HarmonyOS IAP is an appropriate use of the External Purchases API, and whether you would prefer a separately maintained community SDK, a documentation contribution, or another integration route? I would also appreciate any requirements concerning the API shape, packaging, lifecycle/account mappings and device-test evidence.

I can maintain the HarmonyOS implementation, run follow-up tests on hardware and adapt the contribution to your review feedback. I would like to keep the work easy to assess without creating a device-support burden for your team.

Thank you for taking a look.

## Materials to attach after the submission gate passes

- The exact source commit and successful Node 22/24 CI run.
- HAR checksum and minimal sample instructions; no private signing profiles or signed device-restricted HAPs.
- The final English walkthrough video and its chapter list.
- A concise matrix of physical-device purchase, restore, subscription lifecycle, refund, webhook and retry results, including any documented exclusions.

The final message must be updated to the completed test scope before it is sent. Do not use the draft's wording to imply that untested lifecycle scenarios passed.
