# Linro v1.0.2 文档与源码导航

[English](SOURCES.en-US.md) · [部署指南](GUIDE.md) · [API](API.md)

不确定文档里的某句话从哪里来？先找本版源码，再查 Cloudflare 平台资料。应用的字段、默认值与命令以随包 **v1.0.2** 为准；平台的套餐、界面与限制以当前官方说明为准。

## 在源码里找什么？

| 想知道什么 | 先看这些文件或目录 |
| --- | --- |
| 公开更新摘要 | [当前版本](CHANGELOG.md) |
| 版本、Node 要求、可执行命令 | `package.json`、`package-lock.json`、`packages/shared/src/platform.ts` |
| 公共配置、默认值、绑定、预检查 | `deployment.example.json`、`scripts/config-lib.mjs`、`scripts/configure.mjs`、`scripts/preflight.mjs` |
| 管理 API 路由与权限 | `apps/admin/src/worker/api.ts`、`auth.ts`，以及同目录的 `*-api.ts` |
| 分页与统计 | `link-list.ts`、`list-pagination.ts`、`analytics.ts`、`analytics-provider.ts`、`analytics-rollup.ts`、`stats-archive.ts` |
| 链接字段、目标和密码规则 | `apps/admin/src/worker/link-fields.ts`、`packages/shared/src/validation.ts`、`policy.ts`、`destination.ts`、`link-password.ts` |
| 公开访问、密码页和浏览器检查 | `apps/redirect/src/`、`packages/shared/src/browser-check.ts`、`radar-asn.ts`、`vpn-latency.ts` |
| 管理界面、导入导出 | `apps/admin/src/web/`，交互细节见[设计说明](DESIGN.md) |
| 实时监控与演示数据 | `apps/admin/src/web/pages/MonitorPage.tsx`、`apps/admin/src/web/monitor/`、`packages/shared/data/`、`apps/demo/src/store.mjs` |
| 前端依赖与许可 | `scripts/build-ui-notices.mjs`、`package-lock.json`、[浏览器依赖通知](./licenses/UI-Notices.txt) |
| 静态演示 | `apps/demo/`，输出 `docs/demo/` |
| 数据库结构与升级 | `migrations/0001_initial.sql` 至 `0007_link_edit_version.sql` |
| 离线文档生成 | `scripts/build-docs.mjs`，使用锁定的 Markdown 构建依赖，输出 `docs/index.html` |
| 源码发布与验证 | `scripts/package-source.mjs`、`scripts/runtime-toolchain.mjs`、`scripts/check-deployment.mjs`、`tests/` |

界面主色为天空蓝 `#87CEEB`、白色 `#FFFFFF`，文字使用深色 `#0D394A`；样式来源是 `apps/admin/src/web/styles.css`、`tailadmin/theme.css` 与 `apps/redirect/src/public-pages.ts`。修改配色时同时检查文字对比度和焦点提示。

中英文 Markdown 是文档的编辑源。修改后运行 `npm run build:docs` 生成离线 HTML；不要手工编辑 HTML 里的重复正文。生成器所用 Markdown 解析器只参与文档构建，不进入 Worker 或管理界面运行包。

## Cloudflare 官方资料

| 主题 | 官方入口 |
| --- | --- |
| Worker 域名和证书 | [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) |
| Worker secret | [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) |
| 运行时兼容行为 | [Compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) |
| HTTP 请求和连接信息 | [Request](https://developers.cloudflare.com/workers/runtime-apis/request/) |
| WebSocket 与服务端计时 | [WebSocket API](https://developers.cloudflare.com/workers/runtime-apis/websockets/) · [Performance and timers](https://developers.cloudflare.com/workers/runtime-apis/performance/) |
| Access 后台保护 | [Self-hosted applications](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) |
| Access 自动化身份 | [Service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) |
| D1 升级 | [Migrations](https://developers.cloudflare.com/d1/reference/migrations/) |
| D1 行数和空间 | [Pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [Limits](https://developers.cloudflare.com/d1/platform/limits/) |
| KV 用量 | [KV pricing](https://developers.cloudflare.com/kv/platform/pricing/) |
| Analytics 查询令牌与 SQL | [SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/) |
| Radar 令牌与 ASN | [First request](https://developers.cloudflare.com/radar/get-started/first-request/) · [ASN API](https://developers.cloudflare.com/api/radar/entities/asns/methods/get/) |
| 限流行为 | [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) |
| 版本上传与上线 | [Versions and deployments](https://developers.cloudflare.com/workers/versions-and-deployments/) |
| 静态资源计费 | [Workers Static Assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) |

这些资料说明平台机制，不证明某个真实部署已经配置正确。仍需核对自己的账户、绑定、DNS、身份策略和用量。

## 实时监控的地图数据

`packages/shared/data/cloudflare-colos.json` 记录了 2026-12-10 核对的节点代码和城市名称。节点代码取自 Cloudflare Status 的地理区域组件。当同一国家或地区有唯一匹配且未标记为关闭的 IATA 机场时，地图使用该机场的公开坐标作为参考。这些坐标只用于地图定位。 [Cloudflare Status 组件 API](https://www.cloudflarestatus.com/api/v2/components.json) · [OurAirports 坐标快照](https://github.com/davidmegginson/ourairports-data/blob/c1720553ddbf2cb743b1ddc01b5092f9a0e59a79/airports.csv) · [OurAirports 公有领域声明](https://ourairports.com/data/)

中国大陆节点属于单独订阅的 China Network。内置快照省略大陆节点和无法核实机场位置的节点，预览与静态演示共享这份快照。真实请求的统计和访问记录仍保留对应的 colo。 [Cloudflare China Network](https://developers.cloudflare.com/china-network/)

昼夜纹理取自锁定的 `three-globe@2.45.7` 包中 `example/img/earth-day.jpg` 和 `example/img/earth-night.jpg`，由构建工具复制为带指纹的本地资源。可对照[上游昼夜示例](https://github.com/vasturiano/three-globe/blob/master/example/day-night-cycle/index.html)。该路径说明文件来源，无法据此认定原始摄影者或图像另有公有领域授权。`monitor-preview-origins.json` 用于生成模拟访问，不代表真实用户或请求路由。

许可证权威原文见 [LICENSE](./licenses/LICENSE.txt)，第三方归属见 [NOTICE](./licenses/NOTICE.txt)，操作说明见 [LICENSING](LICENSING.md)。
