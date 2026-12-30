# Where the documentation comes from

[简体中文](SOURCES.md) · [Guide](GUIDE.en-US.md) · [API](API.en-US.md)

This documentation describes the packaged **Linro v1.0.2** source. A website's current default branch or a running deployment can differ. When checking a statement, start with the matching file below.

## Find the right implementation

| You are checking… | Look in… |
| --- | --- |
| Version, dependencies, available commands | `package.json`, `package-lock.json`, `packages/shared/src/platform.ts` |
| Deployment fields, defaults, validation | `scripts/config-lib.mjs`, `scripts/configure.mjs`, `scripts/preflight.mjs` |
| Worker entry points and public templates | `apps/admin/wrangler.jsonc`, `apps/redirect/wrangler.jsonc`, each Worker's `index.ts` |
| API paths and required scopes | `apps/admin/src/worker/api.ts` and the adjacent `*-api.ts` modules |
| Roles, token permissions, ownership | `apps/admin/src/worker/auth.ts` |
| Field normalization and destination policy | `apps/admin/src/worker/link-fields.ts`, `packages/shared/src/validation.ts`, `policy.ts`, `destination.ts` |
| Lists, cursor paging, archived counts | `apps/admin/src/worker/link-list.ts`, `list-pagination.ts`, `audit-api.ts`, `stats-archive.ts` |
| Live statistics and rollup checkpoints | `apps/admin/src/worker/analytics.ts`, `analytics-provider.ts`, `analytics-rollup.ts` |
| Passwords, browser checks, and route caching | `apps/redirect/src/`, `packages/shared/src/link-password.ts`, `browser-check.ts`, `radar-asn.ts`, `vpn-latency.ts`, `redirect-cache.ts` |
| Dashboard, import/export, language strings | `apps/admin/src/web/` |
| Static practice demo | `apps/demo/` and generated `docs/demo/` |
| Database schema and upgrades | All seven files in `migrations/`, from `0001_initial.sql` through `0007_link_edit_version.sql` |
| Offline documentation and source packaging | `scripts/build-docs.mjs`, `scripts/package-source.mjs` |
| Verification | `tests/`, `scripts/runtime-toolchain.mjs`, `scripts/check-deployment.mjs` |

The interface uses sky-blue `#87CEEB`, white `#FFFFFF`, and dark text `#0D394A`. See `apps/admin/src/web/styles.css`, `tailadmin/theme.css`, and `apps/redirect/src/public-pages.ts`. If you change colors, check contrast and keyboard focus visibility; the color list alone is not an accessibility certification.

## Cloudflare's own references

These links explain the platform. Linro's source determines which platform features this application actually uses. Platform pages and account capabilities can change, so check the current page before changing production settings.

- [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/)
- [Workers Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
- [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)
- [D1 export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
- [D1 pricing and row metrics](https://developers.cloudflare.com/d1/platform/pricing/)
- [KV pricing](https://developers.cloudflare.com/kv/platform/pricing/)
- [Analytics Engine](https://developers.cloudflare.com/analytics/analytics-engine/)
- [Access service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)
- [Radar token setup](https://developers.cloudflare.com/radar/get-started/first-request/)
- [Request metadata, including connection RTT](https://developers.cloudflare.com/workers/runtime-apis/request/)
- [WebSocket API](https://developers.cloudflare.com/workers/runtime-apis/websockets/) · [Performance and timers](https://developers.cloudflare.com/workers/runtime-apis/performance/)
- [Wrangler Worker commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/)

These references do not certify that a particular account, DNS record, secret, or deployment works. Use the [guide's verification steps](GUIDE.en-US.md) for the instance you operate.

## Interface and packaging

See [release highlights](CHANGELOG.en-US.md) and [interface design](DESIGN.md). Live Monitor uses `apps/admin/src/web/pages/MonitorPage.tsx` and `apps/admin/src/web/monitor/`. The demo simulator is in `apps/demo/src/store.mjs`. `scripts/build-ui-notices.mjs` reads the locked packages and Vite output to prepare [browser dependency notices](./licenses/UI-Notices.txt).

## Live monitor map data

`packages/shared/data/cloudflare-colos.json` records edge codes and city labels checked on 2026-12-10 against Cloudflare Status's geographic components. A code gets a map position when it matches a single IATA airport in the same country or territory and the airport is listed as open. The airport coordinates serve as approximate map reference points. [Cloudflare Status Components API](https://www.cloudflarestatus.com/api/v2/components.json) · [OurAirports coordinates snapshot](https://github.com/davidmegginson/ourairports-data/blob/c1720553ddbf2cb743b1ddc01b5092f9a0e59a79/airports.csv) · [OurAirports public domain terms](https://ourairports.com/data/)

Cloudflare provides mainland China service through its separately subscribed China Network. The bundled map omits mainland China and codes without a verified airport match. Preview and the static demo share the bundled map. Actual visits still retain their colo in statistics and in the feed. [Cloudflare China Network](https://developers.cloudflare.com/china-network/)

The day and night images come from `example/img/earth-day.jpg` and `example/img/earth-night.jpg` in the locked `three-globe@2.45.7` package. The build serves fingerprinted local copies. Compare the [upstream day/night example](https://github.com/vasturiano/three-globe/blob/master/example/day-night-cycle/index.html). Package provenance alone does not establish original imagery authorship or separate public-domain status. `monitor-preview-origins.json` supplies fictional visits, not actual visitor locations or routing decisions.

## License sources

The authoritative project license is [LICENSE](./licenses/LICENSE.txt). Attribution and fixed upstream references are in [NOTICE](./licenses/NOTICE.txt). See the MIT notices for [TailAdmin](./licenses/TailAdmin-MIT.txt), [Recharts](./licenses/Recharts-MIT.txt), and [Globe.gl](./licenses/GlobeGL-MIT.txt). The beginner explanation in [Licensing](LICENSING.en-US.md) does not replace those texts.
