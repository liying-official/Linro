// SPDX-License-Identifier: AGPL-3.0-only
/// <reference path="./three.d.ts" />
import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import Globe, { type GlobeInstance } from 'globe.gl';
import { Vector3 } from 'three';
import type { Locale } from '../i18n';
import { formatClock, formatCoords, maskIP } from './monitor-data';
import { monitorLabels } from './monitor-i18n';
import {
  applyDayNightTextures,
  createDayNightMaterial,
  createDayNightTextures,
  getSubsolarPoint,
  loadSatelliteDayNightTextures,
  updateDayNightSunDirection,
} from './solar';
import type {
  CloudflareEdgeColo,
  GlobeTelemetry,
  HoveredGlobeInfo,
  SolarPosition,
  MappedTrafficEvent,
} from './monitor-types';

const ACTIVE_TTL_MS = 45_000;
const FOCUSED_TTL_MS = 60_000;
const MAX_ACTIVE_ROUTES = 120;
const MAX_ARCS_PER_FLUSH = 10;
const GLOBE_FLUSH_MS = 500;
const ARC_DASH_LENGTH = 0.85;
const ARC_DASH_GAP = 0.22;
const ARC_DASH_ANIMATE_MS = 2800;
const NORMAL_ARC_COLORS: [string, string] = ['rgba(0, 235, 95, 0.78)', 'rgba(34, 255, 130, 0.56)'];
const NORMAL_ARC_FOCUSED: [string, string] = [
  'rgba(0, 255, 110, 0.98)',
  'rgba(110, 255, 170, 0.98)',
];
const ALERT_ARC_COLORS: [string, string] = ['rgba(255, 45, 45, 0.88)', 'rgba(255, 95, 75, 0.64)'];
const ALERT_ARC_FOCUSED: [string, string] = ['rgba(255, 32, 32, 0.98)', 'rgba(255, 115, 95, 0.98)'];

interface ActiveRoute {
  event: MappedTrafficEvent;
  addedAt: number;
  focused: boolean;
  baseAlt: number;
  visitorPoint: GlobePointDatum;
  arcDatum: GlobeArcDatum;
}

interface GlobePointDatum {
  kind: 'visitor' | 'edge';
  lat: number;
  lng: number;
  altitude: number;
  radius: number;
  color: string;
  event?: MappedTrafficEvent;
  edge?: CloudflareEdgeColo & { hits: number };
}

interface GlobeArcDatum {
  event: MappedTrafficEvent;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  altitude: number;
  initialGap: number;
  color: [string, string];
  stroke: number;
}

interface GlobeRingDatum {
  lat: number;
  lng: number;
  maxR: number;
  speed: number;
  period: number;
  kind: 'normal' | 'alert';
}

export interface GlobeCanvasHandle {
  pushEvent: (event: MappedTrafficEvent, focused?: boolean) => void;
  pushBatch: (events: MappedTrafficEvent[]) => void;
  replaceEvents: (events: MappedTrafficEvent[]) => void;
  focusRoute: (event: MappedTrafficEvent) => void;
  focusDaylight: () => void;
  resetView: () => void;
  zoomBy: (factor: number) => void;
}

interface Props {
  locale: Locale;
  paused: boolean;
  onTelemetry?: (telemetry: GlobeTelemetry) => void;
}

function computeBaseAltitude(ev: MappedTrafficEvent): number {
  const dLat = ev.edgeLat - ev.lat;
  let dLon = Math.abs(ev.edgeLon - ev.lon);
  if (dLon > 180) dLon = 360 - dLon;
  const angularDeg = Math.hypot(dLat, dLon);
  return Math.max(0.065, Math.min(0.28, 0.055 + angularDeg * 0.0042));
}

