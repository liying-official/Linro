// SPDX-License-Identifier: AGPL-3.0-only

export type MonitorStreamMode = 'cloudflare' | 'fetch' | 'sse' | 'websocket';

export type TrafficOutcome = 'ok' | 'blocked' | 'error';

/** Cloudflare 响应边缘数据中心（PoP / IATA colo） */
export interface CloudflareEdgeColo {
  colo: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
}

/** A visit can be counted and listed even when its map coordinates are unavailable. */
export interface VisitorTrafficEvent {
  id: string;
  ip?: string;
  hostname?: string;
  slug?: string;
  agent?: string;
  device?: string;
  outcome: TrafficOutcome;
  statusCode?: number;
  eventType?: string;
  city: string;
  country: string;
  lat: number | null;
  lon: number | null;
  colo: string;
  edgeCity: string;
  edgeCountry: string;
  edgeLat: number | null;
  edgeLon: number | null;
  timestamp: number;
}

export interface MappedTrafficEvent extends VisitorTrafficEvent {
  lat: number;
  lon: number;
  edgeLat: number;
  edgeLon: number;
}

export function hasMapRoute(event: VisitorTrafficEvent): event is MappedTrafficEvent {
  return (
    event.lat !== null && event.lon !== null && event.edgeLat !== null && event.edgeLon !== null
  );
}

export interface LiveEstimates {
  total: number;
  countries: Array<{ country: string; requests: number }>;
  pulse: { end_second: number; requests: number[] };
}

export interface LiveStatsResponse {
  available: boolean;
  reason?: string;
  source?: string;
  minutes?: number;
  estimates?: LiveEstimates;
  events: Array<{
    id?: string;
    timestamp: number;
    ip?: string;
    hostname?: string;
    slug?: string;
    agent?: string;
    device?: string;
    outcome?: TrafficOutcome;
    status_code?: number;
    event_type?: string;
    country: string;
    city: string;
    colo: string;
    lat: number | null;
    lon: number | null;
    edge_lat?: number;
    edge_lon?: number;
  }>;
  viewer_edge?: {
    colo: string;
    country: string;
    city: string;
    lat: number | null;
    lon: number | null;
  } | null;
}

export interface SolarPosition {
  lat: number;
  lon: number;
  utcIso: string;
}

export interface HoveredGlobeInfo {
  kind: 'visitor' | 'edge' | 'arc';
  event?: MappedTrafficEvent;
  edge?: CloudflareEdgeColo & { hits: number };
  screenX: number;
  screenY: number;
}

export interface GlobeTelemetry {
  fps: number;
  activeArcs: number;
  activeEdges: number;
  autoOrbit: boolean;
  webglAvailable: boolean;
  solar: SolarPosition;
}

export interface PulsePoint {
  second: string;
  requests: number;
}

export interface RegionRankPoint {
  code: string;
  name: string;
  requests: number;
  share: number;
}
