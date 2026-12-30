# Licensing and sharing the source

[简体中文](LICENSING.md) · [README](../README.en-US.md) · [Release guide](RELEASE.en-US.md)

Linro as a whole uses **AGPL-3.0-only**, GNU Affero General Public License version 3, without the “or any later version” option. Read the [full license](./licenses/LICENSE.txt) and [NOTICE](./licenses/NOTICE.txt). Third-party code retains its own terms.

## Which notices accompany a release?

| Material | Version and notice |
| --- | --- |
| Linro | [AGPL-3.0-only](./licenses/LICENSE.txt) and [NOTICE](./licenses/NOTICE.txt) |
| TailAdmin React adaptation | v2.4.0, with the exact revision in NOTICE and the [MIT license](./licenses/TailAdmin-MIT.txt) |
| Recharts and Globe.gl | [Recharts 3.10.1](./licenses/Recharts-MIT.txt) and [Globe.gl 2.46.2](./licenses/GlobeGL-MIT.txt), both MIT |
| React and editor controls | React, React DOM and React Is 19.3.0, dnd kit core 6.3.1, sortable 10.0.0, utilities 3.2.2 and React DayPicker 10.0.3, all MIT |
| Globe and charts | three-globe 2.45.7, Three.js 0.187.0, D3 modules and the other bundled packages in the [full inventory and texts](./licenses/UI-Notices.txt) |
| Styles and browser helpers | The same file includes Tailwind CSS 4.3.3, the Vite 7.3.8 core license and the previously supplied tslib 0BSD notice |

The current Admin and demo JavaScript bundles each contain code from the same 67 npm packages. Their metadata lists 47 MIT, 17 ISC, one Apache-2.0, one Unlicense and one package offered under MPL-2.0 OR Apache-2.0. The inventory groups identical license texts. It includes both DOMPurify license texts and the additional es-toolkit and h3-js notices. See `package-lock.json` for the entire dependency graph.

`scripts/monitor-vite.mjs` removes runtime style injection from globe.gl, three-render-objects and float-tooltip during the build. See [data and image provenance](SOURCES.en-US.md) and [design references](DESIGN.md). When distributing the demo separately, include `docs/licenses/` and access to its corresponding source.

## Verify dependency notices

After installing the locked dependencies, run `node scripts/build-ui-notices.mjs --check` and `npm run build:docs -- --check`. These check the browser modules and additional credits, then the offline handbook and license copies. See the [release guide](RELEASE.en-US.md) for regeneration.

The browser JavaScript does not distribute development tools such as Wrangler, TypeScript, Marked and Prettier. Review their terms separately if shipping a toolchain, platform binaries or a dependency directory. An automated inventory cannot establish license compatibility or separate rights to every asset.

## What is “Corresponding Source”?

For a modified version used over a network, AGPL section 13 addresses offering Corresponding Source to the people interacting with it. Review the full license for your use and distribution. In practical terms, publish the source matching the actual running version, together with required build and installation material. A moving default branch may no longer describe the deployed code.

Publish clean templates and the lockfile, while keeping account settings, databases, passwords, and private keys out of the release. See [Security](SECURITY.en-US.md) and [Release](RELEASE.en-US.md).

## Tell Linro where that source lives

Set `source_url` in your private deployment configuration. It becomes `SOURCE_URL` on both Workers. When present, Linro can show a source link in the dashboard and public protection pages and add a `Link` response header with `rel="describedby"`.

Use a public HTTPS URL for the deployed revision or release. It must be at most 2,048 characters, have no credentials, query, fragment, whitespace, or backslashes, and use a host different from this deployment's admin and short-link hosts.

Public templates deliberately leave the value empty. Fill it before production use. `preflight` warns when it is empty; it does not upload source or prove that a nonempty URL is reachable, complete, reproducible, or legally sufficient. Verify the published source yourself. For a specific legal uncertainty, consult a qualified adviser using the complete license and deployment facts.
