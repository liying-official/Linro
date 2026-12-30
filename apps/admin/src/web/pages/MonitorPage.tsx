// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APIError, api, readTrafficSource } from '../client';
import type { Locale } from '../i18n';
import type { Page } from '../models';
import { ComponentCard } from '../tailadmin/ComponentCard';
import { errorMessage } from '../error-message';
import { linkPagePath, pickerRows, type StatsLink } from '../link-list';
import type { CursorPage } from '../models';
import { formatNumber } from '../view-format';
import { GlobeCanvas, type GlobeCanvasHandle } from '../monitor/GlobeCanvas';
import { TopRegionsChart, TrafficPulseChart, VisitsSparkBarChart } from '../monitor/MonitorCharts';
import {
  formatClock,
  formatCountryName,
  generatePreviewCloudflareBatch,
  maskIP,
  normalizeCloudflareEvent,
  validateSameOriginPath,
} from '../monitor/monitor-data';
import { monitorLabels } from '../monitor/monitor-i18n';
import { hasMapRoute } from '../monitor/monitor-types';
import type {
  LiveEstimates,
  LiveStatsResponse,
  MonitorStreamMode,
  PulsePoint,
  RegionRankPoint,
  VisitorTrafficEvent,
} from '../monitor/monitor-types';

const MAX_LOG_ENTRIES = 60;
const INITIAL_FEED_SEED = 14;
// 右侧列表最大滚动速率：5 次/秒（每 200ms 最多推进 1 条记录）
const FEED_ROLL_INTERVAL_MS = 200;
const PREVIEW_EVENTS_PER_TICK = 200; // 200 / 200ms = 1,000 req/s
const CLOUDFLARE_POLL_MS = 20_000;
const CLOUDFLARE_ROW_LIMIT = 100;
const PAUSED_STREAM_LIMIT = 1000;

type StreamStatus = 'loading' | 'ready' | 'unconfigured' | 'error' | 'forbidden' | 'signIn';

interface PausedStream {
  events: VisitorTrafficEvent[];
  next: number;
  dropped: number;
}

interface SecondBucket {
  total: number;
  byLink: Record<string, number>;
}

interface LinkCounts {
  total: number;
  countries: Record<string, number>;
  colos: Record<string, number>;
}

interface LogItem extends VisitorTrafficEvent {
  uid: number;
}

interface Props {
  locale: Locale;
  demo: boolean;
  analyticsConfigured?: boolean;
  canReadLinks: boolean;
  onNavigate?: (page: Page) => void;
}

function linkLabel(event: VisitorTrafficEvent): string {
  return event.slug ? `${event.hostname ?? ''}/${event.slug}` : '';
}

function mergeCounts(previous: Record<string, number>, delta: Record<string, number>) {
  const next = { ...previous };
  for (const [key, count] of Object.entries(delta)) next[key] = (next[key] ?? 0) + count;
  return next;
}

