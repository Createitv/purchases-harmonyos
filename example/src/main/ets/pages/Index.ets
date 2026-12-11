import { common } from '@kit.AbilityKit';
import { Purchases, BridgeBackend, HuaweiStore, ProductType, StoreProduct } from '@community/purchases-harmonyos';
import { BRIDGE_ORIGIN, MONTHLY_PRODUCT, LIFETIME_PRODUCT, SUBSCRIPTION_GROUP, accessToken } from '../Config';

@Entry
@Component
struct Index {
    @State status: string = 'Community SDK sample. Configure your sandbox bridge and application session in Config.ets.';
    @State ready: boolean = false;
    @State busy: boolean = false;
    @State products: StoreProduct[] = [];
    private sdk: Purchases | null = null;

    private async connect(): Promise<void> {
        this.busy = true;
        this.ready = false;
        try {
            const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const sdk = new Purchases(new HuaweiStore(context), new BridgeBackend(BRIDGE_ORIGIN, accessToken));
            const info = await sdk.configure();
            this.sdk = sdk;
            this.products = await sdk.getProducts([
                { id: MONTHLY_PRODUCT, type: ProductType.AUTO_RENEWABLE },
                { id: LIFETIME_PRODUCT, type: ProductType.NON_CONSUMABLE }
            ]);
            this.ready = true;
            this.status = `Signed in: ${info.appUserID}`;
        } catch (failure) { this.status = (failure as Error).message; }
        finally { this.busy = false; }
    }
    private async buy(product: StoreProduct): Promise<void> {
        if (!this.sdk) { return; }
        this.busy = true;
        try {
            const result = await this.sdk.purchaseProduct(product);
            this.status = `Purchase verified. Premium access: ${Purchases.hasActiveEntitlement(result.customerInfo, 'premium')}`;
        } catch (failure) { this.status = (failure as Error).message; }
        finally { this.busy = false; }
    }
    private async restore(): Promise<void> {
        if (!this.sdk) { return; }
        this.busy = true;
        try {
            const result = await this.sdk.restorePurchases();
            this.status = `Restore complete: ${result.restoredCount} receipts. Premium access: ${Purchases.hasActiveEntitlement(result.customerInfo, 'premium')}`;
        } catch (failure) { this.status = (failure as Error).message; }
        finally { this.busy = false; }
    }
    private async manage(): Promise<void> {
        if (!this.sdk) { return; }
        this.busy = true;
        try { await this.sdk.showManageSubscriptions(SUBSCRIPTION_GROUP); }
        catch (failure) { this.status = (failure as Error).message; }
        finally { this.busy = false; }
    }
    build() {
        Column({ space: 20 }) {
            Text('HarmonyOS Purchases').fontSize(26).fontWeight(FontWeight.Bold)
            Text('Unofficial RevenueCat bridge · Sandbox demo').fontSize(14)
            Text(this.status).fontSize(16).width('100%')
            Button('Connect and load products').enabled(!this.busy).onClick(() => { this.connect(); })
            ForEach(this.products, (product: StoreProduct) => {
                Button(`${product.title} · ${product.priceString}`).enabled(this.ready && !this.busy)
                    .onClick(() => { this.buy(product); })
            }, (product: StoreProduct): string => product.id)
            Button('Restore purchases').enabled(this.ready && !this.busy).onClick(() => { this.restore(); })
            Button('Manage subscriptions').enabled(this.ready && !this.busy).onClick(() => { this.manage(); })
        }.padding(28).width('100%').height('100%').justifyContent(FlexAlign.Center)
    }
}
