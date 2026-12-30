// SPDX-License-Identifier: AGPL-3.0-only
import type { SolarPosition } from './monitor-types';

/**
 * 基于 NOAA 天文太阳赤纬与均时差（Equation of Time）算法，
 * 根据当前实际 UTC 时间计算地球表面实时太阳直射点坐标 (sunLat, sunLon)。
 *
 * 校验：
 * - 春/秋分 12:00 UTC -> (0°N, 0°E) 本初子午线正午
 * - 12 月冬至附近 -> 太阳赤纬约 -23°S（南半球极昼、北半球极夜）
 * - 03:00 UTC（东京正午 12:00 JST）-> sunLon 约 +135°E
 */
export function getSubsolarPoint(date: Date = new Date()): SolarPosition {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((date.getTime() - startOfYear) / 86_400_000) + 1;
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;

  // 分数年角 γ（弧度）
  const gamma = ((2 * Math.PI) / 365.25) * (dayOfYear - 1 + (utcHours - 12) / 24);

  // 太阳赤纬 δ（弧度 -> 纬度）
  const declRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  // 均时差 EoT（分钟）
  const eotMinutes =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  // 太阳直射经度（每小时西移 15°）
  let lon = -15 * (utcHours - 12) - eotMinutes / 4;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  const lat = (declRad * 180) / Math.PI;

  return {
    lat: Number(lat.toFixed(2)),
    lon: Number(lon.toFixed(2)),
    utcIso: date.toISOString(),
  };
}
