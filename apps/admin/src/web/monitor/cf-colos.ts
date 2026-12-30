// SPDX-License-Identifier: AGPL-3.0-only
import { cloudflareColo, coordinates } from '../../../../../packages/shared/src/geo';
import catalogue from '../../../../../packages/shared/data/cloudflare-colos.json' with { type: 'json' };
import type { CloudflareEdgeColo } from './monitor-types';

// Codes and city labels were checked against Cloudflare Status. Coordinates
// are airport reference points. The dated sources are recorded in the data file.
export const CLOUDFLARE_COLO_LIST: readonly CloudflareEdgeColo[] = catalogue.locations;
export const CLOUDFLARE_COLOS: ReadonlyMap<string, CloudflareEdgeColo> = new Map(
  CLOUDFLARE_COLO_LIST.map((entry) => [entry.colo, entry]),
);

export function resolveCloudflareEdge(
  rawColo: string,
  explicitLat?: number,
  explicitLon?: number,
): CloudflareEdgeColo | null {
  const code = cloudflareColo(rawColo.trim());
  const known = CLOUDFLARE_COLOS.get(code);
  const location = coordinates(explicitLat, explicitLon);
  if (code && location)
    return { ...(known ?? { colo: code, city: code, country: 'XX' }), ...location };
  return known ?? null;
}
