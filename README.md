# purchases-harmonyos

[![SDK and bridge tests](https://github.com/Createitv/purchases-harmonyos/actions/workflows/ci.yml/badge.svg)](https://github.com/Createitv/purchases-harmonyos/actions/workflows/ci.yml)

鸿蒙原生 IAP SDK 与 RevenueCat 外部交易桥接服务，社区预览版 **0.1.0**。

**非 RevenueCat 官方 SDK，尚未被 RevenueCat 收录。** 鸿蒙客户端调用华为 IAP Kit，自己的服务端验证华为交易，再通过 RevenueCat External Purchases API 同步权益和付款。该 RevenueCat 接口目前为 Beta。

## 已实现

- 查询非消耗型商品、自动续期订阅的商店名称和本地价格。
- 购买、服务端验证、持久化交付、RevenueCat 同步、华为确认发货。
- 全分页恢复购买、重复凭证去重、失败后重试、订阅管理。
- 登录账号绑定、拒绝跨账号转移、并发操作保护、权益更新监听。
- ES256 / x5c 证书链及华为 IAP 证书用途验证；再次查询华为当前订单/订阅状态。
- 沙盒/生产环境隔离；过期、扣费重试、取消续费、退款、撤销的状态映射。
- SQLite 交付记录与可重试同步；华为签名通知持久化与定期对账。
- 已验证订单的付款与全额退款事件上报，使用稳定 ID 避免重复计账。
- 可编译的鸿蒙示例 App、自动化测试及 GitHub Actions 配置。

范围：需要应用自己的登录系统和服务端。当前不支持消耗型商品、非续期订阅、匿名购买/账号自动合并、RevenueCat 原生鸿蒙商店、RevenueCatUI / Paywalls、Customer Center、Offerings API 或离线发放权益。与 iOS/Android 官方 SDK 的 API 并不完全相同。

## 开始使用

需要 Node.js 22.13+、npm、OpenSSL。原生构建验证环境为 DevEco Studio 自带 HarmonyOS **6.1.1(24)** SDK；更低版本尚未验证。

```sh
npm ci
npm test
npm run build:har
npm run build:example
```

`build:har` 生成 `artifacts/purchases-harmonyos-0.1.0.har`。
`build:example` 将这个 HAR 作为文件依赖安装到示例中，再生成 `artifacts/purchases-example-unsigned.hap`，用于验证实际消费者编译。

Hvigor 不接受中文工程路径，因此脚本会把源码复制到 `/tmp/purchases-harmonyos-build` 构建；源码仍在当前项目。可用 `HARMONY_BUILD_ROOT` 指定其他**只含英文字符的独立构建目录**，用 `DEVECO_ROOT` 指定 DevEco 安装目录。

在鸿蒙工程中添加 HAR 文件依赖（也可参考 `example/oh-package.json5` 的源码依赖）：

```json
{
  "dependencies": {
    "@community/purchases-harmonyos": "file:../purchases-harmonyos-0.1.0.har"
  }
}
```

应用需声明 `ohos.permission.INTERNET`。登录成功后初始化：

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
const purchase = await sdk.purchaseProduct(products[0]);
const premium = Purchases.hasActiveEntitlement(purchase.customerInfo, 'premium');
```

`context` 为 `UIAbilityContext`；`applicationSession` 是你自己的登录会话，示例中没有内置账号或密钥。身份来自桥接服务的认证结果。切换应用账号时，先 `sdk.logOut()`，更新宿主登录会话后重新 `configure()`；不得在购买进行中切换。

## 项目内容

| 路径 | 内容 |
| --- | --- |
| `purchases/` | 可分发 HAR 的 SDK，核心逻辑与鸿蒙适配层 |
| `server/` | 华为验单、RevenueCat 客户端、持久化、通知和 HTTP handler |
| `example/` | 可编译的 ArkUI 接入示例 |
| `tests/` | 核心、原生适配、加密、桥接、配置及 HTTP 集成测试 |
| `docs/integration.md` | 真实服务配置、部署和 API 使用 |
| `docs/testing.md` | 自动化与真实沙盒的验证方法 |
| `docs/test-report.md` | 本次实际执行结果与未验证项 |
| `docs/upstream-proposal.md` | 给 RevenueCat 的英文提案草稿，尚未提交 |

## 真实支付验证

需要自己的华为 IAP 应用、对应包名和签名、已可查询的沙盒商品、沙盒测试账号，以及 RevenueCat External Billing Provider 的专用密钥和商品权益配置。先按 [接入文档](docs/integration.md) 配置桥接服务，再修改 `example/src/main/ets/Config.ets` 并在真机上测试。

**自动化中的华为/RevenueCat 服务使用模拟接口，真实 ES256 签名由临时测试证书生成。编译及自动化通过不能证明华为沙盒交易、实际 RevenueCat 权益或应用上架成功。**

## 官方依据

- [RevenueCat SDK 安装列表](https://www.revenuecat.com/docs/getting-started/installation)
- [External Billing Providers](https://www.revenuecat.com/docs/web/external-stores/overview)
- [External Purchases API](https://www.revenuecat.com/docs/web/external-stores/external-purchases-api/overview)
- [External Purchases API reference](https://www.revenuecat.com/docs/external-purchases-api)
- [华为 IAP Kit](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/iap-iap/)
- [华为返回结果验签](https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/iap-verifying-signature)
- [华为 API 请求鉴权](https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/iap-jwt-description)
- [华为订阅状态查询](https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/iap-query-subscription-status)
- [华为订单数据模型](https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/iap-server-data-model)

MIT License。第三方依赖使用各自许可证。
