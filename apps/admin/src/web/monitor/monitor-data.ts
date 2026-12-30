// SPDX-License-Identifier: AGPL-3.0-only
import { cloudflareColo, coordinates } from '../../../../../packages/shared/src/geo';
import previewOrigins from '../../../../../packages/shared/data/monitor-preview-origins.json' with { type: 'json' };
import { CLOUDFLARE_COLO_LIST, resolveCloudflareEdge } from './cf-colos';
import type { TrafficOutcome, VisitorTrafficEvent } from './monitor-types';

export const COUNTRY_LABELS: Record<string, { zh: string; en: string }> = {
  US: { zh: '美国', en: 'United States' },
  JP: { zh: '日本', en: 'Japan' },
  SG: { zh: '新加坡', en: 'Singapore' },
  GB: { zh: '英国', en: 'United Kingdom' },
  DE: { zh: '德国', en: 'Germany' },
  FR: { zh: '法国', en: 'France' },
  NL: { zh: '荷兰', en: 'Netherlands' },
  KR: { zh: '韩国', en: 'South Korea' },
  HK: { zh: '中国香港', en: 'Hong Kong' },
  CN: { zh: '中国大陆', en: 'China' },
  TW: { zh: '中国台湾', en: 'Taiwan' },
  AU: { zh: '澳大利亚', en: 'Australia' },
  IN: { zh: '印度', en: 'India' },
  CA: { zh: '加拿大', en: 'Canada' },
  BR: { zh: '巴西', en: 'Brazil' },
  AE: { zh: '阿联酋', en: 'UAE' },
  SE: { zh: '瑞典', en: 'Sweden' },
  CH: { zh: '瑞士', en: 'Switzerland' },
  ES: { zh: '西班牙', en: 'Spain' },
  IE: { zh: '爱尔兰', en: 'Ireland' },
  PL: { zh: '波兰', en: 'Poland' },
  TH: { zh: '泰国', en: 'Thailand' },
  ID: { zh: '印度尼西亚', en: 'Indonesia' },
  MY: { zh: '马来西亚', en: 'Malaysia' },
  MX: { zh: '墨西哥', en: 'Mexico' },
  AR: { zh: '阿根廷', en: 'Argentina' },
  UY: { zh: '乌拉圭', en: 'Uruguay' },
  ZA: { zh: '南非', en: 'South Africa' },
  EG: { zh: '埃及', en: 'Egypt' },
};

function regionNames(locale: 'zh-CN' | 'en') {
  return typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(locale, { type: 'region' })
    : null;
}

const regionZh = regionNames('zh-CN');
const regionEn = regionNames('en');

export function formatCountryName(code: string, locale: 'zh-CN' | 'en'): string {
  const upper = code.toUpperCase();
  const mapped = COUNTRY_LABELS[upper];
  if (mapped) return locale === 'zh-CN' ? mapped.zh : mapped.en;
  if (/^[A-Z]{2}$/.test(upper)) {
    const formatter = locale === 'zh-CN' ? regionZh : regionEn;
    const label = formatter?.of(upper);
    if (label && label !== upper) return label;
  }
  return upper;
}

export function maskIP(ip: string): string {
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.***.${parts[3]}`;
  }
  if (ip.includes(':')) {
    const segs = ip.split(':');
    return `${segs.slice(0, 2).join(':')}:****:${segs[segs.length - 1] || '0'}`;
  }
  return ip || '—';
}

export function formatClock(date: Date, utc = false): string {
  const h = String(utc ? date.getUTCHours() : date.getHours()).padStart(2, '0');
  const m = String(utc ? date.getUTCMinutes() : date.getMinutes()).padStart(2, '0');
  const s = String(utc ? date.getUTCSeconds() : date.getSeconds()).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function formatCoords(lat: number, lon: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}°${latDir}, ${Math.abs(lon).toFixed(2)}°${lonDir}`;
}

/** 严格校验同源相对路径，守住 Linro connect-src 'self' 安全边界 */
export function validateSameOriginPath(path: string, origin: string): string | null {
  const trimmed = path.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /[\s\\]/.test(trimmed)) return null;
  try {
    const resolved = new URL(trimmed, origin);
    if (resolved.origin !== origin || resolved.pathname.startsWith('//')) return null;
    if (!['http:', 'https:'].includes(resolved.protocol)) return null;
    return resolved.pathname + resolved.search;
  } catch {
    return null;
  }
}

