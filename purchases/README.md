# HarmonyOS Purchases SDK

Unofficial community preview **0.1.0** for Huawei IAP Kit with a RevenueCat external purchases bridge. This package is not maintained or endorsed by RevenueCat.

## Installation

Build a HAR from the [source repository](https://github.com/Createitv/purchases-harmonyos) with `npm run build:har`, then add it as a local file dependency:

```json
{
  "dependencies": {
    "@community/purchases-harmonyos": "file:../purchases-harmonyos-0.1.0.har"
  }
}
```

The package is not published to OHPM yet. `@community` is the current development placeholder scope.

## Usage

Declare `ohos.permission.INTERNET` in your application and initialize after signing in:

```typescript
import { Purchases, HuaweiStore, BridgeBackend, ProductType } from '@community/purchases-harmonyos';

const sdk = new Purchases(
    new HuaweiStore(context),
    new BridgeBackend('https://your-bridge.example', async () => applicationSession.accessToken)
);
await sdk.configure();
const products = await sdk.getProducts([
    { id: 'premium.monthly', type: ProductType.AUTO_RENEWABLE }
]);
const result = await sdk.purchaseProduct(products[0]);
const hasPremium = Purchases.hasActiveEntitlement(result.customerInfo, 'premium');
```

Supply your `UIAbilityContext`, authenticated application session, and deployed verification bridge. Provider secret keys belong exclusively on the server.

## Supported behavior

Non-consumables, auto-renewable subscriptions, product queries, verified purchases, restore, acknowledgement recovery, entitlement listeners, and Huawei subscription management. Identity comes from your authenticated bridge; anonymous purchases and automatic account transfer are unsupported.

Compilation has been verified with HarmonyOS 6.1.1(24). Real Huawei sandbox payments and actual RevenueCat entitlement synchronization remain unverified. See the repository's [integration guide](https://github.com/Createitv/purchases-harmonyos/blob/main/docs/integration.md) and [validation report](https://github.com/Createitv/purchases-harmonyos/blob/main/docs/test-report.md).

MIT License.
