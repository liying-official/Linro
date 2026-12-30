// SPDX-License-Identifier: AGPL-3.0-only
import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Locale } from '../i18n';
import { monitorLabels } from './monitor-i18n';
import type { PulsePoint, RegionRankPoint } from './monitor-types';

type PulseProps = { data: PulsePoint[]; locale: Locale; sampled?: boolean };

export function VisitsSparkBarChart({ data, locale, sampled }: PulseProps) {
  const t = monitorLabels[locale];
  const measure = sampled ? t.estimatedRequests : t.visitsCardTitle;
  const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 0 });
  const bars = data.slice(-24);

  return (
    <figure className="ta-monitor-spark-figure" aria-label={measure}>
      <div className="ta-monitor-spark-chart">
        <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={40}>
          <BarChart
            data={bars}
            margin={{ top: 6, right: 2, bottom: 2, left: 2 }}
            barCategoryGap="24%"
            accessibilityLayer
          >
            <XAxis dataKey="second" hide />
            <YAxis hide allowDecimals={false} domain={[0, 'dataMax + 1']} />
            <Tooltip
              cursor={{ fill: 'rgba(135, 206, 235, 0.22)' }}
              content={({ active, payload, label }) =>
                active && payload?.length ? (
                  <div className="chart-tooltip ta-monitor-spark-tooltip">
                    <strong>{String(label)}</strong>
                    <span>
                      {measure}
                      <b>{number(Number(payload[0]?.value) || 0)}</b>
                    </span>
                  </div>
                ) : null
              }
            />
            <Bar
              dataKey="requests"
              name={measure}
              fill="#87CEEB"
              stroke="#0D394A"
              strokeWidth={0.75}
              radius={[3, 3, 1, 1]}
              maxBarSize={8}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

/** 实时 30 秒吞吐脉冲 Recharts 区域图（统一替换 ApexCharts，主题 #87CEEB / #FFFFFF / #0D394A） */
export function TrafficPulseChart({ data, locale, sampled }: PulseProps) {
  const t = monitorLabels[locale];
  const measure = sampled ? t.estimatedPulseSeries : t.pulseSeriesName;
  const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 });
  const hasTraffic = data.some((point) => point.requests > 0);

  if (!hasTraffic) {
    return (
      <div className="empty ta-monitor-chart-empty">
        <h3>{t.pulseEmptyTitle}</h3>
        <p>{t.pulseEmptyDetail}</p>
      </div>
    );
  }

  return (
    <figure className="traffic-figure" aria-label={t.pulseTitle}>
      <div className="chart ta-traffic-chart ta-monitor-chart">
        <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
          <AreaChart
            data={data}
            margin={{ top: 18, right: 18, bottom: 4, left: 0 }}
            accessibilityLayer
          >
            <defs>
              <linearGradient id="linroMonitorPulseFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#87CEEB" stopOpacity={0.68} />
                <stop offset="100%" stopColor="#87CEEB" stopOpacity={0.06} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#D8EDF5" vertical={false} />
            <XAxis
              dataKey="second"
              axisLine={false}
              tickLine={false}
              minTickGap={34}
              tick={{ fill: '#0D394A', fontSize: 11 }}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
              width={52}
              tick={{ fill: '#0D394A', fontSize: 11 }}
              tickFormatter={number}
            />
            <Tooltip
              cursor={{ stroke: '#87CEEB', strokeWidth: 1 }}
              content={({ active, payload, label }) =>
                active && payload?.length ? (
                  <div className="chart-tooltip">
                    <strong>{String(label)}</strong>
                    <span>
                      {measure}
                      <b>{number(Number(payload[0]?.value) || 0)}</b>
                    </span>
                  </div>
                ) : null
              }
            />
            <Area
              name={measure}
              type="monotone"
              dataKey="requests"
              stroke="#0D394A"
              strokeWidth={2.2}
              fill="url(#linroMonitorPulseFill)"
              isAnimationActive={false}
              activeDot={{ r: 5, fill: '#87CEEB', stroke: '#0D394A', strokeWidth: 2 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <details className="chart-data">
        <summary>{t.viewChartData}</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t.pulseTableTime}</th>
                <th>{sampled ? t.estimatedRequests : t.pulseTableCount}</th>
              </tr>
            </thead>
            <tbody>
              {data.slice(-10).map((row) => (
                <tr key={row.second}>
                  <td>{row.second}</td>
                  <td>{number(row.requests)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/** Top 5 访问国家/地区 Recharts 横向柱状图 */
export function TopRegionsChart({
  rows,
  locale,
  sampled,
}: {
  rows: RegionRankPoint[];
  locale: Locale;
  sampled?: boolean;
}) {
  const t = monitorLabels[locale];
  const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 });
  const measure = sampled ? t.estimatedRequests : t.regionsTableCount;

  if (!rows.length) {
    return (
      <div className="empty ta-monitor-chart-empty">
        <h3>{t.regionsEmptyTitle}</h3>
        <p>{t.regionsEmptyDetail}</p>
      </div>
    );
  }

  const chartData = rows.map((row) => ({
    ...row,
    label: `${row.code} · ${row.name}`,
  }));

  return (
    <figure className="traffic-figure" aria-label={t.regionsTitle}>
      <div className="chart ta-traffic-chart ta-monitor-chart">
        <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
          <BarChart
            data={chartData}
            layout="vertical"
            margin={{ top: 14, right: 20, bottom: 4, left: 8 }}
            accessibilityLayer
          >
            <CartesianGrid stroke="#D8EDF5" horizontal={false} />
            <XAxis
              type="number"
              allowDecimals={false}
              axisLine={false}
              tickLine={false}
              tick={{ fill: '#0D394A', fontSize: 11 }}
              tickFormatter={number}
            />
            <YAxis
              type="category"
              dataKey="label"
              width={124}
              axisLine={false}
              tickLine={false}
              tick={{ fill: '#0D394A', fontSize: 12 }}
            />
            <Tooltip
              cursor={{ fill: '#EFF8FC' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const item = payload[0]?.payload as RegionRankPoint | undefined;
                if (!item) return null;
                return (
                  <div className="chart-tooltip">
                    <strong>
                      {item.code} · {item.name}
                    </strong>
                    <span>
                      {measure}
                      <b>{number(item.requests)}</b>
                    </span>
                    <span>
                      {t.regionsTableShare}
                      <b>{item.share.toFixed(1)}%</b>
                    </span>
                  </div>
                );
              }}
            />
            <Bar
              name={sampled ? t.estimatedRequests : t.regionsSeriesName}
              dataKey="requests"
              fill="#87CEEB"
              stroke="#0D394A"
              strokeWidth={1.25}
              radius={[0, 8, 8, 0]}
              barSize={22}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="chart-data">
        <summary>{t.viewChartData}</summary>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t.regionsTableRegion}</th>
                <th>{measure}</th>
                <th>{t.regionsTableShare}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.code}>
                  <td>
                    {row.code} · {row.name}
                  </td>
                  <td>{number(row.requests)}</td>
                  <td>{row.share.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
