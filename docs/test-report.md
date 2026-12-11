# 验证报告 — 2026-12-11

结论：社区预览 SDK 已完成本地自动化与原生编译验证；**真实华为沙盒支付、真实 RevenueCat 权益同步、设备安装和生产可用性仍未完成验证**。

## 已执行

| 检查 | 实际结果 | 验证边界 |
| --- | --- | --- |
| 严格 TypeScript 编译 | 通过 | 核心 SDK 类型与声明输出 |
| 自动化测试（Node 25.8.1） | **116 / 116 通过，0 失败、0 跳过** | 核心、原生适配层、加密、桥接、配置、HTTP 集成 |
| 兼容测试（Node 22.22.1） | **116 / 116 通过，0 失败、0 跳过** | 相同测试集，含 Node SQLite 与独立服务启动 |
| 实现代码覆盖率 | 行 **99.12%**，分支 **90.23%**，函数 **100%** | 仅统计实际加载的 core/native/server 实现；不等于真机或商店覆盖率 |
| 依赖安全审计 | **0 个已知漏洞** | 执行时的 npm audit 数据库结果，不是安全审计认证 |
| HAR 原生构建 | **BUILD SUCCESSFUL** | DevEco / HarmonyOS 6.1.1(24)，ArkTS 编译及 HAR 打包 |
| HAR 消费者构建 | **BUILD SUCCESSFUL** | 示例 App 安装打包后的 HAR 文件依赖，编译并生成未签名 HAP |
| 桥接分发包消费 | 通过 | 独立临时项目安装 tarball，在 Node 22 加载全部公开导出并打开 SQLite |
| 桥接服务启动 | 通过 | 临时文件配置、实际 loopback HTTP 服务、有效/无效认证 |
| SDK HTTP 调用链 | 通过 | 实际本地 socket，华为/RevenueCat 上游为模拟响应；JWS 是真实签名 |
| 真实服务检查脚本 | **BLOCKED，退出码 2** | 未配置独立沙盒桥接地址和应用登录 token；没有发起真实商店/RC 写入 |
| GitHub Actions | 已提供配置 | 本表记录公开前本地验证；云端结果以 GitHub Actions 为准 |

## 主要行为验证

- 未初始化、登录失败和重新配置失败不会沿用旧账号。
- 重复点击及购买中退出/换账号被拒绝；客户端无法指定另一个 customer ID。
- 购买后先验单、持久化、RevenueCat 同步和权益读取，再确认华为发货。
- 用户取消、凭证异常、桥接失败、错误商品/账号、响应格式错误均不会确认发货。
- 华为确认失败返回可恢复错误；已发货错误按幂等成功处理。
- 恢复查询覆盖两种支持类型的全部分页，去重凭证；死循环分页和部分失败会明确报错。
- 使用临时根证书、中间证书及华为用途 OID 叶子证书生成 ES256 JWS；拒绝篡改、错误算法、不受信任根、无效证书、未来签名时间及错误 scope。
- 历史凭证不能直接发放权益；当前华为订单或订阅状态必须再次查询并验签。
- 验证非消耗型、订阅生效/过期/扣费重试/撤销、取消续费但尚未到期、退款及环境隔离。
- SQLite 保存归属及待同步记录；RevenueCat 不可用后重启恢复时重新查询当前退款状态，避免重放旧权益。
- 通知签名和 scope 验证、收件持久化、事件 ID 去重、未知归属延后处理、后台重新验单。
- RevenueCat 状态先于付款上报；付款/退款使用不同稳定 ID，退款使用负金额。
- 单进程桥接为重新查询结果分配持久化递增版本，处理订单签名时间未变化的订阅状态变化。

## 构建提示

本机 Hvigor 对合法的 `0.1.0` 预览版本发出 SemVer 警告；检查其实现发现校验正则要求非零主版本。未为消除警告虚报为稳定 1.0 版本，OHPM 远程发布兼容性尚未验证。

还存在兼容旧商品价格字段的 deprecated 提示，以及示例 `loadContent` 的异常处理提示。HAR 和 HAP 均构建成功。HAP 未设置签名，不能据此声称真机安装启动成功。

源码路径包含中文，脚本使用独立英文临时目录构建。没有修改 Landlady 或复用其线上配置。

## 待完成的真实验证

1. 独立华为测试应用：App ID、包名、签名、已可查询的商品、沙盒测试账号及 IAP 服务端配置。
2. 独立 RevenueCat External Billing Provider：专用密钥、商品与 Entitlement 映射。
3. 在 HTTPS 服务中接入应用真实认证，并部署持久化桥接及通知/对账任务。
4. 真机安装，完成购买、确认发货、恢复、续费、取消、到期、退款和关闭 App 后的通知验收。
5. 独立读回华为订单与 RevenueCat 权益及付款记录，留存脱敏证据。
6. 与 RevenueCat 确认该外部 Provider 集成路线及贡献接收要求。

公开仓库：https://github.com/Createitv/purchases-harmonyos 。本报告记录公开前本地验证；尚未创建 RevenueCat 上游 Issue/PR、发布 OHPM 或部署支付服务。

## 证据文件

- `verification/node25-tests.log`
- `verification/node22-tests.log`
- `verification/native-build.log`
- `verification/npm-audit.json`
- `verification/live-check.json`
- `verification/artifact-manifest.json`

构建产物在 `artifacts/`；该目录和本地依赖不纳入 Git。