function applyRouteStyle(route: ActiveRoute, focused: boolean): void {
  route.focused = focused;
  const isAlert = route.event.outcome !== 'ok';
  route.visitorPoint.radius = focused ? 0.42 : 0.24;
  route.visitorPoint.color = isAlert ? '#ff3b30' : focused ? '#22ff88' : 'orange';
  route.arcDatum.altitude = focused ? Math.max(0.13, route.baseAlt + 0.03) : route.baseAlt;
  route.arcDatum.color = isAlert
    ? focused
      ? ALERT_ARC_FOCUSED
      : ALERT_ARC_COLORS
    : focused
      ? NORMAL_ARC_FOCUSED
      : NORMAL_ARC_COLORS;
  route.arcDatum.stroke = focused ? 0.9 : isAlert ? 0.56 : 0.48;
}

function createActiveRoute(
  event: MappedTrafficEvent,
  focused: boolean,
  initialGap = 0.96,
): ActiveRoute {
  const baseAlt = computeBaseAltitude(event);
  const visitorPoint: GlobePointDatum = {
    kind: 'visitor',
    lat: event.lat,
    lng: event.lon,
    altitude: 0,
    radius: 0.24,
    color: 'orange',
    event,
  };
  const arcDatum: GlobeArcDatum = {
    event,
    startLat: event.lat,
    startLng: event.lon,
    endLat: event.edgeLat,
    endLng: event.edgeLon,
    altitude: baseAlt,
    initialGap,
    color: NORMAL_ARC_COLORS,
    stroke: 0.48,
  };
  const route: ActiveRoute = {
    event,
    addedAt: Date.now(),
    focused,
    baseAlt,
    visitorPoint,
    arcDatum,
  };
  applyRouteStyle(route, focused);
  return route;
}

function isRouteExpired(route: ActiveRoute, now: number): boolean {
  const ttl = route.focused ? FOCUSED_TTL_MS : ACTIVE_TTL_MS;
  return now - route.addedAt >= ttl;
}

