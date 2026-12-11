import { http } from '@kit.NetworkKit';
import { CustomerInfo, ErrorCode, PurchasesBackend, PurchasesError, Session, SyncResult } from './core/Types';

export type AccessTokenProvider = () => Promise<string>;
interface ReceiptRequest { receipt: string; }

/** Talks only to your authenticated bridge. Never put RevenueCat/Huawei secret keys in the app. */
export class BridgeBackend implements PurchasesBackend {
    private origin: string;
    private accessToken: AccessTokenProvider;
    constructor(origin: string, accessToken: AccessTokenProvider) {
        if (!/^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?$/.test(origin)) {
            throw new PurchasesError(ErrorCode.INVALID_ARGUMENT, 'A bare HTTPS bridge origin is required.');
        }
        this.origin = origin;
        this.accessToken = accessToken;
    }
    private async request(path: string, body: string = ''): Promise<string> {
        const token = await this.accessToken();
        if (!token || token.length > 8192 || /[\r\n]/.test(token)) {
            throw new PurchasesError(ErrorCode.NOT_CONFIGURED, 'Sign in before using purchases.');
        }
        const client = http.createHttp();
        try {
            const response = await client.request(this.origin + path, {
                method: body ? http.RequestMethod.POST : http.RequestMethod.GET,
                header: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                extraData: body, connectTimeout: 15000, readTimeout: 30000,
                expectDataType: http.HttpDataType.STRING, usingCache: false,
                maxRedirects: 0, maxLimit: 262144
            });
            if (response.responseCode !== 200) {
                throw new PurchasesError(ErrorCode.BACKEND_ERROR,
                    `Purchase bridge HTTP ${response.responseCode}.`, response.responseCode >= 500 || response.responseCode === 429);
            }
            if (typeof response.result !== 'string' || response.result.length > 262144) {
                throw new PurchasesError(ErrorCode.INVALID_RESPONSE, 'Invalid purchase bridge response.');
            }
            return response.result;
        } catch (failure) {
            if (failure instanceof PurchasesError) { throw failure; }
            throw new PurchasesError(ErrorCode.NETWORK_ERROR, 'Could not reach the purchase bridge.', true);
        } finally { client.destroy(); }
    }
    async getSession(): Promise<Session> {
        return JSON.parse(await this.request('/v1/session')) as Session;
    }
    async getCustomerInfo(): Promise<CustomerInfo> {
        return JSON.parse(await this.request('/v1/customer')) as CustomerInfo;
    }
    async syncReceipt(receipt: string): Promise<SyncResult> {
        const body: ReceiptRequest = { receipt: receipt };
        return JSON.parse(await this.request('/v1/receipts', JSON.stringify(body))) as SyncResult;
    }
}
