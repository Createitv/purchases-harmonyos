# Integration and deployment

## Purchase flow

1. The host application signs in to its own backend and obtains an application session token.
2. The SDK requests `/v1/session`. The bridge authenticates the token and returns a stable customer ID and HMAC account binding.
3. Huawei IAP receives the binding during purchase. The SDK sends the complete `purchaseData` to the bridge.
4. The bridge verifies the receipt signature, certificate chain, IAP purpose, application, environment, product, and account binding. It queries Huawei's current order/subscription status and verifies the response signature.
5. The bridge persists delivery and retry records, reports the current status and payments to RevenueCat, and reads entitlements.
6. Only after a successful bridge response does the SDK call Huawei `finishPurchase`. If acknowledgement fails, retry with `restorePurchases()`.

`finishStatus=1` means delivered; `2` means undelivered. Cancelling renewal preserves access through the current valid period. Expired, revoked, and billing-retry states do not grant access under this preview's policy.

## Huawei configuration

- Create your HarmonyOS application. Keep the App ID, package name, signing certificate, and test application consistent.
- Enable IAP and create non-consumable products or auto-renewable subscriptions. Match the product IDs in `config/products.example.json` and the sample configuration.
- Prepare the IAP server ES256 private key, Key ID, and Issuer ID.
- Obtain **Huawei CBG Root CA G2** from Huawei's official trust source and pin it as a server-side PEM file. Never use a root supplied by a client receipt as a trust anchor.
- Convert a DER root if necessary: `openssl x509 -inform DER -in RootCaG2Ecdsa.cer -out huawei-root.pem`.
- Use separate configuration, databases, and RevenueCat projects for sandbox and production. Different providers within one project do not isolate that project's customer entitlements. Use `NORMAL` for production and `SANDBOX` for sandbox.
- Configure Huawei server notifications to reach HTTPS `/v1/huawei/notifications`. This endpoint verifies Huawei signatures rather than application session tokens.

## RevenueCat configuration

Create an `External Billing Provider / Other payment provider` in your project. Obtain its **app-specific Secret API Key** and Public API Key. The secret must belong to that external provider configuration.

Configure RevenueCat products using the actual Huawei product IDs and associate them with your entitlements, such as `premium`. The SDK obtains displayed prices directly from Huawei IAP. It does not implement RevenueCat Offerings or Paywalls.

The External Purchases API is in beta. RevenueCat has not officially approved this project's Huawei IAP integration. Before a production release, validate entitlements, renewals, refunds, payment reports, and cross-platform identity mappings in your own project and confirm suitability with RevenueCat.

## Running the bridge

The root `.env.example` lists configuration variables. Inject real values through your deployment environment or secret manager. The reference runner does not automatically load `.env`.

`HUAWEI_PRODUCTS_FILE` points to a product catalog JSON file. `ACCOUNT_BINDING_SECRET_FILE` contains at least 32 random bytes. Preserve this secret: replacing it arbitrarily breaks account binding for historical purchases.

`AUTHENTICATOR_MODULE` is an absolute path to an ESM module exporting:

```javascript
export async function authenticate(request) {
    const session = await yourExistingAuthService.verifyRequest(request);
    if (!session || session.expired) throw new Error('Unauthorized');
    return session.stableUserID;
}
```

Connect `yourExistingAuthService` to your actual authentication implementation. Do not treat an Authorization header as a customer ID or trust a client-supplied customer ID. The server will not start without an authenticator.

```sh
npm ci
npm run serve
```

The server listens on `127.0.0.1:8787` by default. Place it behind your HTTPS reverse proxy with request-size and rate limits. Set `DATABASE_PATH` to a private directory on a persistent volume. The database is restricted to its file owner; configure backups and retention separately.

The reference runner processes notifications and reconciles up to 100 delivery records every minute. It targets a **single process**. Larger deployments need fair pagination and monitoring of pending notifications and reconciliation failures. Multiple processes or replicas require a shared transactional database, ownership locks, per-subscription ordering, and a durable outbox designed for concurrent workers.