function formatShortTime(ts: number): string {
  const date = new Date(ts);
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function formatClientSummary(item: VisitorTrafficEvent, t: (typeof monitorLabels)[Locale]): string {
  const route = `${item.city} → ${item.colo || t.unknownColo}`;
  const parts: string[] = [];
  if (item.device === 'mobile') parts.push('Mobile');
  else if (item.device === 'pc') parts.push('Desktop');
  if (item.agent) parts.push(item.agent);
  if (!hasMapRoute(item)) parts.push(t.mapCoordsUnavailable);
  const client = parts.join(' ');
  return client ? `${route} · ${client}` : route;
}

function pickRandomUnique<T>(source: readonly T[], count: number): T[] {
  if (source.length <= count) return [...source];
  const copy = [...source];
  const out: T[] = [];
  for (let i = 0; i < count && copy.length > 0; i++) {
    const idx = Math.floor(Math.random() * copy.length);
    out.push(copy[idx]);
    copy[idx] = copy[copy.length - 1];
    copy.pop();
  }
  return out;
}

export function MonitorPage({
  locale,
  demo,
  analyticsConfigured,
  canReadLinks,
  onNavigate,
}: Props) {
  const t = monitorLabels[locale];
  const zh = locale === 'zh-CN';
  const globeRef = useRef<GlobeCanvasHandle>(null);
  const feedListRef = useRef<HTMLUListElement>(null);
  const pausedRef = useRef(false);
  const autoScrollRef = useRef(true);
  const linkFilterRef = useRef('');
  const feedHoveredRef = useRef(false);
  const feedManualHoldUntilRef = useRef(0);
  const nextUidRef = useRef(1);
  const wakePollRef = useRef<(() => void) | null>(null);
  const pickerRequest = useRef<AbortController | null>(null);
  // O(1) 双代去重集合 + O(1) 30 秒环形桶，避免 1,000 req/s 下 30,000 级数组遍历造成 GC 掉帧
  const seenCurrentRef = useRef<Set<string>>(new Set());
  const seenPrevRef = useRef<Set<string>>(new Set());
  const secBucketsRef = useRef<Map<number, SecondBucket>>(new Map());
  const cloudflarePulseRef = useRef<LiveEstimates['pulse'] | null>(null);
  const pendingFeedRef = useRef<VisitorTrafficEvent[]>([]);
  const recentRawRef = useRef<VisitorTrafficEvent[]>([]);
  const feedSeededRef = useRef(false);
  const pausedStreamRef = useRef<PausedStream>({ events: [], next: 0, dropped: 0 });

  const [paused, setPaused] = useState(false);
  const [droppedWhilePaused, setDroppedWhilePaused] = useState(0);
  const [autoScroll, setAutoScroll] = useState(true);
  const [windowMinutes, setWindowMinutes] = useState<15 | 30 | 60>(60);
  const [linkFilter, setLinkFilter] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [mode, setMode] = useState<MonitorStreamMode>('cloudflare');
  const [draftMode, setDraftMode] = useState<MonitorStreamMode>('cloudflare');
  const [endpoint, setEndpoint] = useState('/traffic/live');
  const [draftEndpoint, setDraftEndpoint] = useState('/traffic/live');
  const [invalidSource, setInvalidSource] = useState(false);
  const [previewEnabled, setPreviewEnabled] = useState(false);
  const [streamStatus, setStreamStatus] = useState<StreamStatus>('loading');
  const [streamFailure, setStreamFailure] = useState<unknown>(null);
  const [retryAt, setRetryAt] = useState(0);
  const cloudflareSnapshot = mode === 'cloudflare' && !demo && !previewEnabled;
  const selectedCloudflareLink = cloudflareSnapshot ? linkFilter : '';
  const [estimates, setEstimates] = useState<LiveEstimates | null>(null);
  const [snapshotLinks, setSnapshotLinks] = useState<string[]>([]);
  const [directoryLinks, setDirectoryLinks] = useState<string[]>([]);
  const [directoryCursor, setDirectoryCursor] = useState<string | null | undefined>(undefined);
  const [directoryError, setDirectoryError] = useState<unknown>(null);

  const [totalRequests, setTotalRequests] = useState(0);
  const [currentRps, setCurrentRps] = useState(0);
  const [countryCounts, setCountryCounts] = useState<Record<string, number>>({});
  const [coloCounts, setColoCounts] = useState<Record<string, number>>({});
  const [linkTotals, setLinkTotals] = useState<Record<string, LinkCounts>>({});
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [focusedUid, setFocusedUid] = useState<number | null>(null);
  const [pulseSeries, setPulseSeries] = useState<PulsePoint[]>([]);
  const [peakRps, setPeakRps] = useState(0);
  const [clocks, setClocks] = useState(() => {
    const now = new Date();
    return { utc: formatClock(now, true), local: formatClock(now, false), ms: now.getTime() };
  });

  pausedRef.current = paused;
  autoScrollRef.current = autoScroll;
  linkFilterRef.current = linkFilter;

  const computePulse = useCallback(() => {
    const nowMs = Date.now();
    // Chart only completed seconds. Each sample stays in its original second.
    const endSec = Math.floor((nowMs - 2000) / 1000);
    const map = secBucketsRef.current;

    const minSec = endSec - 29;
    for (const key of map.keys()) {
      if (key < minSec - 3) map.delete(key);
    }

    const activeFilter = linkFilterRef.current;
    const buckets =
      cloudflarePulseRef.current?.requests ??
      Array.from({ length: 30 }, (_, index) => {
        const bucket = map.get(minSec + index);
        return (activeFilter ? bucket?.byLink[activeFilter] : bucket?.total) ?? 0;
      });

    setPulseSeries(
      buckets.map((count, idx) => ({
        second: idx === 29 ? (zh ? '最近采集秒' : 'Latest bucket') : `-${29 - idx}s`,
        requests: count,
      })),
    );
    const liveRate = buckets[29] ?? 0;
    setCurrentRps(liveRate);
    setPeakRps(Math.max(0, ...buckets));
  }, [zh]);
  const computePulseRef = useRef(computePulse);
  computePulseRef.current = computePulse;
  useEffect(() => () => pickerRequest.current?.abort(), []);

  const ingestBatch = useCallback((incoming: VisitorTrafficEvent[], snapshot = false) => {
    const curSeen = seenCurrentRef.current;
    const prevSeen = seenPrevRef.current;
    const fresh: VisitorTrafficEvent[] = [];
    for (const ev of incoming) {
      if (curSeen.has(ev.id) || prevSeen.has(ev.id)) continue;
      curSeen.add(ev.id);
      fresh.push(ev);
    }
    if (!snapshot && !fresh.length) return;

    if (curSeen.size >= 8000) {
      seenPrevRef.current = curSeen;
      seenCurrentRef.current = new Set();
    }

    const now = Date.now();
    const bucketMap = secBucketsRef.current;
    const cDelta: Record<string, number> = {};
    const coloDelta: Record<string, number> = {};
    const linkDelta: Record<string, LinkCounts> = {};
    const activeFilter = linkFilterRef.current;

    for (const ev of snapshot ? [] : fresh) {
      const link = linkLabel(ev);
      if (link) {
        const counts = (linkDelta[link] ??= { total: 0, countries: {}, colos: {} });
        counts.total++;
        counts.countries[ev.country] = (counts.countries[ev.country] ?? 0) + 1;
        if (ev.colo) counts.colos[ev.colo] = (counts.colos[ev.colo] ?? 0) + 1;
      }
      if (ev.timestamp <= now && ev.timestamp >= now - 35_000) {
        const second = Math.floor(ev.timestamp / 1000);
        const bucket = bucketMap.get(second) ?? { total: 0, byLink: {} };
        bucket.total += 1;
        if (link) bucket.byLink[link] = (bucket.byLink[link] ?? 0) + 1;
        bucketMap.set(second, bucket);
      }
      cDelta[ev.country] = (cDelta[ev.country] ?? 0) + 1;
      if (ev.colo) coloDelta[ev.colo] = (coloDelta[ev.colo] ?? 0) + 1;
    }

    if (snapshot) {
      recentRawRef.current = [...incoming].reverse();
      const present = new Set(incoming.map((event) => event.id));
      pendingFeedRef.current = pendingFeedRef.current.filter((event) => present.has(event.id));
      if (!activeFilter) {
        setSnapshotLinks([...new Set(incoming.map(linkLabel).filter(Boolean))]);
      }
    } else if (fresh.length >= 240) {
      recentRawRef.current = pickRandomUnique(fresh, 240);
    } else {
      recentRawRef.current = [...fresh].reverse().concat(recentRawRef.current).slice(0, 240);
    }

    if (!snapshot) {
      setTotalRequests((prev) => prev + fresh.length);
      setCountryCounts((prev) => mergeCounts(prev, cDelta));
      setColoCounts((prev) => mergeCounts(prev, coloDelta));
      setLinkTotals((prev) => {
        const next = { ...prev };
        for (const [link, delta] of Object.entries(linkDelta)) {
          const current = prev[link];
          next[link] = current
            ? {
                total: current.total + delta.total,
                countries: mergeCounts(current.countries, delta.countries),
                colos: mergeCounts(current.colos, delta.colos),
              }
            : delta;
        }
        return next;
      });
    }

    const matching = activeFilter
      ? fresh.filter((event) => linkLabel(event) === activeFilter)
      : fresh;
    if (matching.length > 0) {
      globeRef.current?.pushBatch(matching.filter(hasMapRoute));

      if (!feedSeededRef.current) {
        feedSeededRef.current = true;
        const seedEvents = [...matching]
          .reverse()
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, INITIAL_FEED_SEED);
        const seeded: LogItem[] = seedEvents.map((ev) => ({
          ...ev,
          uid: nextUidRef.current++,
        }));
        setLogs(seeded);
      } else {
        pendingFeedRef.current = pendingFeedRef.current.concat(matching).slice(-260);
      }
    }
  }, []);

  // 每 500ms 刷新一次 Recharts 柱状图与实时速率（2Hz 渲染），解耦 1,000 req/s 写入与 SVG 重绘以保 120 FPS
  useEffect(() => {
    computePulse();
    let tickCount = 0;
    const timer = setInterval(() => {
      if (!pausedRef.current) {
        computePulse();
      }
      tickCount += 1;
      if (tickCount % 2 === 0) {
        const now = new Date();
        setClocks({
          utc: formatClock(now, true),
          local: formatClock(now, false),
          ms: now.getTime(),
        });
      }
    }, 500);
    return () => clearInterval(timer);
  }, [computePulse]);

  // 右侧列表限速滚动（最大 5 次/秒 = 每 200ms 最多 1 条；高并发时随机抽样显示，悬停/手动滚动/暂停时立即让位）
  useEffect(() => {
    const timer = setInterval(() => {
      if (
        pausedRef.current ||
        !autoScrollRef.current ||
        feedHoveredRef.current ||
        Date.now() < feedManualHoldUntilRef.current
      ) {
        return;
      }

      const pool = pendingFeedRef.current;
      if (pool.length === 0) return;

      const chosen = pool.shift()!;

      const nextItem: LogItem = { ...chosen, uid: nextUidRef.current++ };
      setLogs((prev) =>
        [nextItem, ...prev].sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_LOG_ENTRIES),
      );

      const el = feedListRef.current;
      if (el && el.scrollTop > 0) {
        el.scrollTop = 0;
      }
    }, FEED_ROLL_INTERVAL_MS);

    return () => clearInterval(timer);
  }, []);

  // Apply the same link identity to the map, feed and pulse.
  useEffect(() => {
    if (cloudflareSnapshot) return;
    pendingFeedRef.current = [];
    const matching = linkFilter
      ? recentRawRef.current.filter((item) => linkLabel(item) === linkFilter)
      : recentRawRef.current;
    globeRef.current?.replaceEvents(matching.filter(hasMapRoute).slice(0, 60));
    setFocusedUid(null);
    setLogs(
      matching.slice(0, INITIAL_FEED_SEED).map((ev) => ({ ...ev, uid: nextUidRef.current++ })),
    );
    computePulse();
  }, [cloudflareSnapshot, linkFilter, computePulse]);

  useEffect(() => {
    // Start each source/window with fresh counters, routes and deduplication.
    seenCurrentRef.current.clear();
    seenPrevRef.current.clear();
    secBucketsRef.current.clear();
    cloudflarePulseRef.current = null;
    pendingFeedRef.current = [];
    recentRawRef.current = [];
    feedSeededRef.current = false;
    pausedStreamRef.current = { events: [], next: 0, dropped: 0 };
    globeRef.current?.replaceEvents([]);
    setTotalRequests(0);
    setCountryCounts({});
    setColoCounts({});
    setLinkTotals({});
    if (!selectedCloudflareLink) setSnapshotLinks([]);
    setEstimates(null);
    setDroppedWhilePaused(0);
    setStreamFailure(null);
    setRetryAt(0);
    setFocusedUid(null);
    setLogs([]);
    setPulseSeries([]);
    setCurrentRps(0);
    setPeakRps(0);
    setStreamStatus(previewEnabled ? 'ready' : 'loading');

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let sse: EventSource | null = null;
    let ws: WebSocket | null = null;
    let onVisible: (() => void) | null = null;
    const abort = new AbortController();
    let streamSequence = 0;
    const receiveStream = (message: MessageEvent) => {
      if (cancelled) return;
      let event: VisitorTrafficEvent | null;
      try {
        event = normalizeCloudflareEvent(
          JSON.parse(String(message.data)),
          `stream-${++streamSequence}`,
        );
      } catch {
        return;
      }
      if (!event) return;
      if (!pausedRef.current) {
        ingestBatch([event]);
        return;
      }
      const backlog = pausedStreamRef.current;
      if (backlog.events.length < PAUSED_STREAM_LIMIT) {
        backlog.events.push(event);
      } else {
        backlog.events[backlog.next] = event;
        backlog.next = (backlog.next + 1) % PAUSED_STREAM_LIMIT;
        backlog.dropped++;
      }
    };

    if (previewEnabled) {
      const generate = () => {
        if (cancelled || pausedRef.current) return;
        ingestBatch(generatePreviewCloudflareBatch(PREVIEW_EVENTS_PER_TICK, FEED_ROLL_INTERVAL_MS));
      };
      generate();
      pollTimer = setInterval(generate, FEED_ROLL_INTERVAL_MS);
    } else if (mode === 'cloudflare') {
      const interval = demo ? 250 : CLOUDFLARE_POLL_MS;
      let nextDelayMs = interval;
      let reading = false;
      let stopped = false;
      let retryNotBefore = 0;
      const params = new URLSearchParams({
        minutes: String(windowMinutes),
        limit: String(CLOUDFLARE_ROW_LIMIT),
      });
      if (selectedCloudflareLink) params.set('link', selectedCloudflareLink);
      const pollCloudflare = async () => {
        if (cancelled || stopped || reading) return;
        if (!pausedRef.current && (demo || !document.hidden)) {
          reading = true;
          try {
            const data = await api<LiveStatsResponse>(
              '/stats/live?' + params,
              'GET',
              undefined,
              abort.signal,
            );
            if (cancelled) return;
            nextDelayMs = data.available ? interval : 60_000;
            retryNotBefore = 0;
            if (!pausedRef.current) {
              setStreamStatus(data.available ? 'ready' : 'unconfigured');
              setStreamFailure(null);
              setRetryAt(0);
              cloudflarePulseRef.current = data.estimates?.pulse ?? null;
              setEstimates(data.estimates ?? null);
              computePulseRef.current();
              const events = data.available ? data.events : [];
              const normalized: VisitorTrafficEvent[] = [];
              for (let i = events.length - 1; i >= 0; i--) {
                const event = normalizeCloudflareEvent(events[i]);
                if (event) normalized.push(event);
              }
              ingestBatch(normalized, !demo);
            }
          } catch (error) {
            if (cancelled) return;
            if (error instanceof APIError && (error.status === 401 || error.status === 403)) {
              setStreamStatus(error.status === 401 ? 'signIn' : 'forbidden');
              stopped = true;
              setEstimates(null);
              cloudflarePulseRef.current = null;
              setPulseSeries([]);
              setCurrentRps(0);
              setPeakRps(0);
              ingestBatch([], true);
              setLogs([]);
              globeRef.current?.replaceEvents([]);
              return;
            }
            nextDelayMs = Math.min(
              2_147_483_647,
              Math.max(
                error instanceof APIError ? (error.retryAfterMs ?? 0) : 0,
                Math.min(nextDelayMs * 2, 60_000),
              ),
            );
            retryNotBefore = Date.now() + nextDelayMs;
            setStreamFailure(error);
            setRetryAt(retryNotBefore);
            setStreamStatus('error');
          } finally {
            reading = false;
          }
        }
        if (!cancelled) {
          reconnectTimer = setTimeout(() => void pollCloudflare(), nextDelayMs);
        }
      };
      onVisible = () => {
        if (cancelled || stopped || reading || pausedRef.current || document.hidden) return;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(
          () => void pollCloudflare(),
          Math.max(0, retryNotBefore - Date.now()),
        );
      };
      wakePollRef.current = onVisible;
      document.addEventListener('visibilitychange', onVisible);
      void pollCloudflare();
    } else if (typeof window !== 'undefined') {
      const safePath = validateSameOriginPath(endpoint, window.location.origin);
      if (!safePath) {
        setInvalidSource(true);
        setStreamStatus('error');
      } else if (mode === 'fetch') {
        const pollCustom = async () => {
          if (cancelled) return;
          if (!pausedRef.current && !document.hidden) {
            try {
              const payload = await readTrafficSource(safePath, abort.signal);
              if (!cancelled && !pausedRef.current) {
                const rows = Array.isArray(payload)
                  ? payload
                  : payload &&
                      typeof payload === 'object' &&
                      Array.isArray((payload as { events?: unknown }).events)
                    ? (payload as { events: unknown[] }).events
                    : [payload];
                const normalized: VisitorTrafficEvent[] = [];
                for (const raw of rows) {
                  const event = normalizeCloudflareEvent(raw);
                  if (event) normalized.push(event);
                }
                setStreamStatus('ready');
                ingestBatch(normalized);
              }
            } catch {
              if (!cancelled && !pausedRef.current) setStreamStatus('error');
            }
          }
          if (!cancelled) reconnectTimer = setTimeout(() => void pollCustom(), 1000);
        };
        void pollCustom();
      } else if (mode === 'sse') {
        sse = new EventSource(safePath, { withCredentials: true });
        sse.onopen = () => {
          if (!cancelled) setStreamStatus('ready');
        };
        sse.onerror = () => {
          if (!cancelled) setStreamStatus('error');
        };
        sse.onmessage = receiveStream;
      } else if (mode === 'websocket') {
        const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${wsProto}//${window.location.host}${safePath}`;
        const connect = () => {
          if (cancelled) return;
          ws = new WebSocket(wsUrl);
          ws.onopen = () => {
            if (!cancelled) setStreamStatus('ready');
          };
          ws.onmessage = receiveStream;
          ws.onclose = () => {
            if (!cancelled) {
              setStreamStatus('error');
              reconnectTimer = setTimeout(connect, 3500);
            }
          };
        };
        connect();
      }
    }

    return () => {
      cancelled = true;
      if (onVisible) document.removeEventListener('visibilitychange', onVisible);
      wakePollRef.current = null;
      abort.abort();
      if (pollTimer) clearInterval(pollTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      sse?.close();
      ws?.close();
    };
  }, [mode, endpoint, previewEnabled, windowMinutes, ingestBatch, demo, selectedCloudflareLink]);

  const availableLinks = useMemo(() => {
    const links = new Set(
      cloudflareSnapshot ? [...snapshotLinks, ...directoryLinks] : Object.keys(linkTotals),
    );
    if (linkFilter) links.add(linkFilter);
    return [...links].sort();
  }, [cloudflareSnapshot, snapshotLinks, directoryLinks, linkTotals, linkFilter]);

  const loadMoreLinks = async () => {
    if (pickerRequest.current || directoryCursor === null) return;
    const request = new AbortController();
    pickerRequest.current = request;
    setDirectoryError(null);
    try {
      const params = new URLSearchParams({ view: 'picker', limit: '100' });
      const page = await api<CursorPage<StatsLink>>(
        linkPagePath(params, directoryCursor),
        'GET',
        undefined,
        request.signal,
      );
      if (request.signal.aborted) return;
      setDirectoryLinks((previous) =>
        previous.concat(pickerRows(page.items).map((row) => `${row.hostname ?? ''}/${row.slug}`)),
      );
      setDirectoryCursor(page.next_cursor);
    } catch (error) {
      if (!request.signal.aborted) setDirectoryError(error);
    } finally {
      pickerRequest.current = null;
    }
  };

  const selectedCounts = linkFilter ? linkTotals[linkFilter] : undefined;
  const displayedTotal = cloudflareSnapshot
    ? (estimates?.total ?? null)
    : linkFilter
      ? (selectedCounts?.total ?? 0)
      : totalRequests;
  const filteredCountries = linkFilter ? selectedCounts?.countries : countryCounts;
  const activeEdgeCount = Object.keys(
    (linkFilter ? selectedCounts?.colos : coloCounts) ?? {},
  ).length;
  const activeCountryCount = Object.keys(filteredCountries ?? {}).length;

  const topRegions: RegionRankPoint[] = useMemo(() => {
    const total = displayedTotal || 1;
    const countries = cloudflareSnapshot
      ? [...(estimates?.countries ?? [])]
      : Object.entries(filteredCountries ?? {}).map(([country, requests]) => ({
          country,
          requests,
        }));
    return countries
      .sort((a, b) => b.requests - a.requests)
      .slice(0, 5)
      .map(({ country, requests }) => ({
        code: country,
        name: formatCountryName(country, locale),
        requests,
        share: (requests / total) * 100,
      }));
  }, [cloudflareSnapshot, estimates, filteredCountries, displayedTotal, locale]);

  const handlePause = () => {
    pausedRef.current = !paused;
    setPaused(!paused);
    if (!paused) {
      setDroppedWhilePaused(0);
      return;
    }
    const { events, next, dropped } = pausedStreamRef.current;
    pausedStreamRef.current = { events: [], next: 0, dropped: 0 };
    setDroppedWhilePaused(dropped);
    ingestBatch(next ? events.slice(next).concat(events.slice(0, next)) : events);
    wakePollRef.current?.();
  };

  const handleApplySource = (e: React.FormEvent) => {
    e.preventDefault();
    setInvalidSource(false);
    if (draftMode === 'cloudflare') {
      if (previewEnabled || mode !== 'cloudflare') setLinkFilter('');
      setPreviewEnabled(false);
      setMode('cloudflare');
      return;
    }
    if (demo) return;
    const safePath =
      typeof window !== 'undefined'
        ? validateSameOriginPath(draftEndpoint, window.location.origin)
        : null;
    if (!safePath) {
      setInvalidSource(true);
      return;
    }
    if (previewEnabled || draftMode !== mode || safePath !== endpoint) setLinkFilter('');
    setPreviewEnabled(false);
    setEndpoint(safePath);
    setMode(draftMode);
  };

  const handleResetSource = () => {
    setInvalidSource(false);
    if (previewEnabled || mode !== 'cloudflare') setLinkFilter('');
    setPreviewEnabled(false);
    setDraftMode('cloudflare');
    setMode('cloudflare');
    setDraftEndpoint('/traffic/live');
    setEndpoint('/traffic/live');
  };

  const handleFocusLog = (item: LogItem) => {
    if (!hasMapRoute(item)) return;
    setFocusedUid(item.uid);
    feedManualHoldUntilRef.current = Date.now() + 4500;
    globeRef.current?.focusRoute(item);
  };

  const authError = streamStatus === 'forbidden' || streamStatus === 'signIn';
  // The session already knows the configuration. Only /stats/live may enable preview.
  const showNotice =
    cloudflareSnapshot &&
    (streamStatus === 'unconfigured' ||
      (analyticsConfigured === false && streamStatus !== 'ready'));
  const failureText =
    streamFailure instanceof APIError
      ? streamFailure.status === 429
        ? t.retryIn(Math.max(0, Math.ceil((retryAt - clocks.ms) / 1000)))
        : errorMessage(streamFailure, locale)
      : t.streamError;
  const statusText = authError
    ? streamStatus === 'forbidden'
      ? t.streamForbidden
      : t.streamSignIn
    : paused
      ? t.livePaused
      : streamStatus === 'error'
        ? failureText
        : showNotice
          ? t.statusUnavailable
          : streamStatus === 'loading'
            ? t.streamLoading
            : previewEnabled || demo
              ? t.modeDemoCf
              : t.liveUpdating;
  const inactive = paused || streamStatus !== 'ready';
  const autoScrollActive = autoScroll && !paused;

  return (
    <section className="ta-monitor-shell" aria-label={t.title}>
      <header className="ta-monitor-topbar">
        <div className="ta-monitor-topbar-left">
          <nav className="ta-monitor-crumb" aria-label="Breadcrumb">
            <button
              type="button"
              className="ta-monitor-crumb-btn"
              onClick={() => onNavigate?.('dashboard')}
            >
              {t.breadcrumbParent}
            </button>
            <span className="ta-monitor-crumb-sep" aria-hidden="true">
              ›
            </span>
            <strong>{t.breadcrumbCurrent}</strong>
          </nav>
        </div>

        <div className="ta-monitor-topbar-center">
          <span className={`ta-monitor-live-dot ${inactive ? 'is-paused' : ''}`} />
          <span className="ta-monitor-status" data-loading={t.streamLoading}>
            <span
              role="status"
              aria-live="polite"
              className={authError ? 'ta-monitor-status-short' : undefined}
            >
              {statusText}
            </span>
          </span>
          <span className="ta-monitor-topbar-clock">
            {t.utcLabel} {clocks.utc}
          </span>
        </div>

        <div className="ta-monitor-topbar-right">
          <button
            type="button"
            className="ta-monitor-bar-btn"
            aria-pressed={paused}
            onClick={handlePause}
          >
            {paused ? (
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M8 5v14l11-7z" />
              </svg>
            ) : (
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            )}
            <span>{paused ? t.btnResumeShort : t.btnPauseShort}</span>
          </button>

          <select
            className="ta-monitor-bar-select"
            aria-label={t.rangeLabel}
            disabled={!cloudflareSnapshot}
            value={windowMinutes}
            onChange={(e) => setWindowMinutes(Number(e.target.value) as 15 | 30 | 60)}
          >
            <option value={15}>{t.range15m}</option>
            <option value={30}>{t.range30m}</option>
            <option value={60}>{t.range60m}</option>
          </select>

          <select
            className="ta-monitor-bar-select"
            aria-label={t.filterAllLinks}
            value={linkFilter}
            onChange={(e) => {
              if (e.target.value === 'load-more') void loadMoreLinks();
              else setLinkFilter(e.target.value);
            }}
          >
            <option value="">{t.filterAllLinksLabel}</option>
            {availableLinks.map((link) => (
              <option key={link} value={link}>
                {link}
              </option>
            ))}
            {cloudflareSnapshot && canReadLinks && directoryCursor !== null && (
              <option value="load-more">{t.loadMoreLinks}</option>
            )}
          </select>

          <button
            type="button"
            className={`ta-monitor-bar-btn ${drawerOpen ? 'is-active' : ''}`}
            aria-expanded={drawerOpen}
            title={drawerOpen ? t.btnCloseDrawer : t.btnToggleDrawer}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M4 6h16M4 12h16M4 18h10" />
            </svg>
            <span className="ta-monitor-bar-btn-label">
              {drawerOpen ? t.btnCloseDrawer : t.btnToggleDrawer}
            </span>
          </button>
        </div>
      </header>

      <div className="ta-monitor-feedback">
        {/* 未配置 Analytics Engine 时的诚实提示条（不伪造真实流量，提供显式预览开关） */}
        {showNotice && (
          <div
            className="ta-monitor-float-notice"
            role="status"
            aria-busy={streamStatus === 'loading'}
            aria-hidden={authError}
          >
            <strong>{t.analyticsDisabledTitle}</strong>
            <span>{t.analyticsDisabledDetail}</span>
            <button
              type="button"
              className="primary"
              disabled={streamStatus !== 'unconfigured'}
              onClick={() => {
                setLinkFilter('');
                setPreviewEnabled(true);
              }}
            >
              {t.btnEnablePreview}
            </button>
          </div>
        )}

        {authError && cloudflareSnapshot && (
          <div className="ta-monitor-float-notice" role="alert">
            <strong>{streamStatus === 'forbidden' ? t.streamForbidden : t.streamSignIn}</strong>
          </div>
        )}
      </div>

      <div className="ta-monitor-canvas-wrap">
        {cloudflareSnapshot && directoryError != null && (
          <div className="ta-monitor-float-notice" role="alert">
            {errorMessage(directoryError, locale)}
          </div>
        )}

        <GlobeCanvas ref={globeRef} locale={locale} paused={paused} />

        {/* 左上角浮层：访问量 KPI + 实时速率 + Recharts 竖柱脉冲图 */}
        <aside
          className="ta-monitor-visits-card"
          aria-label={cloudflareSnapshot ? t.estimatedRequests : t.visitsCardTitle}
        >
          <div className="ta-monitor-visits-head">
            <span className="ta-monitor-visits-title">
              <i className={`ta-monitor-live-dot ${inactive ? 'is-paused' : ''}`} />
              {cloudflareSnapshot ? t.estimatedRequests : t.visitsCardTitle}
            </span>
            <span className="ta-monitor-visits-rate">
              {cloudflareSnapshot
                ? t.estimatedRateLabel(currentRps)
                : t.visitsRateLabel(currentRps)}
            </span>
            <button
              type="button"
              className="ta-monitor-visits-expand"
              title={drawerOpen ? t.btnCloseDrawer : t.btnToggleDrawer}
              aria-label={drawerOpen ? t.btnCloseDrawer : t.btnToggleDrawer}
              onClick={() => setDrawerOpen((v) => !v)}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                aria-hidden="true"
              >
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
              </svg>
            </button>
          </div>
          <strong className="ta-monitor-visits-num">
            {displayedTotal === null ? '—' : formatNumber(displayedTotal, locale)}
          </strong>
          <small className="ta-monitor-visits-sub">
            {cloudflareSnapshot
              ? t.feedLimit(CLOUDFLARE_ROW_LIMIT)
              : t.visitsCardEdges(activeEdgeCount, activeCountryCount)}
          </small>
          <VisitsSparkBarChart data={pulseSeries} locale={locale} sampled={cloudflareSnapshot} />
        </aside>

        {/* 右侧自动滚动访问卡片列表（高并发自动随机抽样，严格限速 ≤5 次/秒，悬停暂停） */}
        <aside
          className="ta-monitor-feed-rail"
          aria-label={t.feedAriaLabel}
          onMouseEnter={() => {
            feedHoveredRef.current = true;
          }}
          onMouseLeave={() => {
            feedHoveredRef.current = false;
          }}
        >
          <div className="ta-monitor-feed-head">
            <span className="ta-monitor-feed-count">{t.logEvents(logs.length)}</span>
            <button
              type="button"
              className="ta-monitor-feed-scroll-btn"
              disabled={paused}
              aria-pressed={autoScrollActive}
              onClick={() => setAutoScroll((v) => !v)}
            >
              <i className={`ta-monitor-live-dot ${autoScrollActive ? '' : 'is-paused'}`} />
              <span>
                {t.autoScrollLabel}
                {!autoScrollActive && <span aria-hidden="true">{t.autoScrollPaused}</span>}
              </span>
            </button>
          </div>
          {droppedWhilePaused > 0 && (
            <p className="ta-monitor-log-empty" role="status">
              {t.pausedOverflow(droppedWhilePaused)}
            </p>
          )}
          <ul
            ref={feedListRef}
            className="ta-monitor-feed-list"
            role="list"
            onWheel={() => {
              feedManualHoldUntilRef.current = Date.now() + 4500;
            }}
            onTouchStart={() => {
              feedManualHoldUntilRef.current = Date.now() + 4500;
            }}
          >
            {logs.length === 0 ? (
              <li className="ta-monitor-log-empty">{t.logEmpty}</li>
            ) : (
              logs.map((item) => (
                <li key={item.uid}>
                  <button
                    type="button"
                    disabled={!hasMapRoute(item)}
                    title={
                      item.ip
                        ? `${maskIP(item.ip)} · ${formatClientSummary(item, t)}`
                        : formatClientSummary(item, t)
                    }
                    className={`ta-monitor-feed-card ${item.outcome !== 'ok' ? 'is-alert' : 'is-ok'} ${focusedUid === item.uid ? 'is-focused' : ''}`}
                    onClick={() => handleFocusLog(item)}
                  >
                    <span className="ta-monitor-feed-cc">{item.country}</span>
                    <span className="ta-monitor-feed-body">
                      {hasMapRoute(item) && <span className="sr-only">{t.focusVisit}</span>}
                      <span className="ta-monitor-feed-row1">
                        <i
                          className={`ta-feed-status-dot ${item.outcome !== 'ok' ? 'is-alert' : 'is-ok'}`}
                          aria-hidden="true"
                        />
                        <strong className="ta-monitor-feed-slug">{item.slug || item.city}</strong>
                        {item.outcome !== 'ok' && (
                          <span className="ta-feed-status-tag">
                            {item.statusCode
                              ? String(item.statusCode)
                              : item.outcome === 'blocked'
                                ? t.statusBlockedLabel
                                : t.statusErrorLabel}
                          </span>
                        )}
                        <span className="ta-monitor-feed-sep" aria-hidden="true">
                          ·
                        </span>
                        <span className="ta-monitor-feed-time">
                          {formatShortTime(item.timestamp)}
                        </span>
                      </span>
                      <span className="ta-monitor-feed-meta">{formatClientSummary(item, t)}</span>
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </aside>
      </div>

      {/* 可折叠详情抽屉：完整 Recharts 图表 + 同源 Cloudflare 数据源配置 */}
      {drawerOpen && (
        <section className="ta-monitor-drawer" aria-label={t.drawerTitle}>
          <div className="ta-monitor-charts-grid">
            <ComponentCard
              title={t.pulseTitle}
              desc={cloudflareSnapshot ? t.estimatedPulseDesc : t.pulseDesc}
              action={<span className="quiet-pill">{t.pulsePeak(peakRps)}</span>}
            >
              <TrafficPulseChart data={pulseSeries} locale={locale} sampled={cloudflareSnapshot} />
            </ComponentCard>

            <ComponentCard
              title={t.regionsTitle}
              desc={cloudflareSnapshot ? t.estimatedRegionsDesc : t.regionsDesc}
              action={
                <span className="quiet-pill">
                  {formatNumber(displayedTotal ?? 0, locale)}{' '}
                  {cloudflareSnapshot ? t.estimatedRequests : t.regionsSeriesName}
                </span>
              }
            >
              <TopRegionsChart rows={topRegions} locale={locale} sampled={cloudflareSnapshot} />
            </ComponentCard>
          </div>

          <ComponentCard title={t.sourceTitle} desc={t.sourceDesc}>
            <div className="ta-monitor-source-body">
              <form className="ta-monitor-source-form" onSubmit={handleApplySource}>
                <label>
                  <span>{t.sourceModeLabel}</span>
                  <select
                    value={draftMode}
                    onChange={(e) => {
                      setDraftMode(e.target.value as MonitorStreamMode);
                      setInvalidSource(false);
                    }}
                  >
                    <option value="cloudflare">{t.modeCloudflare}</option>
                    <option value="fetch" disabled={demo}>
                      {t.modeFetch}
                    </option>
                    <option value="sse" disabled={demo}>
                      {t.modeSse}
                    </option>
                    <option value="websocket" disabled={demo}>
                      {t.modeWebsocket}
                    </option>
                  </select>
                </label>
                <label>
                  <span>{t.sourceEndpointLabel}</span>
                  <input
                    type="text"
                    value={draftEndpoint}
                    disabled={draftMode === 'cloudflare'}
                    placeholder={t.sourceEndpointPlaceholder}
                    onChange={(e) => {
                      setDraftEndpoint(e.target.value);
                      setInvalidSource(false);
                    }}
                  />
                </label>
                <div className="ta-monitor-source-actions">
                  <button type="submit" className="primary">
                    {t.sourceApply}
                  </button>
                  <button type="button" onClick={handleResetSource}>
                    {previewEnabled ? t.btnBackCloudflare : t.sourceResetDefault}
                  </button>
                </div>
              </form>
              {invalidSource && (
                <p className="inline-error" role="alert">
                  {t.sourceSameOriginError}
                </p>
              )}
              <details className="ta-monitor-guide">
                <summary>{t.sourceGuideSummary}</summary>
                <p>{t.sourceGuideText}</p>
              </details>
            </div>
          </ComponentCard>
        </section>
      )}
    </section>
  );
}