/** Missing map coordinates do not invalidate the traffic record. */
export function normalizeCloudflareEvent(
  raw: unknown,
  deliveryId?: string,
): VisitorTrafficEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const location = coordinates(obj.lat ?? obj.latitude, obj.lon ?? obj.lng ?? obj.longitude);
  const lat = location?.lat ?? null;
  const lon = location?.lon ?? null;

  const coloRaw =
    typeof obj.colo === 'string'
      ? obj.colo
      : typeof obj.edge_colo === 'string'
        ? obj.edge_colo
        : '';
  const edgeLocation = coordinates(obj.edge_lat ?? obj.edgeLat, obj.edge_lon ?? obj.edgeLon);
  const colo = cloudflareColo(coloRaw.trim());
  const edge = resolveCloudflareEdge(colo, edgeLocation?.lat, edgeLocation?.lon);

  const timestamp = obj.timestamp == null ? Date.now() : Number(obj.timestamp);
  if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > 8.64e15) return null;
  const country =
    String(obj.country ?? 'XX')
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 3) || 'XX';
  const city = String(obj.city ?? 'Unknown').slice(0, 64);
  const ip = typeof obj.ip === 'string' && obj.ip.trim() ? obj.ip.trim().slice(0, 64) : undefined;
  const hostname =
    typeof obj.hostname === 'string' && obj.hostname ? obj.hostname.slice(0, 253) : undefined;
  const slug = typeof obj.slug === 'string' && obj.slug ? obj.slug.slice(0, 64) : undefined;
  const agent = typeof obj.agent === 'string' && obj.agent ? obj.agent.slice(0, 48) : undefined;
  const device =
    typeof obj.device === 'string' && obj.device && obj.device !== 'none'
      ? obj.device.slice(0, 24)
      : undefined;
  const rawStatus = obj.status_code ?? obj.statusCode ?? obj.status;
  const statusCode =
    rawStatus !== undefined && Number.isFinite(Number(rawStatus)) ? Number(rawStatus) : undefined;
  const rawEventType =
    typeof obj.event_type === 'string'
      ? obj.event_type
      : typeof obj.eventType === 'string'
        ? obj.eventType
        : typeof obj.event === 'string'
          ? obj.event
          : '';
  const eventType = rawEventType ? rawEventType.slice(0, 32) : undefined;
  const rawOutcome = typeof obj.outcome === 'string' ? obj.outcome.toLowerCase() : '';
  const blockedFlag = obj.blocked === true || obj.ok === false || obj.ok === 0;
  let outcome: TrafficOutcome = 'ok';
  if (
    rawOutcome === 'blocked' ||
    obj.blocked === true ||
    statusCode === 403 ||
    (eventType && eventType.includes('blocked'))
  ) {
    outcome = 'blocked';
  } else if (
    rawOutcome === 'error' ||
    rawOutcome === 'failed' ||
    blockedFlag ||
    (statusCode !== undefined && statusCode >= 400) ||
    (eventType && eventType !== 'success' && eventType !== 'ok')
  ) {
    outcome = 'error';
  }

  const explicitId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 96) : '';
  if (obj.timestamp == null && !location && !colo && !hostname && !slug && !explicitId) return null;

  return {
    id:
      explicitId ||
      deliveryId ||
      JSON.stringify([
        obj.timestamp == null ? null : timestamp,
        hostname,
        slug,
        country,
        city,
        colo,
        lat,
        lon,
        outcome,
        statusCode,
        agent,
        device,
      ]),
    ip,
    hostname,
    slug,
    agent,
    device,
    outcome,
    statusCode,
    eventType,
    city,
    country,
    lat,
    lon,
    colo,
    edgeCity: edge?.city ?? '',
    edgeCountry: edge?.country ?? 'XX',
    edgeLat: edge?.lat ?? null,
    edgeLon: edge?.lon ?? null,
    timestamp,
  };
}

let previewSeq = 0;
const PREVIEW_IP_PREFIXES = ['192.0.2', '198.51.100', '203.0.113'] as const;

export function generatePreviewCloudflareEvent(offsetMs = 0): VisitorTrafficEvent | null {
  const slugs = ['welcome', 'guide', 'release-notes', 'regional', 'limited'];
  const agents = ['Chrome', 'Safari', 'Edge', 'Firefox', 'curl'];
  const devices = ['mobile', 'pc'];
  const ipPrefix = PREVIEW_IP_PREFIXES[Math.floor(Math.random() * PREVIEW_IP_PREFIXES.length)];
  const oct4 = Math.floor(Math.random() * 250) + 1;
  const roll = Math.random();
  const isBlocked = roll < 0.14;
  const isError = !isBlocked && roll < 0.22;

  let city: string;
  let country: string;
  let lat: number;
  let lon: number;
  let colo: string;

  if (Math.random() < 0.38) {
    const {
      city: oCity,
      country: oCountry,
      lat: oLat,
      lon: oLon,
      colo: oColo,
    } = previewOrigins[Math.floor(Math.random() * previewOrigins.length)];
    city = oCity;
    country = oCountry;
    colo = oColo;
    lat = Math.max(-70, Math.min(72, oLat + (Math.random() - 0.5) * 1.4));
    lon = oLon + (Math.random() - 0.5) * 1.6;
  } else {
    const edge = CLOUDFLARE_COLO_LIST[Math.floor(Math.random() * CLOUDFLARE_COLO_LIST.length)];
    city = edge.city;
    country = edge.country;
    colo = edge.colo;
    const angle = Math.random() * Math.PI * 2;
    const radius = 2.0 + Math.random() * 6.5;
    lat = Math.max(-70, Math.min(72, edge.lat + Math.sin(angle) * radius));
    lon =
      edge.lon + (Math.cos(angle) * radius) / Math.max(0.35, Math.cos((edge.lat * Math.PI) / 180));
  }
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;

  return normalizeCloudflareEvent({
    id: `preview-${++previewSeq}`,
    ip: `${ipPrefix}.${oct4}`,
    slug: slugs[Math.floor(Math.random() * slugs.length)],
    agent: agents[Math.floor(Math.random() * agents.length)],
    device: devices[Math.floor(Math.random() * devices.length)],
    outcome: isBlocked ? 'blocked' : isError ? 'error' : 'ok',
    status_code: isBlocked ? 403 : isError ? 404 : 301,
    event_type: isBlocked ? 'vpn_blocked' : isError ? 'not_found' : 'success',
    city,
    country,
    lat: Number(lat.toFixed(4)),
    lon: Number(lon.toFixed(4)),
    colo,
    timestamp: Date.now() - offsetMs,
  });
}

export function generatePreviewCloudflareBatch(
  count: number,
  spanMs = 1000,
): VisitorTrafficEvent[] {
  const batch: VisitorTrafficEvent[] = [];
  for (let i = 0; i < count; i++) {
    const ev = generatePreviewCloudflareEvent(Math.round((i / Math.max(1, count)) * spanMs));
    if (ev) batch.push(ev);
  }
  return batch;
}