export const GlobeCanvas = React.forwardRef<GlobeCanvasHandle, Props>(function GlobeCanvas(
  { locale, paused, onTelemetry },
  ref,
) {
  const stageRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<GlobeInstance | null>(null);
  const routesRef = useRef<ActiveRoute[]>([]);
  const pendingArcQueueRef = useRef<MappedTrafficEvent[]>([]);
  const edgePointCacheRef = useRef<Map<string, GlobePointDatum>>(new Map());
  const pointerPosRef = useRef({ x: 0, y: 0 });
  const interactionRef = useRef({ dragging: false, hovering: false, holdUntil: 0 });
  const [preference] = useState(() => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)'));
  const [reducedMotion, setReducedMotion] = useState(preference?.matches ?? false);
  const [orbitEnabled, setOrbitEnabled] = useState(true);
  const still = reducedMotion || paused;
  const canOrbit = orbitEnabled && !still;
  // The renderer and its handlers outlive individual React renders.
  const motion = useRef({ still, canOrbit });
  motion.current = { still, canOrbit };
  useEffect(() => {
    if (!preference) return;
    const update = () => setReducedMotion(preference.matches);
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, [preference]);
  const telemetryCbRef = useRef(onTelemetry);
  telemetryCbRef.current = onTelemetry;

  const [hovered, setHovered] = useState<HoveredGlobeInfo | null>(null);
  const [telemetry, setTelemetry] = useState<GlobeTelemetry>(() => ({
    fps: 60,
    activeArcs: 0,
    activeEdges: 0,
    autoOrbit: canOrbit,
    webglAvailable: true,
    solar: getSubsolarPoint(),
  }));

  const t = monitorLabels[locale];
  // A temporary camera hold changes the hint, not the auto-orbit toggle.
  const orbitHeld = canOrbit && !telemetry.autoOrbit;

  const syncGlobeLayers = () => {
    const globe = globeRef.current;
    if (!globe) return;

    const now = Date.now();
    routesRef.current = routesRef.current.filter((item) => !isRouteExpired(item, now));
    const active = routesRef.current;

    // 仅渲染实际响应请求的 Cloudflare 边缘 PoP，不添加任何无意义的静态枢纽；
    // 复用每条路由持久化的 arcDatum / visitorPoint 引用，避免 three-globe 重置既有飞线的 dashTranslate 进度。
    const edgeMap = new Map<string, CloudflareEdgeColo & { hits: number }>();
    const points: GlobePointDatum[] = [];
    const arcs: GlobeArcDatum[] = [];
    const rings: GlobeRingDatum[] = [];

    for (const item of active) {
      const ev = item.event;
      const isAlert = ev.outcome !== 'ok';
      points.push(item.visitorPoint);
      arcs.push(item.arcDatum);

      const existing = edgeMap.get(ev.colo);
      if (existing) {
        existing.hits += 1;
      } else {
        edgeMap.set(ev.colo, {
          colo: ev.colo,
          city: ev.edgeCity,
          country: ev.edgeCountry,
          lat: ev.edgeLat,
          lon: ev.edgeLon,
          hits: 1,
        });
      }

      if (item.focused && !motion.current.still) {
        rings.push({
          lat: ev.lat,
          lng: ev.lon,
          maxR: 3.8,
          speed: 2.2,
          period: 1050,
          kind: isAlert ? 'alert' : 'normal',
        });
        rings.push({
          lat: ev.edgeLat,
          lng: ev.edgeLon,
          maxR: 3.2,
          speed: 1.8,
          period: 1200,
          kind: isAlert ? 'alert' : 'normal',
        });
      }
    }

    // 复用持久化的边缘节点对象引用，避免 three-globe 每次更新重建所有 PoP 网格，守住 120 FPS 帧预算
    const edgeCache = edgePointCacheRef.current;
    for (const [colo, edge] of edgeMap.entries()) {
      const nextRadius = Math.min(0.55, 0.32 + edge.hits * 0.03);
      let cached = edgeCache.get(colo);
      if (!cached) {
        cached = {
          kind: 'edge',
          lat: edge.lat,
          lng: edge.lon,
          altitude: 0,
          radius: nextRadius,
          color: '#ff7b00',
          edge,
        };
        edgeCache.set(colo, cached);
      } else {
        cached.radius = nextRadius;
        cached.edge = edge;
      }
      points.push(cached);
    }
    for (const key of edgeCache.keys()) {
      if (!edgeMap.has(key)) edgeCache.delete(key);
    }

    globe.pointsData(points).arcsData(arcs).ringsData(rings);
  };

  const flushPendingArcs = () => {
    const incoming = pendingArcQueueRef.current;
    if (!incoming.length) return;
    pendingArcQueueRef.current = [];

    const list = routesRef.current;
    const existingIds = new Set(list.map((item) => item.event.id));
    const fresh = incoming.filter((ev) => !existingIds.has(ev.id));
    if (!fresh.length) return;

    let selected: MappedTrafficEvent[];
    if (fresh.length <= MAX_ARCS_PER_FLUSH) {
      selected = fresh;
    } else {
      selected = [];
      const pickedIdx = new Set<number>();
      while (selected.length < MAX_ARCS_PER_FLUSH && pickedIdx.size < fresh.length) {
        const idx = Math.floor(Math.random() * fresh.length);
        if (!pickedIdx.has(idx)) {
          pickedIdx.add(idx);
          selected.push(fresh[idx]);
        }
      }
    }

    for (const ev of selected) {
      if (list.length >= MAX_ACTIVE_ROUTES) {
        const evictIdx = list.findIndex((item) => !item.focused);
        list.splice(evictIdx >= 0 ? evictIdx : 0, 1);
      }
      list.push(createActiveRoute(ev, false, 0.82 + Math.random() * 0.14));
    }
    syncGlobeLayers();
  };

  useImperativeHandle(
    ref,
    () => ({
      pushEvent(event, focused = false) {
        const list = routesRef.current;
        if (list.some((item) => item.event.id === event.id)) return;
        if (list.length >= MAX_ACTIVE_ROUTES) list.shift();
        list.push(createActiveRoute(event, focused, 0.88));
        syncGlobeLayers();
      },
      pushBatch(events) {
        if (!events.length) return;
        // 1,000 次/秒高并发下先合并至轻量缓冲池，由 500ms 节流器一次性批量刷新 WebGL 几何，杜绝掉帧
        const queue = pendingArcQueueRef.current;
        if (events.length <= 24) {
          queue.push(...events);
        } else {
          for (let i = 0; i < 24; i++) {
            queue.push(events[Math.floor(Math.random() * events.length)]);
          }
        }
        if (queue.length > 64) {
          pendingArcQueueRef.current = queue.slice(-48);
        }
        // 首屏为空时立即刷新一次，无需等待 500ms
        if (routesRef.current.length === 0) {
          flushPendingArcs();
        }
      },
      replaceEvents(events) {
        pendingArcQueueRef.current = [];
        routesRef.current = events
          .slice(0, MAX_ACTIVE_ROUTES)
          .map((event) => createActiveRoute(event, false, 0.85 + Math.random() * 0.14));
        syncGlobeLayers();
      },
      focusRoute(event) {
        const globe = globeRef.current;
        if (!globe) return;
        // 聚焦至访客与 Cloudflare 响应边缘的中点视野，同时标记高亮连线
        const midLat = (event.lat + event.edgeLat) / 2;
        let dLon = event.edgeLon - event.lon;
        if (dLon > 180) dLon -= 360;
        if (dLon < -180) dLon += 360;
        const midLng = event.lon + dLon / 2;

        interactionRef.current.holdUntil = Date.now() + 3400;
        const controls = globe.controls();
        controls.autoRotate = false;
        globe.pointOfView(
          { lat: midLat, lng: midLng, altitude: 1.75 },
          motion.current.still ? 0 : 950,
        );

        let existing: ActiveRoute | undefined;
        for (const item of routesRef.current) {
          if (item.event.id === event.id) {
            existing = item;
            item.addedAt = Date.now();
            applyRouteStyle(item, true);
          } else if (item.focused) {
            applyRouteStyle(item, false);
          }
        }
        if (!existing) {
          if (routesRef.current.length >= MAX_ACTIVE_ROUTES) routesRef.current.shift();
          routesRef.current.push(createActiveRoute(event, true, 0.88));
        }
        syncGlobeLayers();
      },
      focusDaylight() {
        const globe = globeRef.current;
        if (!globe) return;
        const sun = getSubsolarPoint();
        interactionRef.current.holdUntil = Date.now() + 2600;
        globe.controls().autoRotate = false;
        globe.pointOfView(
          { lat: sun.lat, lng: sun.lon, altitude: 2.15 },
          motion.current.still ? 0 : 950,
        );
      },
      resetView() {
        const globe = globeRef.current;
        if (!globe) return;
        const sun = getSubsolarPoint();
        // 默认视角对准实时晨昏线附近，同屏呈现真实昼夜过渡
        const terminatorLng = ((((sun.lon + 86 + 180) % 360) + 360) % 360) - 180;
        interactionRef.current.holdUntil = Date.now() + 1400;
        globe.pointOfView(
          { lat: 16, lng: terminatorLng, altitude: 2.34 },
          motion.current.still ? 0 : 950,
        );
      },
      zoomBy(factor) {
        const globe = globeRef.current;
        if (!globe) return;
        const pov = globe.pointOfView();
        const nextAlt = Math.max(0.75, Math.min(3.8, (pov.altitude || 2.2) * factor));
        globe.pointOfView(
          { lat: pov.lat, lng: pov.lng, altitude: nextAlt },
          motion.current.still ? 0 : 320,
        );
      },
    }),
    [],
  );

  useEffect(() => {
    const stage = stageRef.current;
    const host = hostRef.current;
    if (!stage || !host) return;

    let globe: GlobeInstance;
    try {
      globe = new Globe(host, {
        animateIn: !motion.current.still,
        rendererConfig: { antialias: true, alpha: true, powerPreference: 'high-performance' },
      });
    } catch {
      host.replaceChildren();
      const snap: GlobeTelemetry = {
        fps: 0,
        activeArcs: 0,
        activeEdges: 0,
        autoOrbit: false,
        webglAvailable: false,
        solar: getSubsolarPoint(),
      };
      setTelemetry(snap);
      telemetryCbRef.current?.(snap);
      return;
    }

    globeRef.current = globe;
    // 限制高分屏像素比上限，降低片元着色器负载以稳保 120 FPS
    globe.renderer().setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

    const { dayTexture, nightTexture } = createDayNightTextures();
    const initialSolar = getSubsolarPoint(new Date());
    const initCoords = globe.getCoords(initialSolar.lat, initialSolar.lon, 0);
    const dayNightMaterial = createDayNightMaterial(
      dayTexture,
      nightTexture,
      new Vector3(initCoords.x, initCoords.y, initCoords.z).normalize(),
    );
    let disposed = false;
    let satDayTex: { dispose: () => void } | null = null;
    let satNightTex: { dispose: () => void } | null = null;
    void loadSatelliteDayNightTextures()
      .then((loaded) => {
        if (disposed) {
          loaded.dayTexture.dispose();
          loaded.nightTexture.dispose();
          return;
        }
        satDayTex = loaded.dayTexture;
        satNightTex = loaded.nightTexture;
        applyDayNightTextures(dayNightMaterial, loaded.dayTexture, loaded.nightTexture);
        dayTexture.dispose();
        nightTexture.dispose();
      })
      .catch(() => {
        // 保留内置占位纹理，不影响主画面渲染
      });

    const rect = host.getBoundingClientRect();
    const initialW = Math.max(1, Math.round(rect.width));
    const initialH = Math.max(1, Math.round(rect.height));
    const computeOffset = (w: number): [number, number] => (w >= 1080 ? [-56, 8] : [0, 0]);
    globe
      .width(initialW)
      .height(initialH)
      .globeOffset(computeOffset(initialW))
      .backgroundColor('rgba(0,0,0,0)')
      .globeMaterial(dayNightMaterial)
      .showAtmosphere(true)
      .atmosphereColor('#87CEEB')
      .atmosphereAltitude(0.18)
      .showGraticules(false)
      .pointLat('lat')
      .pointLng('lng')
      .pointAltitude('altitude')
      .pointRadius('radius')
      .pointColor('color')
      .pointResolution(8)
      .pointsTransitionDuration(0)
      .pointLabel(() => '')
      .arcStartLat('startLat')
      .arcStartLng('startLng')
      .arcEndLat('endLat')
      .arcEndLng('endLng')
      .arcColor('color')
      .arcStroke('stroke')
      .arcAltitude('altitude')
      .arcCurveResolution(36)
      .arcCircularResolution(4)
      .arcDashLength(ARC_DASH_LENGTH)
      .arcsTransitionDuration(0)
      .arcLabel(() => '')
      .ringLat('lat')
      .ringLng('lng')
      .ringMaxRadius('maxR')
      .ringPropagationSpeed('speed')
      .ringRepeatPeriod('period')
      .ringColor((d: object) => {
        const ring = d as GlobeRingDatum;
        if (ring.kind === 'alert') {
          return (tVal: number) => `rgba(255, 45, 45, ${Math.max(0, 0.92 - tVal).toFixed(3)})`;
        }
        return (tVal: number) => `rgba(0, 235, 95, ${Math.max(0, 0.92 - tVal).toFixed(3)})`;
      })
      .onPointHover((pt: object | null) => {
        const datum = pt as GlobePointDatum | null;
        interactionRef.current.hovering = Boolean(datum);
        if (!datum) {
          setHovered(null);
          return;
        }
        setHovered({
          kind: datum.kind,
          event: datum.event,
          edge: datum.edge,
          screenX: pointerPosRef.current.x,
          screenY: pointerPosRef.current.y,
        });
      })
      .onArcHover((arc: object | null) => {
        const datum = arc as GlobeArcDatum | null;
        interactionRef.current.hovering = Boolean(datum);
        if (!datum) {
          setHovered(null);
          return;
        }
        setHovered({
          kind: 'arc',
          event: datum.event,
          screenX: pointerPosRef.current.x,
          screenY: pointerPosRef.current.y,
        });
      });

    // 初始视角对准实时晨昏线附近，清晰展现昼夜交界与全球连线
    const startLng = ((((initialSolar.lon + 86 + 180) % 360) + 360) % 360) - 180;
    globe.pointOfView({ lat: 16, lng: startLng, altitude: 2.34 }, 0);

    const controls = globe.controls();
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 155;
    controls.maxDistance = 480;
    controls.autoRotate = motion.current.canOrbit;
    controls.autoRotateSpeed = 0.45;

    const onControlStart = () => {
      interactionRef.current.dragging = true;
      controls.autoRotate = false;
    };
    const onControlEnd = () => {
      interactionRef.current.dragging = false;
      interactionRef.current.holdUntil = Date.now() + 800;
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('end', onControlEnd);

    const onPointerMove = (e: PointerEvent) => {
      const box = stage.getBoundingClientRect();
      pointerPosRef.current = { x: e.clientX - box.left, y: e.clientY - box.top };
      setHovered((prev) =>
        prev
          ? { ...prev, screenX: pointerPosRef.current.x, screenY: pointerPosRef.current.y }
          : null,
      );
    };
    const onPointerLeave = () => {
      interactionRef.current.hovering = false;
      setHovered(null);
    };
    stage.addEventListener('pointermove', onPointerMove);
    stage.addEventListener('pointerleave', onPointerLeave);

    // 实时太阳直射点更新（每 15 秒按真实 UTC 时间同步昼夜晨昏线）
    let latestSolar: SolarPosition = initialSolar;
    const updateSolar = () => {
      latestSolar = getSubsolarPoint(new Date());
      const c = globe.getCoords(latestSolar.lat, latestSolar.lon, 0);
      updateDayNightSunDirection(dayNightMaterial, c.x, c.y, c.z);
    };
    const solarTimer = setInterval(updateSolar, 15_000);

    // 定期合并高并发弧线并清理过期连线（每 500ms 批量刷入新弧线，仅在确有过期条目时清理）
    const flushTimer = setInterval(() => {
      if (pendingArcQueueRef.current.length > 0) {
        flushPendingArcs();
        return;
      }
      const now = Date.now();
      if (routesRef.current.some((item) => isRouteExpired(item, now))) {
        syncGlobeLayers();
      }
    }, GLOBE_FLUSH_MS);

    // FPS 与自动自转状态采样
    let rafId = 0;
    let frames = 0;
    let sampleAt = performance.now();
    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      frames += 1;

      const shouldPause =
        !motion.current.canOrbit ||
        interactionRef.current.dragging ||
        interactionRef.current.hovering ||
        Date.now() < interactionRef.current.holdUntil;
      controls.autoRotate = !shouldPause;

      if (now - sampleAt >= 500) {
        const fps = Math.round((frames * 1000) / (now - sampleAt));
        frames = 0;
        sampleAt = now;
        const activeEdges = new Set(routesRef.current.map((r) => r.event.colo)).size;
        const snap: GlobeTelemetry = {
          fps,
          activeArcs: routesRef.current.length,
          activeEdges,
          autoOrbit: !shouldPause,
          webglAvailable: true,
          solar: latestSolar,
        };
        setTelemetry(snap);
        telemetryCbRef.current?.(snap);
      }
    };
    rafId = requestAnimationFrame(tick);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        const box = host.getBoundingClientRect();
        if (box.width > 0 && box.height > 0) {
          const w = Math.round(box.width);
          globe.width(w).height(Math.round(box.height)).globeOffset(computeOffset(w));
        }
      });
      observer.observe(host);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearInterval(solarTimer);
      clearInterval(flushTimer);
      observer?.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerleave', onPointerLeave);
      globe._destructor();
      dayTexture.dispose();
      nightTexture.dispose();
      satDayTex?.dispose();
      satNightTex?.dispose();
      dayNightMaterial.dispose();
      globeRef.current = null;
      host.replaceChildren();
    };
  }, []);

  useEffect(() => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.controls().enableDamping = !still;
    // Frozen dashes would hide most of a newly drawn route. Show the whole arc at rest.
    globe
      .arcDashGap(still ? 0 : ARC_DASH_GAP)
      .arcDashInitialGap(still ? 0 : 'initialGap')
      .arcDashAnimateTime(still ? 0 : ARC_DASH_ANIMATE_MS);
    syncGlobeLayers();
  }, [still]);

  // CSSOM 定位悬浮 Tooltip（不输出 style 属性，严守 style-src 'self'）
  useEffect(() => {
    const tip = tooltipRef.current;
    const stage = stageRef.current;
    if (!tip || !stage || !hovered) return;
    const rect = stage.getBoundingClientRect();
    const tipW = tip.offsetWidth || 248;
    const tipH = tip.offsetHeight || 140;
    let x = hovered.screenX + 16;
    let y = hovered.screenY + 16;
    if (x + tipW > rect.width - 10) x = hovered.screenX - tipW - 16;
    if (y + tipH > rect.height - 10) y = hovered.screenY - tipH - 16;
    tip.style.transform = `translate3d(${Math.max(8, Math.round(x))}px, ${Math.max(8, Math.round(y))}px, 0)`;
  }, [hovered]);

  const routeLabel = (ev: MappedTrafficEvent) => {
    if (ev.hostname && ev.slug) return `${ev.hostname}/${ev.slug}`;
    if (ev.ip) return maskIP(ev.ip);
    return `${ev.country} · ${ev.city}`;
  };

  if (!telemetry.webglAvailable) {
    return (
      <div className="ta-monitor-stage">
        <div className="empty">
          <h3>{t.webglFallbackTitle}</h3>
          <p>{t.webglFallbackDetail}</p>
        </div>
      </div>
    );
  }

  return (
    <div ref={stageRef} className="ta-monitor-stage">
      <div ref={hostRef} className="ta-monitor-globe-host" role="img" aria-label={t.globeTitle} />
      <div className="ta-monitor-dock" role="toolbar" aria-label={t.controlsHint}>
        <button
          type="button"
          className="icon-button ta-monitor-dock-btn"
          title={t.btnZoomOut}
          aria-label={t.btnZoomOut}
          onClick={() => {
            const g = globeRef.current;
            if (!g) return;
            const pov = g.pointOfView();
            g.pointOfView(
              { lat: pov.lat, lng: pov.lng, altitude: Math.min(3.8, pov.altitude * 1.2) },
              still ? 0 : 300,
            );
          }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5M8 11h6" />
          </svg>
        </button>
        <button
          type="button"
          className="icon-button ta-monitor-dock-btn"
          title={t.btnResetView}
          aria-label={t.btnResetView}
          onClick={() => {
            const g = globeRef.current;
            if (!g) return;
            const sun = getSubsolarPoint();
            const terminatorLng = ((((sun.lon + 86 + 180) % 360) + 360) % 360) - 180;
            interactionRef.current.holdUntil = Date.now() + 1400;
            g.pointOfView({ lat: 16, lng: terminatorLng, altitude: 2.34 }, still ? 0 : 900);
          }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            aria-hidden="true"
          >
            <path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.5M4 4v4.5h4.5" />
          </svg>
        </button>
        <button
          type="button"
          className="icon-button ta-monitor-dock-btn"
          title={t.btnFocusSun}
          aria-label={t.btnFocusSun}
          onClick={() => {
            const g = globeRef.current;
            if (!g) return;
            const sun = getSubsolarPoint();
            interactionRef.current.holdUntil = Date.now() + 2600;
            g.controls().autoRotate = false;
            g.pointOfView({ lat: sun.lat, lng: sun.lon, altitude: 2.3 }, still ? 0 : 900);
          }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2.5M12 19.5V22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2 12h2.5M19.5 12H22M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" />
          </svg>
        </button>
        <button
          type="button"
          className="icon-button ta-monitor-dock-btn"
          title={t.btnZoomIn}
          aria-label={t.btnZoomIn}
          onClick={() => {
            const g = globeRef.current;
            if (!g) return;
            const pov = g.pointOfView();
            g.pointOfView(
              { lat: pov.lat, lng: pov.lng, altitude: Math.max(0.75, pov.altitude * 0.82) },
              still ? 0 : 300,
            );
          }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5M11 8v6M8 11h6" />
          </svg>
        </button>
      </div>

      <div className="ta-monitor-stage-bar">
        <div className="ta-monitor-legend-inline" aria-hidden="true">
          <span className="ta-legend-chip">
            <i className="ta-legend-dot is-day" />
            {t.legendDay}
          </span>
          <span className="ta-legend-chip">
            <i className="ta-legend-dot is-night" />
            {t.legendNight}
          </span>
          <span className="ta-legend-chip">
            <i className="ta-legend-dot is-normal" />
            {t.legendNormal}
          </span>
          <span className="ta-legend-chip">
            <i className="ta-legend-dot is-alert" />
            {t.legendAlert}
          </span>
          <span className="ta-legend-chip">
            <i className="ta-legend-dot is-edge" />
            {t.legendEdge}
          </span>
        </div>
        <div className="ta-monitor-stage-stats">
          <span className="quiet-pill">
            {t.solarLabel}: {formatCoords(telemetry.solar.lat, telemetry.solar.lon)}
          </span>
          <button
            type="button"
            className="quiet-pill"
            title={still ? t.statusPaused : orbitHeld ? t.orbitHold : t.toggleOrbit}
            aria-pressed={canOrbit}
            disabled={still}
            onClick={() => setOrbitEnabled((value) => !value)}
          >
            <span>
              {t.autoOrbitLabel}
              <span aria-hidden="true">
                {still ? t.autoOrbitPaused : canOrbit ? t.autoOrbitOn : t.autoOrbitOff}
              </span>
            </span>
          </button>
          <span className="quiet-pill">
            {t.fpsLabel}: {telemetry.fps}
          </span>
        </div>
      </div>

      <div
        ref={tooltipRef}
        role="tooltip"
        aria-hidden={!hovered}
        className={`chart-tooltip ta-monitor-tooltip ${hovered ? 'is-visible' : ''}`}
      >
        {hovered?.kind === 'edge' && hovered.edge && (
          <>
            <div className="ta-monitor-tooltip-head">
              <strong>
                {hovered.edge.colo} · {hovered.edge.city}
              </strong>
              <span className="code-badge">{t.tooltipEdgeTitle}</span>
            </div>
            <span>
              {t.tooltipEdgeCoords}
              <b>{formatCoords(hovered.edge.lat, hovered.edge.lon)}</b>
            </span>
            <span>
              {t.tooltipEdgeHits}
              <b>{hovered.edge.hits}</b>
            </span>
          </>
        )}
        {(hovered?.kind === 'visitor' || hovered?.kind === 'arc') && hovered.event && (
          <>
            <div className="ta-monitor-tooltip-head">
              <strong>
                {hovered.event.city} → {hovered.event.colo}
              </strong>
              <span className="code-badge">
                {hovered.kind === 'arc' ? t.tooltipArcTitle : hovered.event.country}
              </span>
            </div>
            <span>
              {t.tooltipVisitorCoords}
              <b>{formatCoords(hovered.event.lat, hovered.event.lon)}</b>
            </span>
            <span>
              {t.tooltipEdgeColo}
              <b>
                {hovered.event.colo} · {hovered.event.edgeCity}
              </b>
            </span>
            <span>
              {t.tooltipRoute}
              <b>{routeLabel(hovered.event)}</b>
            </span>
            <span>
              {t.tooltipStatus}
              <b>
                {hovered.event.outcome === 'ok'
                  ? t.statusOkLabel
                  : hovered.event.outcome === 'blocked'
                    ? t.statusBlockedLabel
                    : t.statusErrorLabel}
                {hovered.event.statusCode ? ` (${hovered.event.statusCode})` : ''}
              </b>
            </span>
            <span>
              {t.tooltipTime}
              <b>{formatClock(new Date(hovered.event.timestamp), false)}</b>
            </span>
          </>
        )}
      </div>
    </div>
  );
});
