# Distribution channels

This repository contains two packages with different consumers.

| Package | Primary registry | Purpose |
| --- | --- | --- |
| HarmonyOS client HAR (`purchases/`) | [OHPM](https://ohpm.openharmony.cn/) | Native ArkTS/HarmonyOS application dependencies |
| Node.js bridge (`server/`) | [npm](https://www.npmjs.com/) | Backend verification and RevenueCat integration |
| Source, issues, release downloads | [GitHub](https://github.com/Createitv/purchases-harmonyos) | Development, review, examples, and versioned artifacts |

The HAR is the main developer-facing SDK. Publishing only to npm would not make it a native OHPM dependency. The bridge is a server library; a registry package does not deploy or operate a shared payment backend for its users.

## OHPM preparation

The [official publishing guide](https://ohpm.openharmony.cn/#/cn/help/createandpublish) requires an account with the required authentication setup, a complete `oh-package.json5`, and nonempty `README.md`, `CHANGELOG.md`, and `LICENSE` files in the library module. Build the HAR and inspect its contents before publication.

The current `@community` scope is a placeholder. Select a package name in a namespace you own and update the library metadata, sample imports, dependencies, and documentation consistently. Keep the unofficial community status clear. A name such as `@your-scope/purchases-harmonyos` is an illustration, not an available or registered package.

The official workflow configures the account's publish identifier and registry before running `ohpm publish <path-to-HAR>`. Keep the publish identifier out of source control. A successful submission creates a review request; package availability must be confirmed after approval in the registry.

## npm preparation

The [official scoped-public-package guide](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages) describes account/scope requirements and public publishing with `npm publish --access public`. Follow npm's current authentication and 2FA requirements.

`server/package.json` currently has `"private": true` to prevent accidental publication. Before an authorized release, choose an owned scope, remove that guard from the server package, inspect the tarball, verify an isolated consumer installation, and publish from `server/`. Keep the workspace root private.

Do not publish Huawei private keys, RevenueCat secret keys, account-binding secrets, application session tokens, receipts, databases, signing profiles, or local configuration.

## Suggested release order

1. Keep GitHub as the public development repository and provide a clearly labeled preview release when ready.
2. Complete real Huawei sandbox purchase, renewal, cancellation, acknowledgement, refund, and RevenueCat entitlement readback checks.
3. Confirm the external-provider approach with RevenueCat and resolve package ownership/naming.
4. Publish the bridge on npm and submit the HAR to OHPM using your authenticated accounts.
5. Independently confirm registry visibility, install the published versions in clean consumer projects, and document the exact tested versions.

No registry package has been published by this project. GitHub visibility and passing CI do not establish OHPM approval or production payment readiness.
