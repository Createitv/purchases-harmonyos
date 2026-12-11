# 接入与部署

## 工作流程

1. 宿主应用登录自己的服务端，取得应用会话 token。
2. SDK 请求桥接服务 `/v1/session`，服务端认证 token 后返回稳定用户 ID 和 HMAC 账号绑定值。
3. 华为 IAP 购买时带上绑定值，SDK 把完整 `purchaseData` 发给桥接服务。
4. 服务端验证凭证签名、证书链与 IAP 用途，核对应用、环境、商品及账号绑定，并调用华为当前状态查询，再验证响应签名。
5. 服务端持久化交付和可重试记录，向 RevenueCat 上报当前状态及付款事件，并读取会员权益。
6. SDK 收到成功结果后才调用华为 `finishPurchase`。发货确认失败时调用 `restorePurchases()` 重试。

`finishStatus=1` 表示已发货，`2` 表示未发货。取消续费不会立即撤销当前有效期内的权益。过期、撤销与扣费重试均不主动发放权益。

## 华为配置

- 创建自己的 HarmonyOS 应用，保持 App ID、包名、签名证书和测试 App 一致。
- 开通 IAP，创建非消耗型商品或自动续期订阅，商品 ID 与 `config/products.example.json` 和示例中的配置对应。
- 准备 IAP 服务端 ES256 私钥、Key ID 和 Issuer ID。
- 从华为官方信任来源取得 **Huawei CBG Root CA G2**，在服务端以 PEM 文件固定配置。不要从用户凭证中提取根证书作为信任锚。
- 若官方根证书是 DER，可使用 `openssl x509 -inform DER -in RootCaG2Ecdsa.cer -out huawei-root.pem` 转为 PEM。
- 沙盒和生产使用独立配置、数据库与 RevenueCat 项目（仅不同 Provider 不隔离同一项目内的用户权益）；生产配置为 `NORMAL`，沙盒为 `SANDBOX`。
- 将服务端通知配置到 HTTPS `/v1/huawei/notifications`。该入口验证华为签名，不使用应用会话 token。

## RevenueCat 配置

在自己的项目中新建 `External Billing Provider / Other payment provider`，取得该 Provider 的 **app-specific Secret API Key** 和 Public API Key。这里需要的是外部 Provider 专用密钥。

按华为真实商品 ID 配置 RevenueCat 商品，并关联 `premium` 等实际 Entitlement。SDK 的商品价格直接取自华为 IAP。当前项目没有接入 RevenueCat Offerings 或 Paywalls。

External Purchases API 是 Beta；本项目尚未获得 RevenueCat 对 Huawei IAP 作为外部 Provider 的官方兼容认可。正式发布前需在自己的项目验证权益、续费、退款、付款报表和跨平台账号映射，并与 RevenueCat 确认适用性。

## 运行桥接服务

根目录 `.env.example` 列出了配置名。通过部署环境或密钥管理器注入真实值；示例程序不自动加载 `.env`。

`HUAWEI_PRODUCTS_FILE` 指向商品 JSON 文件。`ACCOUNT_BINDING_SECRET_FILE` 存放至少 32 字节随机数据；保留原有密钥，随意更换会导致历史交易绑定无法匹配。

`AUTHENTICATOR_MODULE` 是绝对路径 ESM 文件，导出：

```javascript
export async function authenticate(request) {
    const session = await yourExistingAuthService.verifyRequest(request);
    if (!session || session.expired) throw new Error('Unauthorized');
    return session.stableUserID;
}
```

上面的 `yourExistingAuthService` 要接入自己的真实认证实现。不能把 Authorization 头直接当作用户 ID，也不能信任客户端传入的 customer ID。缺少认证模块时服务不会启动。

```sh
npm ci
npm run serve
```

服务默认只监听 `127.0.0.1:8787`。使用自己的 HTTPS 反向代理，设置请求大小与频率限制。将 `DATABASE_PATH` 放在持久卷中的私有目录；数据库会设置为仅文件所有者可读写，仍需自行安排备份及数据保留。

参考 runner 每分钟处理通知和最多 100 条交付对账记录。它面向**单进程**部署；大量用户需分页公平调度，并监控未处理通知和失败对账。多进程或多副本必须替换为共享事务数据库、购买归属锁、订阅级顺序队列和持久化 outbox，不能直接横向扩容这个示例。

## HTTP 约定

| 请求 | 认证 | 结果 |
| --- | --- | --- |
| `GET /v1/session` | 应用会话 | `appUserID`, `accountBinding`, `environment`, `applicationID` |
| `GET /v1/customer` | 应用会话 | 规范化 `CustomerInfo` |
| `POST /v1/receipts` | 应用会话 | 只接受 `{ "receipt": "完整 purchaseData" }`，返回权益与确认发货参数 |
| `POST /v1/huawei/notifications` | 华为 JWS 签名 | 收件持久化后确认接收；后台重新查询当前状态 |

所有响应禁用缓存。未认证为 401，格式错误为 400，不支持的方法为 405，验证或交付未完成为 503。503 不代表购买失败，客户端应提示恢复购买重试；服务端不会在完成持久化和同步前返回可确认发货的结果。

## SDK API

- `configure()`：从宿主认证服务取得身份和最新权益。失败会清除旧身份。
- `getProducts(requests)`：查询 1–100 个商品。缺失商品或部分查询失败会报错。
- `purchaseProduct(product)`：完成购买和服务端交付后确认发货。用户取消返回 `PURCHASE_CANCELLED`。
- `restorePurchases()`：查询两种支持商品的全部历史分页；处理有效凭证，任一环节失败返回 `RESTORE_INCOMPLETE`，可重复调用。
- `getCustomerInfo()`：在线读取 RevenueCat 会员状态；网络失败不会发放离线权益。
- `showManageSubscriptions(groupID)`：打开华为订阅管理。
- `addCustomerInfoUpdateListener` / `removeCustomerInfoUpdateListener`：同步回调，可用于更新界面。
- `logOut()`：清除 SDK 身份与监听；宿主仍需撤销/更换自己的登录会话。
- `Purchases.hasActiveEntitlement(info, identifier)`：同时检查状态与过期时间。

同一实例一次只允许一个异步操作；重复点击和购买中的退出/切换账号返回 `OPERATION_IN_PROGRESS`。`DELIVERY_PENDING` 表示已通过验证，但华为确认发货失败，应通过恢复购买处理，避免要求用户重复付款。

## 当前限制

- 没有完整的官方 SDK API 对等性；不支持消耗型商品、非续期订阅、优惠签名、数量购买、账号转移或 UI 套件。
- 收入同步覆盖当前及华为响应返回的近期订单；不提供全部历史账单回填。仍需将 RevenueCat 报表与华为账单核对。
- 退款事件按已验证订单的全额退款处理；未实现部分退款。
- 信任锚由部署者固定管理；没有实现自动 CRL/OCSP 检查或根证书轮换服务。
- 尚未进行真实华为沙盒交易和真实 RevenueCat 写入/权益读回，不能将本版视为生产支付验收完成。
