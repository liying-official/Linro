# Linro v1.0.2：制作可公开的源码包

[English](RELEASE.en-US.md) · [安全检查](SECURITY.md) · [许可证](LICENSING.md)

当前发布版本为 **v1.0.2**。公开说明见[更新摘要](CHANGELOG.md)。在独立副本中使用未填写的公共配置和锁定依赖，保留实际部署目录中的配置、数据库和密钥。

## 1. 核对公开文件

- [更新摘要](CHANGELOG.md) 与 [English highlights](CHANGELOG.en-US.md) 只记录面向使用者的变更及升级要点。维护记录、日志和备份放在发布目录之外。
- 业务示例使用 `example.com`、`example.net`、`example.org` 或 `.example`。IP 示例使用文档专用地址。本地开发使用回环地址。测试包含私网、保留网段及符合 Cloudflare Access 格式的模拟值，用于离线校验，不对应某个已配置的部署。
- 保留 Cloudflare 官方 API、项目公开页面、依赖注册表和上游许可署名。检查演示资源、图片元数据与拟发布的提交历史。已跟踪的配置即使后来加入忽略清单也仍需单独检查。

## 2. 重建并验证

变更管理界面、演示数据或地图资源后运行 `npm run build:demo`。依赖或打包方式变化后，运行 `node scripts/build-ui-notices.mjs` 更新浏览器许可清单。该命令对 Admin 和演示执行内存构建，不写入两套页面产物。

修改 README、手册或许可后运行 `npm run build:docs`。它重建 `docs/index.html`，并把项目许可、NOTICE、三份独立 MIT 通知和合并的浏览器许可清单同步至 `docs/licenses/`。保留整个发布目录，以便离线阅读时也能打开示例和 Markdown 原文。

在完整源码目录中检查以下命令，运行前确认两份 Wrangler 文件仍是公共模板。

```bash
npm ci
npm run toolchain:versions
npm run check
npm run format:check
npm test
npm run test:runtime
npm run build
npm run build:demo
node scripts/build-ui-notices.mjs --check
npm run build:docs -- --check
npm run test:browser
npm run deploy:dry-run
```

Linux 上另运行 `npm run test:disconnect` 验证连接取消。浏览器测试需要 Chrome 或 Chromium，可以用 `CFL_CHROMIUM_PATH` 指定浏览器。模拟发布只构建 Worker，不会切换流量。

## 3. 生成发布目录

```bash
npm run package:source
```

默认输出是 `release/Linro-v1.0.2/`，不能已存在。要换一个新目录：

```bash
npm run package:source -- --out release/Linro-v1.0.2-public
```

打包器使用 Node 内置模块，按受控清单收录文件，不安装依赖、不自动构建、不部署，也不覆盖已有输出。它会排除 `node_modules/`、`.local/`、`.wrangler/`、`dist/`、私有 `deployment.json`、常见环境变量文件、私钥、数据库文件以及指定名称或扩展名的备份，并拒绝选中路径中的符号链接。

公共模板有固定 SHA-256 校验，防止把已填真实账户的 Wrangler 配置误当模板发布。打包完成后，另行扫描发布目录中的凭据模式，并人工复核正文、生成文件、图片及拟公开的提交历史。

## 4. 核对后再压缩

发布目录里的 `MANIFEST.sha256` 记录除自身外每个文件的哈希。它能发现内容是否改变，不能证明作者身份。在对应发布目录中执行：

```bash
sha256sum -c MANIFEST.sha256
```

Windows 可使用兼容清单的 SHA-256 工具，或逐项用 `Get-FileHash -Algorithm SHA256` 核对。修改发行文件后，重新打包并核对新清单。

只压缩已审阅的输出目录。独立文档包若有自己的清单，那份清单只属于文档包，不能拿来替换完整源码清单。必须保留 `LICENSE`、`NOTICE` 和 `LICENSES/` 的通知。上传 GitHub Release 或设置 `source_url` 前，确认文件确实对应要运行的版本。
