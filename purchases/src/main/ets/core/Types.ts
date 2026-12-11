export enum ProductType {
    NON_CONSUMABLE = 1,
    AUTO_RENEWABLE = 2
}

export enum ErrorCode {
    NOT_CONFIGURED = 'NOT_CONFIGURED',
    INVALID_ARGUMENT = 'INVALID_ARGUMENT',
    OPERATION_IN_PROGRESS = 'OPERATION_IN_PROGRESS',
    PURCHASE_CANCELLED = 'PURCHASE_CANCELLED',
    STORE_ERROR = 'STORE_ERROR',
    NETWORK_ERROR = 'NETWORK_ERROR',
    BACKEND_ERROR = 'BACKEND_ERROR',
    INVALID_RESPONSE = 'INVALID_RESPONSE',
    DELIVERY_PENDING = 'DELIVERY_PENDING',
    RESTORE_INCOMPLETE = 'RESTORE_INCOMPLETE'
}

export class PurchasesError extends Error {
    code: ErrorCode;
    recoverable: boolean;
    constructor(code: ErrorCode, message: string, recoverable: boolean = false) {
        super(message);
        this.name = 'PurchasesError';
        this.code = code;
        this.recoverable = recoverable;
    }
}

export interface ProductRequest { id: string; type: ProductType; }
export interface StoreProduct {
    id: string;
    type: ProductType;
    title: string;
    description: string;
    priceString: string;
}
export interface PurchasePage { receipts: string[]; continuationToken: string; }
export interface Entitlement {
    identifier: string;
    productIdentifier: string;
    isActive: boolean;
    expirationDateMillis: number | null;
}
export interface CustomerInfo { appUserID: string; entitlements: Entitlement[]; }
export interface Session { appUserID: string; accountBinding: string; }
export interface Delivery {
    productID: string;
    productType: ProductType;
    purchaseToken: string;
    purchaseOrderID: string;
    shouldFinish: boolean;
}
export interface SyncResult { customerInfo: CustomerInfo; delivery: Delivery; }
export interface RestoreResult { customerInfo: CustomerInfo; restoredCount: number; }

export interface StoreAdapter {
    checkEnvironment(): Promise<void>;
    getProducts(requests: ProductRequest[]): Promise<StoreProduct[]>;
    purchase(product: StoreProduct, accountBinding: string): Promise<string>;
    queryPurchases(type: ProductType, continuationToken: string): Promise<PurchasePage>;
    finish(delivery: Delivery): Promise<void>;
    manageSubscriptions(groupID: string): Promise<void>;
}
export interface PurchasesBackend {
    getSession(): Promise<Session>;
    getCustomerInfo(): Promise<CustomerInfo>;
    syncReceipt(receipt: string): Promise<SyncResult>;
}
export type CustomerInfoListener = (info: CustomerInfo) => void;

export function validProductType(type: ProductType): boolean {
    return type === ProductType.NON_CONSUMABLE || type === ProductType.AUTO_RENEWABLE;
}

export function requireText(value: string): void {
    if (typeof value !== 'string' || value.trim().length === 0 || value.length > 512) {
        throw new PurchasesError(ErrorCode.INVALID_ARGUMENT, 'A non-empty identifier is required.');
    }
}

export function copyCustomerInfo(info: CustomerInfo): CustomerInfo {
    return { appUserID: info.appUserID, entitlements: info.entitlements.map((e: Entitlement): Entitlement => {
        return { identifier: e.identifier, productIdentifier: e.productIdentifier,
            isActive: e.isActive, expirationDateMillis: e.expirationDateMillis };
    }) };
}

export function validateCustomerInfo(info: CustomerInfo, appUserID: string): void {
    if (!info || info.appUserID !== appUserID || !Array.isArray(info.entitlements)) {
        throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'Customer identity mismatch.');
    }
    const seen: string[] = [];
    for (const e of info.entitlements) {
        if (!e || typeof e.identifier !== 'string' || !e.identifier ||
            typeof e.productIdentifier !== 'string' || !e.productIdentifier ||
            typeof e.isActive !== 'boolean' || seen.includes(e.identifier) ||
            (e.expirationDateMillis !== null && (!Number.isSafeInteger(e.expirationDateMillis) || e.expirationDateMillis < 0))) {
            throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'Invalid entitlement response.');
        }
        seen.push(e.identifier);
    }
}
