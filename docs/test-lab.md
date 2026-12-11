# Sandbox test lab

The `example/` module is an interactive English test app. It pairs with a dedicated sandbox backend, checks the installed package and Huawei sandbox, retrieves real store products, and exercises purchase, acknowledgement, restore, subscription management, entitlement refresh, and server reconciliation.

## Authentication and deployment

Use `npm run serve:sandbox` with the variables in `.env.example`. This optional authentication system is deliberately restricted to `SANDBOX`; production applications must supply their own authenticator. Customers use the `sdk-test:<name>` namespace. The admin token stays on the server and the maintainer's computer. The app receives only a single-use pairing code and a revocable session lasting up to 24 hours.

`scripts/deploy-sandbox.mjs --config /private/deployment.json` prints the proposed Kubernetes resources. Add `--apply` to deploy. It verifies the expected cluster and namespace and refuses to overwrite resources belonging to another project. It creates one API instance, a reverse proxy, HTTPS ingress, a 1 GiB persistent volume, and private runtime secrets. SQLite requires the single-instance configuration. Storage, compute and ingress use the configured cloud account.

The private deployment JSON contains `name`, `namespace`, `clusterServer`, `kubeconfig`, `hostname`, optional `tlsSecretName`, `environment: "SANDBOX"`, `applicationID`, `packageName`, `keyID`, `issuerID`, `subscriptionGroup`, `products`, and absolute file paths: `privateKeyFile`, `trustedRootFile`, `bindingSecretFile`, `adminTokenFile`, `revenueCatSecretFile`, `revenueCatPublicFile`. Products use the SDK format, for example `{ "id": "premium.monthly", "type": 2 }`. Set `iapCredentialsVerified: true` only after testing the configured app's real server credentials; it defaults to false and blocks test-app purchases.

Configure the Huawei sandbox notification URL as `https://<host>/v1/huawei/notifications`. The worker verifies signed notifications and re-queries current Huawei status. `/health/ready` checks local persistence availability; it does not prove that provider services or payment flows work.

## Build and pair a device

Keep a private build configuration outside the repository, with file mode 0600:

```json
{
  "applicationID": "YOUR_HUAWEI_APP_ID",
  "origin": "https://your-sandbox-bridge.example",
  "signing": {
    "name": "sdkSandbox",
    "type": "HarmonyOS",
    "material": {
      "certpath": "/private/debug.cer",
      "profile": "/private/debug.p7b",
      "storeFile": "/private/debug.p12",
      "keyAlias": "YOUR_ALIAS",
      "keyPassword": "YOUR_PRIVATE_VALUE",
      "storePassword": "YOUR_PRIVATE_VALUE",
      "signAlg": "SHA256withECDSA"
    }
  }
}
```

The provisioning profile must match `org.community.purchases.demo` and include the test device. Sign only the disposable ASCII build copy:

```sh
HARMONY_SANDBOX_BUILD_CONFIG=/private/native-build.json npm run build:example
hdc install artifacts/purchases-example-sandbox-signed.hap
hdc shell aa start -b org.community.purchases.demo -a EntryAbility
```

Create a private pairing-client JSON containing `origin` and `adminToken`, then run:

```sh
npm run pair:device -- --config /private/client-admin.json \
  --customer sdk-test:alice --out /private/alice-pairing.json
```

The command saves the code in a new 0600 file and does not print it. Codes expire after ten minutes and can be exchanged only once. Open that file privately, enter the origin and code in the app, then select **Run connection checks**. The signed build already includes its HTTPS origin. No provider key, admin token, or permanent tester credential is built into the HAP. Sign out to revoke the session before switching testers.

## Device acceptance

Record actual outcomes, order IDs and redacted screenshots privately. Never commit raw receipts, tokens, signing profiles, certificates containing device IDs, or key stores.

1. Sign into a Huawei sandbox tester account on an authorized physical device. Confirm all connection checks pass and all expected prices are returned by Huawei.
2. Complete a non-consumable sandbox purchase. Verify Huawei current status, bridge persistence, RevenueCat entitlement readback, and device acknowledgement. Kill and reopen the app and restore.
3. Purchase a subscription, observe sandbox renewal, cancel automatic renewal, and verify access persists through the current period. Confirm expiry removes access.
4. Exercise refunds, recovery after network failure, duplicate delivery, restore, account switching, and attempts to restore an order owned by another test customer.
5. Close the app, generate a real Huawei event, and verify receipt and reconciliation on the server followed by independent RevenueCat readback.

Compilation, simulated API tests, and synthetic events sent directly to RevenueCat cannot replace these checks. Check current results in `test-report.md` before describing this SDK as usable for live payments.
