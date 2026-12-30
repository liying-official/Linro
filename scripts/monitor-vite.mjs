// SPDX-License-Identifier: AGPL-3.0-only
import { fileURLToPath } from 'node:url';

export const globeAssetsAlias = {
  find: '@globe-assets',
  replacement: fileURLToPath(new URL('../node_modules/three-globe/example/img', import.meta.url)),
};

/** Use the bundled theme styles for both CSP-protected builds. */
export function stripRuntimeStyleInject() {
  return {
    name: 'linro-csp-strip-style-inject',
    transform(code, id) {
      if (!/[/\\]node_modules[/\\](?:globe\.gl|three-render-objects|float-tooltip)[/\\]/.test(id))
        return null;
      if (!/\bstyleInject(?:\$\d+)?\s*\(/.test(code)) return null;
      const injectors = this.parse(code).body.filter(
        (node) =>
          node.type === 'FunctionDeclaration' &&
          /^styleInject(?:\$\d+)?$/.test(node.id?.name ?? ''),
      );
      if (!injectors.length)
        this.error('Could not neutralize a globe runtime stylesheet injector.');
      let safe = code;
      for (const { body } of injectors.reverse()) {
        safe = safe.slice(0, body.start) + '{}' + safe.slice(body.end);
      }
      return safe;
    },
  };
}
