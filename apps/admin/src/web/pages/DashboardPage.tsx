import React from 'react';
import type { AppState } from '../models';
import { UI } from '../i18n-dict';
import { Empty, Icon, TrafficChart } from '../components';
import { ComponentCard, MetricCard } from '../tailadmin/ComponentCard';
import { MetricNumber } from '../MetricNumber';
import { analyticsUnavailableDetail } from '../error-message';

interface Props {
  state: Pick<AppState, 'summary' | 'analytics' | 'locale' | 'session'>;
  onNavigate: (page: 'analytics' | 'links') => void;
  children: React.ReactNode;
}

export function DashboardPage({ state: s, onNavigate, children }: Props) {
  const ui = UI[s.locale];
  const values = [s.summary.links, s.summary.active, s.summary.expired, s.summary.domains];
  return (
    <>
      <section className="metric-grid">
        {ui.dashboard.metrics.map(([label, hint, icon], index) => (
          <MetricCard
            key={label}
            label={label}
            hint={hint}
            icon={<Icon name={icon} size={23} />}
            value={
              values[index] === undefined ? (
                ui.common.notAvailable
              ) : (
                <MetricNumber value={values[index]} locale={s.locale} />
              )
            }
          />
        ))}
      </section>
      {s.session?.scopes?.includes('analytics:read') && (
        <ComponentCard
          title={ui.dashboard.chartTitle}
          desc={ui.dashboard.chartSubtitle}
          action={
            <span className="quiet-pill">
              {s.analytics?.available
                ? ui.dashboard.chartReady(Number(s.analytics.clicks ?? 0))
                : ui.dashboard.chartPending}
            </span>
          }
        >
          {s.analytics?.available ? (
            <TrafficChart rows={s.analytics.timeline ?? []} locale={s.locale} />
          ) : (
            <Empty
              title={ui.dashboard.analyticsConnect}
              detail={
                s.analytics
                  ? analyticsUnavailableDetail(s.analytics.reason, s.locale)
                  : ui.dashboard.analyticsReading
              }
              action={
                <button onClick={() => onNavigate('analytics')}>
                  {ui.dashboard.viewAnalytics} <Icon name="arrow" size={16} />
                </button>
              }
            />
          )}
        </ComponentCard>
      )}
      <ComponentCard
        title={ui.dashboard.recentTitle}
        desc={ui.dashboard.recentSubtitle}
        action={
          <button className="text-button" onClick={() => onNavigate('links')}>
            {ui.common.viewAll} <Icon name="arrow" size={16} />
          </button>
        }
      >
        {children}
      </ComponentCard>
    </>
  );
}
