import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { http } from '@kit.NetworkKit';
import { ProductRequest, ProductType } from '@community/purchases-harmonyos';

interface PairRequest { code: string; }
interface PairResponse { accessToken: string; expiresAt: number; appUserID: string; }
export interface SandboxConfig {
    environment: string;
    applicationID: string;
    iapCredentialsVerified: boolean;
    packageName: string;
    products: ProductRequest[];
    subscriptionGroup: string;
    entitlement: string;
}
export interface ObservedDelivery { productID: string; purchaseOrderID: string; state: string; updatedAt: number; acknowledgementRequired: boolean; }
export interface RefundableDelivery { productID: string; purchaseOrderID: string; }
export interface SandboxStatus {
    appUserID: string;
    environment: string;
    deliveryCount: number;
    pendingSyncCount: number;
    lastObservedDelivery: ObservedDelivery | null;
    latestRefundableDelivery: RefundableDelivery | null;
}

export class SandboxSession {
    origin: string = '';
    appUserID: string = '';
    private token: string = '';
    private expiresAt: number = 0;
    private storage: preferences.Preferences | null = null;

    async load(context: common.UIAbilityContext): Promise<void> {
        const store = await preferences.getPreferences(context, { name: 'sdk-sandbox-session' });
        this.storage = store;
        this.origin = await store.get('origin', '') as string;
        this.token = await store.get('token', '') as string;
        this.expiresAt = await store.get('expiresAt', 0) as number;
        this.appUserID = await store.get('customer', '') as string;
    }
    private validateOrigin(origin: string): void {
        if (!/^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?$/.test(origin)) { throw new Error('Enter a bare HTTPS bridge origin without a trailing slash.'); }
    }
    async accessToken(): Promise<string> {
        if (!this.token || this.expiresAt <= Date.now()) { throw new Error('Your sandbox session expired. Enter a new pairing code.'); }
        return this.token;
    }
    hasSession(): boolean { return this.token.length > 0 && this.expiresAt > Date.now(); }
    private async request(origin: string, path: string, body: string = '', authenticated: boolean = true): Promise<string> {
        this.validateOrigin(origin);
        const token = authenticated ? await this.accessToken() : '';
        const request = http.createHttp();
        try {
            const response = await request.request(origin + path, {
                method: body ? http.RequestMethod.POST : http.RequestMethod.GET,
                header: { 'Content-Type': 'application/json', 'Authorization': token ? `Bearer ${token}` : '' },
                extraData: body, usingCache: false, maxRedirects: 0, maxLimit: 262144,
                connectTimeout: 15000, readTimeout: 45000, expectDataType: http.HttpDataType.STRING
            });
            if (response.responseCode !== 200) { throw new Error(`Sandbox bridge HTTP ${response.responseCode}. Check pairing and backend readiness.`); }
            if (typeof response.result !== 'string' || response.result.length > 262144) { throw new Error('Invalid sandbox bridge response.'); }
            return response.result;
        } finally { request.destroy(); }
    }
    async pair(origin: string, code: string): Promise<void> {
        const cleanOrigin = origin.trim();
        const cleanCode = code.trim().toLowerCase();
        if (!/^[a-f0-9]{24}$/.test(cleanCode)) { throw new Error('Enter the 24-character one-time pairing code.'); }
        const body: PairRequest = { code: cleanCode };
        const result = JSON.parse(await this.request(cleanOrigin, '/v1/test-auth/exchange', JSON.stringify(body), false)) as PairResponse;
        if (!result || typeof result.accessToken !== 'string' || result.accessToken.length < 32 ||
            !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= Date.now() ||
            typeof result.appUserID !== 'string' || !result.appUserID.startsWith('sdk-test:')) {
            throw new Error('Invalid sandbox session.');
        }
        this.origin = cleanOrigin; this.token = result.accessToken;
        this.expiresAt = result.expiresAt; this.appUserID = result.appUserID;
        if (this.storage) {
            await this.storage.put('origin', this.origin); await this.storage.put('token', this.token);
            await this.storage.put('expiresAt', this.expiresAt); await this.storage.put('customer', this.appUserID); await this.storage.flush();
        }
    }
    async config(): Promise<SandboxConfig> {
        const value = JSON.parse(await this.request(this.origin, '/v1/test-config')) as SandboxConfig;
        if (!value || value.environment !== 'SANDBOX' || !value.applicationID || !value.packageName ||
            !value.entitlement || !Array.isArray(value.products) || value.products.length === 0 || value.products.some((p: ProductRequest): boolean =>
                !p.id || (p.type !== ProductType.NON_CONSUMABLE && p.type !== ProductType.AUTO_RENEWABLE))) {
            throw new Error('The backend did not return a valid SANDBOX configuration.');
        }
        return value;
    }
    async status(): Promise<SandboxStatus> {
        const value = JSON.parse(await this.request(this.origin, '/v1/test-status')) as SandboxStatus;
        if (!value || value.appUserID !== this.appUserID || value.environment !== 'SANDBOX' ||
            !Number.isSafeInteger(value.deliveryCount) || !Number.isSafeInteger(value.pendingSyncCount)) { throw new Error('Invalid sandbox status.'); }
        return value;
    }
    async reconcile(): Promise<void> { await this.request(this.origin, '/v1/test-reconcile', '{}'); }
    async logOut(): Promise<void> {
        try { if (this.hasSession()) { await this.request(this.origin, '/v1/test-auth/logout', '{}'); } }
        finally {
            this.token = ''; this.expiresAt = 0; this.appUserID = '';
            if (this.storage) {
                await this.storage.delete('token'); await this.storage.delete('expiresAt');
                await this.storage.delete('customer'); await this.storage.flush();
            }
        }
    }
}
