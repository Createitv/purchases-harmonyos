import { iap } from '@kit.IAPKit';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { Delivery, ErrorCode, ProductRequest, ProductType, PurchasePage,
    PurchasesError, StoreAdapter, StoreProduct } from './core/Types';

function storeType(type: ProductType): iap.ProductType {
    return type === ProductType.NON_CONSUMABLE ? iap.ProductType.NONCONSUMABLE : iap.ProductType.AUTORENEWABLE;
}

function storeError(failure: BusinessError): PurchasesError {
    if (failure.code === 1001860000) {
        return new PurchasesError(ErrorCode.PURCHASE_CANCELLED, 'The purchase was cancelled.');
    }
    return new PurchasesError(ErrorCode.STORE_ERROR, `Huawei IAP error ${failure.code}.`, true);
}

export class HuaweiStore implements StoreAdapter {
    private context: common.UIAbilityContext;
    constructor(context: common.UIAbilityContext) { this.context = context; }
    async checkEnvironment(): Promise<void> {
        try { await iap.queryEnvironmentStatus(this.context); }
        catch (failure) { throw storeError(failure as BusinessError); }
    }
    async getProducts(requests: ProductRequest[]): Promise<StoreProduct[]> {
        const products: StoreProduct[] = [];
        try {
            await this.checkEnvironment();
            for (const type of [ProductType.NON_CONSUMABLE, ProductType.AUTO_RENEWABLE]) {
                const ids = requests.filter((r: ProductRequest): boolean => r.type === type)
                    .map((r: ProductRequest): string => r.id);
                if (ids.length === 0) { continue; }
                const found: iap.Product[] = await iap.queryProducts(this.context, { productType: storeType(type), productIds: ids });
                for (const product of found) {
                    products.push({ id: product.id, type: product.type as number as ProductType,
                        title: product.name, description: product.description,
                        priceString: product.localPrice ?? product.price });
                }
            }
            return products;
        } catch (failure) { throw storeError(failure as BusinessError); }
    }
    async purchase(product: StoreProduct, accountBinding: string): Promise<string> {
        try {
            const result: iap.CreatePurchaseResult = await iap.createPurchase(this.context, {
                productId: product.id, productType: storeType(product.type),
                applicationUserName: accountBinding, developerPayload: accountBinding
            });
            return result.purchaseData;
        } catch (failure) { throw storeError(failure as BusinessError); }
    }
    async queryPurchases(type: ProductType, continuationToken: string): Promise<PurchasePage> {
        try {
            const result: iap.QueryPurchaseResult = await iap.queryPurchases(this.context, { productType: storeType(type),
                queryType: iap.PurchaseQueryType.ALL, continuationToken: continuationToken || undefined });
            // On a real device Huawei omits this field when the account has no purchases of the requested type.
            return { receipts: result.purchaseDataList ?? [], continuationToken: result.continuationToken ?? '' };
        } catch (failure) { throw storeError(failure as BusinessError); }
    }
    async finish(delivery: Delivery): Promise<void> {
        try {
            await iap.finishPurchase(this.context, { productType: storeType(delivery.productType),
                purchaseToken: delivery.purchaseToken, purchaseOrderId: delivery.purchaseOrderID });
        } catch (failure) {
            if ((failure as BusinessError).code !== 1001860053) { throw storeError(failure as BusinessError); }
        }
    }
    async manageSubscriptions(groupID: string): Promise<void> {
        try {
            await iap.showManagedSubscriptions(this.context,
                { windowScreenMode: iap.WindowScreenMode.FULLSCREEN }, groupID);
        } catch (failure) { throw storeError(failure as BusinessError); }
    }
}
