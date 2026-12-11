import { CustomerInfo, CustomerInfoListener, Delivery, Entitlement, ErrorCode, ProductRequest, ProductType,
    PurchasesBackend, PurchasesError, RestoreResult, Session, StoreAdapter, StoreProduct,
    SyncResult, copyCustomerInfo, requireText, validProductType, validateCustomerInfo } from './Types.js';

/** Authentication belongs to the host app; customer identity is returned by its trusted bridge. */
export class Purchases {
    private store: StoreAdapter;
    private backend: PurchasesBackend;
    private session: Session | null = null;
    private busy: boolean = false;
    private listeners: CustomerInfoListener[] = [];

    constructor(store: StoreAdapter, backend: PurchasesBackend) {
        this.store = store;
        this.backend = backend;
    }

    private lock(): void {
        if (this.busy) {
            throw new PurchasesError(ErrorCode.OPERATION_IN_PROGRESS, 'Another operation is in progress.');
        }
        this.busy = true;
    }

    private identity(): Session {
        if (!this.session) {
            throw new PurchasesError(ErrorCode.NOT_CONFIGURED, 'Call configure after signing in.');
        }
        return this.session;
    }

    async configure(): Promise<CustomerInfo> {
        this.lock();
        this.session = null;
        try {
            const session = await this.backend.getSession();
            if (!session) { throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'Invalid purchase session.'); }
            requireText(session.appUserID);
            requireText(session.accountBinding);
            const info = await this.backend.getCustomerInfo();
            validateCustomerInfo(info, session.appUserID);
            this.session = { appUserID: session.appUserID, accountBinding: session.accountBinding };
            this.publish(info);
            return copyCustomerInfo(info);
        } finally { this.busy = false; }
    }

    /** Host must also revoke/replace its access token. No implicit RevenueCat alias/transfer. */
    logOut(): void {
        this.lock();
        this.session = null;
        this.listeners = [];
        this.busy = false;
    }

    async getCustomerInfo(): Promise<CustomerInfo> {
        this.lock();
        try {
            const session = this.identity();
            const info = await this.backend.getCustomerInfo();
            validateCustomerInfo(info, session.appUserID);
            this.publish(info);
            return copyCustomerInfo(info);
        } finally { this.busy = false; }
    }

    async getProducts(requests: ProductRequest[]): Promise<StoreProduct[]> {
        this.lock();
        try {
            this.identity();
            if (!requests.length || requests.length > 100) {
                throw new PurchasesError(ErrorCode.INVALID_ARGUMENT, 'Request 1–100 products.');
            }
            const seen: string[] = [];
            for (const request of requests) {
                requireText(request.id);
                if (!validProductType(request.type) || seen.includes(request.id)) {
                    throw new PurchasesError(ErrorCode.INVALID_ARGUMENT, 'Unsupported or duplicate product.');
                }
                seen.push(request.id);
            }
            const products = await this.store.getProducts(requests);
            if (!Array.isArray(products) || products.length !== requests.length || requests.some((r: ProductRequest): boolean =>
                products.filter((p: StoreProduct): boolean => p.id === r.id && p.type === r.type).length !== 1)) {
                throw new PurchasesError(ErrorCode.STORE_ERROR, 'The store did not return the full product catalog.', true);
            }
            return products;
        } finally { this.busy = false; }
    }

    async purchaseProduct(product: StoreProduct): Promise<SyncResult> {
        this.lock();
        try {
            const session = this.identity();
            requireText(product.id);
            if (!validProductType(product.type)) {
                throw new PurchasesError(ErrorCode.INVALID_ARGUMENT, 'Unsupported product type.');
            }
            await this.store.checkEnvironment();
            const receipt = await this.store.purchase(product, session.accountBinding);
            return await this.syncAndFinish(receipt, session, product);
        } finally { this.busy = false; }
    }

    private async syncAndFinish(receipt: string, session: Session, expected?: StoreProduct): Promise<SyncResult> {
        if (typeof receipt !== 'string' || !receipt || receipt.length > 65536) {
            throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'Missing or oversized purchase receipt.');
        }
        const result = await this.backend.syncReceipt(receipt);
        if (!result) { throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'Invalid verification response.'); }
        validateCustomerInfo(result.customerInfo, session.appUserID);
        const d: Delivery = result.delivery;
        if (!d || typeof d.productID !== 'string' || !d.productID || !validProductType(d.productType) ||
            typeof d.purchaseToken !== 'string' || !d.purchaseToken ||
            typeof d.purchaseOrderID !== 'string' || !d.purchaseOrderID || typeof d.shouldFinish !== 'boolean') {
            throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'Invalid delivery confirmation.');
        }
        if (expected && (d.productID !== expected.id || d.productType !== expected.type)) {
            throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'The verified product differs from the purchase.');
        }
        // Backend has already persisted delivery and updated RevenueCat before this acknowledgement.
        if (d.shouldFinish) {
            try { await this.store.finish(d); }
            catch (_) {
                throw new PurchasesError(ErrorCode.DELIVERY_PENDING,
                    'Purchase verified; store acknowledgement failed. Call restorePurchases to retry.', true);
            }
        }
        this.publish(result.customerInfo);
        return { customerInfo: copyCustomerInfo(result.customerInfo), delivery: d };
    }

    /** Queries all pages for both supported types; never reports partial restore as success. */
    async restorePurchases(): Promise<RestoreResult> {
        this.lock();
        try {
            const session = this.identity();
            await this.store.checkEnvironment();
            const receipts: string[] = [];
            let failed = false;
            let failureStage = '';
            for (const type of [ProductType.NON_CONSUMABLE, ProductType.AUTO_RENEWABLE]) {
                let token = '';
                const visited: string[] = [];
                try {
                    do {
                        const page = await this.store.queryPurchases(type, token);
                        if (!Array.isArray(page.receipts) || typeof page.continuationToken !== 'string') {
                            throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'Invalid purchase page.');
                        }
                        for (const receipt of page.receipts) {
                            if (!receipts.includes(receipt)) { receipts.push(receipt); }
                        }
                        token = page.continuationToken;
                        if (token && (visited.includes(token) || visited.length >= 100)) {
                            throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'Purchase pagination did not terminate.');
                        }
                        visited.push(token);
                    } while (token);
                } catch (failure) {
                    failed = true;
                    if (!failureStage) {
                        failureStage = `Store query (${type}): ` +
                            (failure instanceof PurchasesError ? failure.message : 'Unexpected store response.');
                    }
                }
            }
            let restoredCount = 0;
            for (const receipt of receipts) {
                try { await this.syncAndFinish(receipt, session); restoredCount++; }
                catch (failure) {
                    failed = true;
                    if (!failureStage) {
                        failureStage = 'Receipt synchronization: ' +
                            (failure instanceof PurchasesError ? failure.message : 'Unexpected verification response.');
                    }
                }
            }
            if (failed) {
                throw new PurchasesError(ErrorCode.RESTORE_INCOMPLETE,
                    'Some purchases could not be restored. ' + failureStage, true);
            }
            const info = await this.backend.getCustomerInfo();
            validateCustomerInfo(info, session.appUserID);
            this.publish(info);
            return { customerInfo: copyCustomerInfo(info), restoredCount: restoredCount };
        } finally { this.busy = false; }
    }

    async showManageSubscriptions(groupID: string): Promise<void> {
        this.lock();
        try { this.identity(); requireText(groupID); await this.store.manageSubscriptions(groupID); }
        finally { this.busy = false; }
    }

    addCustomerInfoUpdateListener(listener: CustomerInfoListener): void {
        if (!this.listeners.includes(listener)) { this.listeners.push(listener); }
    }
    removeCustomerInfoUpdateListener(listener: CustomerInfoListener): void {
        this.listeners = this.listeners.filter((value: CustomerInfoListener): boolean => value !== listener);
    }
    private publish(info: CustomerInfo): void {
        const listeners = this.listeners.slice();
        for (const listener of listeners) {
            try { listener(copyCustomerInfo(info)); } catch (_) { /* App callbacks cannot fail a purchase. */ }
        }
    }
    static hasActiveEntitlement(info: CustomerInfo, identifier: string, nowMillis: number = Date.now()): boolean {
        return info.entitlements.some((e: Entitlement): boolean =>
            e.identifier === identifier && e.isActive &&
            (e.expirationDateMillis === null || e.expirationDateMillis > nowMillis));
    }
}
