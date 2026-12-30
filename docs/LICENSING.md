# Linro v1.0.2 许可证与对应源码

[English](LICENSING.en-US.md) · [README](../README.md) · [发布说明](RELEASE.md)

Linro 整体采用 **AGPL-3.0-only**，即 GNU Affero General Public License 第 3 版。以仓库的 [LICENSE](./licenses/LICENSE.txt) 为准，不含“或更新版本”。项目的 [NOTICE](./licenses/NOTICE.txt) 记录改编和署名。第三方组件仍适用各自的许可证。

## 发行文件需要保留什么？

| 内容 | 版本及许可通知 |
| --- | --- |
| Linro | [AGPL-3.0-only 原文](./licenses/LICENSE.txt) · [NOTICE](./licenses/NOTICE.txt) |
| TailAdmin React 适配 | v2.4.0，固定修订见 NOTICE。[MIT 原文](./licenses/TailAdmin-MIT.txt) |
| Recharts 和 Globe.gl | [Recharts 3.10.1](./licenses/Recharts-MIT.txt) 与 [Globe.gl 2.46.2](./licenses/GlobeGL-MIT.txt) 均为 MIT |
| React 与交互组件 | React、React DOM、React Is 19.3.0，dnd kit 核心 6.3.1、排序 10.0.0、工具 3.2.2，React DayPicker 10.0.3，均为 MIT |
| 地球与图表依赖 | three-globe 2.45.7、Three.js 0.187.0、D3 模块及其他实际打包依赖，见[完整清单与文本](./licenses/UI-Notices.txt) |
| 样式及构建辅助 | Tailwind CSS 4.3.3、Vite 7.3.8 核心许可，以及此前随包保留的 tslib 0BSD 文本，见同一清单 |

当前 Admin 与静态演示各有 67 个 npm 包贡献了浏览器 JavaScript。两份清单相同，包含 47 个 MIT、17 个 ISC、一个 Apache-2.0、一个 Unlicense，以及一个可选 MPL-2.0 或 Apache-2.0 的包。清单按相同许可文本合并列出包名，保留 DOMPurify 的两份许可文本和 es-toolkit、h3-js 的附加通知。完整的依赖及版本关系仍以 `package-lock.json` 为准。

`scripts/monitor-vite.mjs` 在构建时移除 globe.gl、three-render-objects 和 float-tooltip 的运行时样式注入。地图图片和数据来源见[源码导航](SOURCES.md)。设计参考与实际引入的软件见[界面设计](DESIGN.md)。单独分发演示时，请附上 `docs/licenses/` 和对应源码获取方式。

## 如何复核依赖？

安装锁定依赖后，运行 `node scripts/build-ui-notices.mjs --check` 和 `npm run build:docs -- --check`。前者检查实际进入浏览器的模块和附加通知，后者核对离线手册和许可证副本。更新方法见[发布说明](RELEASE.md)。

Wrangler、TypeScript、Marked、Prettier 等开发工具不随浏览器 JavaScript 一起分发。若另行打包开发环境、平台二进制或依赖目录，请按实际分发内容另行核对。自动清单不判定许可兼容性，也不能证明每项素材的独立授权。

## 对外提供服务时，源码入口有什么用？

AGPL 第 13 节涉及修改版本通过网络与用户交互时提供对应源码的要求。请按实际使用、修改和分发方式阅读完整条款，提供运行版本的完整对应源码及所需构建、安装材料。

`source_url` 映射到两个 Worker 的 `SOURCE_URL`，可出现在管理界面和公开保护页面，并在安全包装响应中添加 `Link` 头，关系为 `describedby`。

**填写地址不会自动上传或验证源码。** 你需要自己确认地址可访问、内容对应运行版本，而且足以按说明构建。尽量指向固定标签、提交或发布包，不只指向不断变化的默认分支。

## 地址怎么填？

地址需要 HTTPS，最长 2,048 字符；不含用户名、密码、查询参数、片段、空白或反斜线；不能用当前管理域名或短链域名。公共模板故意留空，`preflight` 会提醒，但不会代替许可判断。

公开源码时仍须保密账户配置、用户数据、数据库和密钥。提供公共模板与依赖锁文件即可让别人填写自己的配置，不需要交出你的部署凭据。实际义务有疑问时，可就具体情况寻求合格专业意见。