## HTTP contract

| Request | Authentication | Result |
| --- | --- | --- |
| `GET /v1/session` | Application session | `appUserID`, `accountBinding`, `environment`, `applicationID` |
| `GET /v1/customer` | Application session | Normalized `CustomerInfo` |
| `POST /v1/receipts` | Application session | Accepts only `{ "receipt": "complete purchaseData" }`; returns entitlements and acknowledgement parameters |
| `POST /v1/huawei/notifications` | Huawei JWS signature | Acknowledges after persisting the notification; background processing queries current status |

Responses disable caching. Unauthenticated requests return 401, malformed requests 400, unsupported methods 405, and incomplete verification/delivery 503. A 503 does not mean the purchase failed: prompt the customer to restore purchases. The bridge returns acknowledgement parameters only after persistence and synchronization succeed.

## SDK API

- `configure()`: obtain the authenticated identity and fresh entitlements. Failure clears the previous identity.
- `getProducts(requests)`: query 1–100 products. Missing products or partial failures produce an error.
- `purchaseProduct(product)`: purchase, verify, deliver, and acknowledge. User cancellation returns `PURCHASE_CANCELLED`.
- `restorePurchases()`: query all historical pages for both supported types. Process valid receipts and return `RESTORE_INCOMPLETE` if any step fails. Repeated calls are supported.
- `getCustomerInfo()`: read RevenueCat entitlements online. Network failure never grants offline access.
- `showManageSubscriptions(groupID)`: open Huawei subscription management.
- `addCustomerInfoUpdateListener` / `removeCustomerInfoUpdateListener`: synchronous callbacks for UI updates.
- `logOut()`: clear SDK identity and listeners. The host must also revoke or replace its session.
- `Purchases.hasActiveEntitlement(info, identifier)`: check both active status and expiration.

Each SDK instance allows one asynchronous operation at a time. Duplicate actions and account switching during a purchase return `OPERATION_IN_PROGRESS`. `DELIVERY_PENDING` means verification succeeded but Huawei acknowledgement failed. Recover through restore rather than asking the customer to purchase again.

## Current limitations

- No complete API parity with official SDKs. Consumables, non-renewing subscriptions, signed offers, quantity purchases, account transfers, and UI packages are unsupported.
- Revenue reporting covers current and recent orders returned by Huawei. Full historical billing backfill is not implemented. Reconcile RevenueCat reports with Huawei statements.
- Verified refunds are reported as full-order refunds. Partial refunds are unsupported.
- Deployers manage pinned trust anchors. Automatic CRL/OCSP checking and root rotation services are not implemented.
- A real physical-device sandbox non-consumable purchase and RevenueCat readback passed. Remaining lifecycle scenarios and production acceptance are incomplete; consult the current test report.

## Incoming RevenueCat webhooks

Set `REVENUECAT_APP_ID` and `REVENUECAT_WEBHOOK_AUTHORIZATION_FILE` to enable `/v1/revenuecat/notifications`. The authorization file contains the exact header value configured in RevenueCat (for example, `Bearer <random-secret>`). Enable HMAC signing in the dashboard and set `REVENUECAT_WEBHOOK_SIGNING_SECRET_FILE` to the generated secret for signature verification and five-minute replay tolerance. Keep both files private and outside source control.

Filter the dashboard integration to the intended app and environment. Non-TEST events with another scope are rejected. Dashboard TEST events are authenticated and acknowledged without changing customer state. Normal events are stored before HTTP 200, deduplicated by event ID and processed by a background worker that reads current RevenueCat customer data. Failed reads remain durably queued with backoff across restarts. Transfer/alias references are read without merging or moving local Huawei purchase ownership. The app's entitlement endpoint continues to read RevenueCat directly; webhook observations are not an offline grant cache.

The sandbox admin notification endpoint reports received/pending counts for operational verification. Do not confuse a successful dashboard TEST delivery with a real store lifecycle event.
