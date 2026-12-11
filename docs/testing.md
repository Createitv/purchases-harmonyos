# 测试方法与范围

## 可重复的自动化

```sh
npm ci
npm test
npm run test:integration
npm audit --omit=dev --audit-level=high
npm run build:example
```

Node 测试直接编译核心 TypeScript，并从实际 `.ets` 文件转译鸿蒙适配层。原生系统模块使用测试替身，编译兼容性另由 DevEco 对 HAR 和消费者 App 验证。测试生成临时根证书、中间证书和带 IAP 用途 OID 的叶子证书，使用真实 ES256 签名验证密码学边界；这些是测试证书，不是华为颁发的真实购买凭证。

HTTP 集成测试在本机随机端口启动真实 HTTP 服务，覆盖 SDK、实际 HTTP 适配层代码、认证、华为响应验签、SQLite、RevenueCat payload、权益读回和确认发货顺序。华为支付 UI 与外部服务响应仍为测试替身。

覆盖率只统计 `dist/core`、`dist/native` 和 `server` 中被加载的实现文件，不统计测试 helper 与系统模块替身。覆盖率不能证明商店交易、真实网络兼容性、签名安装和平台审核。

GitHub Actions 配置在 `.github/workflows/ci.yml`，使用 Node 22/24。云端执行结果可在 https://github.com/Createitv/purchases-harmonyos/actions 查看；本地测试与云端测试分别记录。DevEco 原生构建需有已安装 SDK 的机器；通用 Linux CI 不会运行 HarmonyOS 编译或真机支付测试。

## 真实沙盒验收

先按 integration.md 完成应用、签名、IAP、沙盒账号、桥接认证、RevenueCat 外部 Provider、商品和权益配置。

| 场景 | 必须确认的外部结果 |
| --- | --- |
| 环境与商品 | 真机通过 IAP 环境检查，展示华为返回的商品和价格 |
| 非消耗型购买 | 真实沙盒订单、独立服务端验单、RevenueCat 权益、华为已发货状态 |
| 自动续期订阅 | 购买、沙盒续费、同一订阅身份、付款去重、权益有效期更新 |
| 取消收银台 | 用户取消后不发放权益、不确认发货 |
| 断网恢复 | 购买后模拟桥接或同步失败；重启恢复后补发且不重复记账 |
| 重复恢复 | 多次恢复不转移账号、不重复付费、不重复发放 |
| 换账号 | 另一应用账号不能认领已绑定订单 |
| 取消续费 | 管理页面取消后当前权益保留，到期后撤销 |
| 扣费重试 | 桥接反映当前商店状态，按当前策略不发放重试期权益 |
| 退款与撤销 | 关闭 App 后仍通过签名通知/对账撤销 RevenueCat 权益并同步退款 |
| 环境隔离 | 沙盒凭证无法通过生产桥接，生产凭证无法通过沙盒桥接 |
| 独立读回 | 分别查询华为订单及 RevenueCat 权益，记录脱敏订单标识和时间 |

对已部署的沙盒桥接服务，可先做只读检查：

```sh
npm run test:live
```

需要配置 `BRIDGE_ORIGIN` 和 `BRIDGE_ACCESS_TOKEN`，脚本强制要求服务返回 `SANDBOX`。若另有真机生成的、与该用户绑定的完整凭证文件：

```sh
npm run test:live -- --sync-sandbox-receipt
```

另外配置 `HUAWEI_SANDBOX_RECEIPT_FILE`。此命令会验证并同步该沙盒凭证，再独立读取桥接权益。它不会替代设备上的 `finishPurchase`，也不覆盖续费、取消、退款的完整真机矩阵。不要将凭证或 token 写入测试报告或提交 Git。

未提供配置时脚本明确返回 `BLOCKED` 和退出码 2，不会把缺失的真实验证算成通过。
