# Prepare a public Linro release

[简体中文](RELEASE.md) · [Security](SECURITY.en-US.md) · [Licensing](LICENSING.en-US.md)

The current release is **v1.0.2**. See the [public highlights](CHANGELOG.en-US.md). Work in an isolated copy with public configuration templates and the committed lockfile. Preserve the settings, secrets and data of operational installations.

## 1. Check the public files

- Keep the [English highlights](CHANGELOG.en-US.md) and [Chinese summary](CHANGELOG.md) focused on user-visible changes and upgrade steps. Store maintenance records, logs and backups outside the published directory.
- Examples use reserved names such as `example.org` and documentation IP ranges. Local services bind to loopback. Offline tests also use private or special address ranges and mock Cloudflare Access issuer names to exercise validation. Those values do not describe an operator installation.
- Retain official provider URLs, public project links, the dependency registry and third-party credits. Review the generated demo, image metadata and outgoing Git history. Ignore rules do not remove tracked files.

## 2. Rebuild and check

Run `npm run build:demo` after changing the shared UI, demo data or map assets. Run `node scripts/build-ui-notices.mjs` when dependencies or bundling change. This command builds both browser applications in memory and writes the notice inventory.

Run `npm run build:docs` after editing README files, the handbook or license sources. It rebuilds `docs/index.html` and synchronizes the project license, NOTICE, three standalone MIT notices and the combined browser notices to `docs/licenses/`. Keep the full distribution together so offline links to examples and original Markdown files also work.

Verify the following from the complete source folder with public Wrangler templates.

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

Run `npm run test:disconnect` on Linux to check connection cancellation. Browser tests require Chrome or Chromium. Use `CFL_CHROMIUM_PATH` for a custom executable location. The deployment dry run builds both Workers without switching traffic.

## 3. Stage the files to publish

```bash
npm run package:source
```

The default output is `release/Linro-v1.0.2/`. To choose another new output directory:

```bash
npm run package:source -- --out release/Linro-v1.0.2-public
```

The directory must not already exist. The script uses Node built-ins and does not install dependencies, build the application, or contact Cloudflare. It selects explicit root files and permitted file types in controlled directories, rejects selected symlinks, and excludes local state, dependencies, deployment configuration, common secret files, database files, keys, recognized backup names and extensions, and ordinary generated build directories. The reviewed demo and offline docs are intentional publication assets.

The packager verifies the known hashes of the three public configuration templates. After staging, run a separate credential scan over the release directory and review the text, generated files, images, and commit history intended for publication.

## 4. Verify and archive the staged output

Each staged file except the manifest itself is listed in `MANIFEST.sha256`. From the staged directory, on a system with `sha256sum`:

```bash
sha256sum -c MANIFEST.sha256
```

On Windows, use a compatible manifest verifier or compare **every** entry with `Get-FileHash -Algorithm SHA256`. One file hash does not verify the complete archive. A manifest detects changed bytes; it is not an author's signature.

Archive only this reviewed staged directory. After any file changes, stage again so its manifest is fresh. Keep internal review notes and execution logs outside the public package. Preserve `LICENSE`, `NOTICE`, and all inherited license texts.

If you also publish a documentation-only ZIP, give it its own manifest covering only that ZIP's files. Do not replace the full source manifest with a documentation manifest. A documentation-only archive cannot substitute for the complete source offered for the running application.
