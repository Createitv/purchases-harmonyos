import { common, bundleManager } from '@kit.AbilityKit';
import { iap } from '@kit.IAPKit';
import { Purchases, BridgeBackend, HuaweiStore, StoreProduct, CustomerInfo } from '@community/purchases-harmonyos';
import { BRIDGE_ORIGIN } from '../Config';
import { SandboxSession, SandboxConfig } from '../SandboxSession';

@Entry
@Component
struct Index {
    @State origin: string = BRIDGE_ORIGIN === 'https://your-bridge.example' ? '' : BRIDGE_ORIGIN;
    @State pairingCode: string = '';
    @State status: string = 'Pair this device with the dedicated sandbox backend.';
    @State signedIn: boolean = false;
    @State backendConnected: boolean = false;
    @State ready: boolean = false;
    @State busy: boolean = false;
    @State premium: boolean = false;
    @State customer: string = '';
    @State checks: string[] = [];
    @State products: StoreProduct[] = [];
    private session: SandboxSession = new SandboxSession();
    private sdk: Purchases | null = null;
    private config: SandboxConfig | null = null;

    aboutToAppear(): void { this.loadSession(); }
    private async loadSession(): Promise<void> {
        this.busy = true;
        try {
            await this.session.load(this.getUIContext().getHostContext() as common.UIAbilityContext);
            if (this.session.origin) { this.origin = this.session.origin; }
            this.signedIn = this.session.hasSession(); this.customer = this.session.appUserID;
            if (this.signedIn) { this.status = 'Saved session loaded. Run connection checks before purchasing.'; }
        } catch (failure) { this.status = (failure as Error).message; }
        finally { this.busy = false; }
    }
    private record(message: string): void { this.checks = [message, ...this.checks].slice(0, 16); }
    private async pair(): Promise<void> {
        this.busy = true; this.ready = false; this.backendConnected = false; this.sdk = null; this.config = null; this.products = [];
        try {
            await this.session.pair(this.origin, this.pairingCode);
            this.pairingCode = ''; this.signedIn = true; this.customer = this.session.appUserID;
            this.origin = this.session.origin; this.status = 'Device paired. Run connection checks.';
            this.record('PASS: one-time pairing and authenticated session');
        } catch (failure) { this.status = (failure as Error).message; this.record('FAIL: pairing'); }
        finally { this.busy = false; }
    }
    private update(info: CustomerInfo): void {
        this.premium = Purchases.hasActiveEntitlement(info, this.config?.entitlement ?? 'premium');
        this.customer = info.appUserID;
    }
    private async connect(): Promise<void> {
        this.busy = true; this.ready = false; this.backendConnected = false; this.products = []; this.sdk = null; this.config = null;
        let stage = 'Backend configuration';
        try {
            const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
            const config = await this.session.config(); this.config = config;
            this.record(`PASS: backend SANDBOX configuration (${config.applicationID})`);
            stage = 'Installed application identity';
            const bundle = await bundleManager.getBundleInfoForSelf(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT);
            if (bundle.name !== config.packageName) { throw new Error('Installed bundle does not match the Huawei application configured on the server.'); }
            this.record(`PASS: application package (${bundle.name})`);
            stage = 'RevenueCat access and authenticated identity';
            const sdk = new Purchases(new HuaweiStore(context), new BridgeBackend(this.session.origin, (): Promise<string> => this.session.accessToken()));
            this.update(await sdk.configure()); this.sdk = sdk; this.backendConnected = true;
            this.record('PASS: authenticated backend and live RevenueCat entitlement read');
            stage = 'Huawei IAP environment';
            await iap.queryEnvironmentStatus(context);
            if (!await iap.isSandboxActivated(context)) { throw new Error('Huawei sandbox is not active for this device/account. Purchases are disabled.'); }
            this.record('PASS: Huawei IAP sandbox is active');
            stage = 'Huawei product catalog';
            this.products = await sdk.getProducts(config.products);
            this.record(`PASS: ${this.products.length} products returned by Huawei`);
            stage = 'Server-side Huawei IAP readiness';
            if (!config.iapCredentialsVerified) { throw new Error('Backend IAP credentials have not passed live verification. Purchases remain disabled.'); }
            this.record('PASS: backend IAP credential verification');
            this.ready = true; this.status = 'Connected to real services. Sandbox purchases are enabled.';
            await this.refreshStatus();
        } catch (failure) { this.ready = false; this.status = `${stage}: ${(failure as Error).message}`; this.record(`FAIL: ${stage}`); }
        finally { this.busy = false; }
    }
    private async refreshStatus(): Promise<void> {
        const state = await this.session.status();
        this.record(`Backend: ${state.deliveryCount} deliveries, ${state.pendingSyncCount} pending sync`);
        if (state.lastObservedDelivery) { this.record(`Last observed order: ${state.lastObservedDelivery.productID} / ${state.lastObservedDelivery.state}`); }
    }
    private async buy(product: StoreProduct): Promise<void> {
        if (!this.sdk || !this.ready) { return; }
        this.busy = true;
        try {
            const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
            if (!await iap.isSandboxActivated(context)) { this.ready = false; throw new Error('Sandbox is no longer active. Run connection checks again.'); }
            const result = await this.sdk.purchaseProduct(product); this.update(result.customerInfo);
            this.status = 'Sandbox purchase verified, synchronized, and acknowledged.';
            this.record(`PASS: purchase, Huawei verification, RevenueCat sync, acknowledgement (${product.id})`);
            this.update(await this.sdk.getCustomerInfo()); this.record('PASS: independent entitlement readback');
            await this.refreshStatus();
        } catch (failure) { this.status = (failure as Error).message; this.record('Purchase did not complete. Check the reported error and use restore if needed.'); }
        finally { this.busy = false; }
    }
    private async restore(): Promise<void> {
        if (!this.sdk || !this.ready) { return; }
        this.busy = true;
        try {
            const result = await this.sdk.restorePurchases(); this.update(result.customerInfo);
            this.status = `Restore complete: ${result.restoredCount} unique receipts.`;
            this.record(`PASS: restore (${result.restoredCount})`); await this.refreshStatus();
        } catch (failure) { this.status = (failure as Error).message; this.record('FAIL: complete restore'); }
        finally { this.busy = false; }
    }
    private async refresh(reconcile: boolean): Promise<void> {
        if (!this.sdk) { return; }
        this.busy = true;
        try {
            if (reconcile) { await this.session.reconcile(); this.record('PASS: fresh Huawei reconciliation for this test account'); }
            this.update(await this.sdk.getCustomerInfo()); await this.refreshStatus();
            this.status = 'Fresh entitlement and delivery status loaded.';
        } catch (failure) { this.status = (failure as Error).message; }
        finally { this.busy = false; }
    }
    private async manage(): Promise<void> {
        if (!this.sdk || !this.config?.subscriptionGroup) { return; }
        this.busy = true;
        try { await this.sdk.showManageSubscriptions(this.config.subscriptionGroup); this.status = 'Refresh entitlements after changing subscription settings.'; }
        catch (failure) { this.status = (failure as Error).message; }
        finally { this.busy = false; }
    }
    private async requestRefund(): Promise<void> {
        if (!this.sdk || !this.ready) { return; }
        this.busy = true;
        try {
            const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
            if (!await iap.isSandboxActivated(context)) { this.ready = false; throw new Error('Refund testing requires an active Huawei sandbox.'); }
            const state = await this.session.status();
            const order = state.latestRefundableDelivery;
            if (!order?.purchaseOrderID) { throw new Error('No verified order is available for this test account.'); }
            this.record(`Opening Huawei refund request for ${order.productID}`);
            await iap.createRefundRequest(context, order.purchaseOrderID);
            this.status = 'Refund request closed. Reconcile with Huawei to check its actual outcome.';
            this.update(await this.sdk.getCustomerInfo()); await this.refreshStatus();
        } catch (failure) { this.status = (failure as Error).message; }
        finally { this.busy = false; }
    }
    private async logOut(): Promise<void> {
        this.busy = true;
        try { this.sdk?.logOut(); await this.session.logOut(); this.status = 'Sandbox session revoked. Pair again to switch accounts.'; }
        catch (failure) { this.status = (failure as Error).message; }
        finally {
            this.signedIn = false; this.ready = false; this.backendConnected = false; this.sdk = null; this.config = null;
            this.customer = ''; this.premium = false; this.products = []; this.busy = false;
        }
    }
    build() {
        Scroll() {
            Column({ space: 14 }) {
                Text('Purchases SDK Test Lab').fontSize(26).fontWeight(FontWeight.Bold)
                Text('Huawei IAP + RevenueCat · SANDBOX ONLY').fontSize(14)
                Text(this.status).fontSize(16).width('100%').id('test-status')
                if (!this.signedIn) {
                    TextInput({ placeholder: 'https://your-sandbox-bridge.example', text: this.origin })
                        .enabled(!this.busy).onChange((value: string) => { this.origin = value; }).id('bridge-origin')
                    TextInput({ placeholder: 'One-time pairing code', text: this.pairingCode }).type(InputType.Password)
                        .enabled(!this.busy).onChange((value: string) => { this.pairingCode = value; }).id('pairing-code')
                    Button('Pair device').enabled(!this.busy).onClick(() => { this.pair(); }).id('pair-device')
                } else {
                    Text(`Account: ${this.customer}`).fontSize(13).width('100%')
                    Text(`Premium access: ${this.premium ? 'ACTIVE' : 'INACTIVE'}`).fontSize(18).fontWeight(FontWeight.Bold)
                    Button('Run connection checks').enabled(!this.busy).onClick(() => { this.connect(); }).id('connection-checks')
                    ForEach(this.products, (product: StoreProduct) => {
                        Button(`${product.title} · ${product.priceString}`).enabled(this.ready && !this.busy)
                            .onClick(() => { this.buy(product); }).id(`buy-${product.id}`)
                    }, (product: StoreProduct): string => product.id)
                    Button('Restore purchases').enabled(this.ready && !this.busy).onClick(() => { this.restore(); }).id('restore-purchases')
                    Button('Refresh entitlements').enabled(this.backendConnected && !this.busy).onClick(() => { this.refresh(false); })
                    Button('Reconcile with Huawei').enabled(this.backendConnected && !this.busy).onClick(() => { this.refresh(true); })
                    Button('Manage subscriptions').enabled(this.ready && !this.busy && (this.config?.subscriptionGroup.length ?? 0) > 0)
                        .onClick(() => { this.manage(); })
                    Button('Request sandbox refund').enabled(this.ready && !this.busy).onClick(() => { this.requestRefund(); })
                    Button('Sign out / switch tester').enabled(!this.busy).onClick(() => { this.logOut(); })
                }
                Text('Test results').fontSize(18).fontWeight(FontWeight.Bold).width('100%')
                ForEach(this.checks, (entry: string) => { Text(entry).fontSize(13).width('100%') })
            }.padding(24).width('100%')
        }.width('100%').height('100%')
    }
}
