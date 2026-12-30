import React from 'react';
import { createPortal } from 'react-dom';
import { UI } from './i18n-dict';
import type { Locale } from './i18n';
import { Field, Icon } from './components';
import { handleDialogKey } from './dialog-focus';
import { kvCacheError } from './form-requests';
import {
  DEFAULT_REDIRECT_CACHE_TTL_SECONDS,
  MAX_TARGET_URL_CHARS,
  MAX_TEXT_RESPONSE_CHARS,
} from '../../../../packages/shared/src/limits';
import { LinkOptions } from './LinkOptions';
import { responseLabels } from './response-ui';
import { localDateTime } from './view-format';
import type { DomainOption, LinkRow, SessionData } from './models';

const ExpiryCalendar = React.lazy(() =>
  import('./expiry-calendar').catch(() => ({
    default: ({ locale }: { locale: Locale }) => (
      <p role="alert">
        {locale === 'zh-CN'
          ? '无法加载日历。请直接输入到期时间。'
          : 'Calendar unavailable. Enter the expiration time directly.'}
      </p>
    ),
  })),
);

function ExpiryField({
  locale,
  pending,
  value,
}: {
  locale: Locale;
  pending: boolean;
  value: string;
}) {
  const ui = UI[locale];
  const choose = locale === 'zh-CN' ? '选择到期日期' : 'Choose expiration date';
  const id = React.useId();
  const input = React.useRef<HTMLInputElement>(null);
  const dialog = React.useRef<HTMLDialogElement>(null);
  // null closes the picker; an empty string opens it without a selected date.
  const [initial, setInitial] = React.useState<string | null>(null);
  const close = () => {
    // Close while still mounted so the browser can restore focus to the trigger.
    dialog.current?.close();
    setInitial(null);
  };
  React.useLayoutEffect(() => {
    if (pending) {
      setInitial(null);
      return;
    }
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, [initial, pending]);

  return (
    <div className="field expiry-field">
      <label htmlFor={id}>{ui.modals.fieldExpires}</label>
      <div className="expiry-control">
        <input
          ref={input}
          id={id}
          aria-describedby={id + '-hint'}
          type="datetime-local"
          name="expires_at"
          step={1}
          defaultValue={value}
          readOnly={pending}
        />
        <button
          className="icon-button expiry-trigger"
          type="button"
          aria-label={choose}
          title={choose}
          aria-haspopup="dialog"
          aria-expanded={initial !== null}
          disabled={pending}
          onClick={(event) => {
            event.currentTarget.focus();
            setInitial(input.current!.value);
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <path d="M7 3v4m10-4v4M3 10h18M8 15h2m4 0h2" />
          </svg>
        </button>
      </div>
      <small id={id + '-hint'}>{ui.modals.fieldExpiresHint}</small>
      {/* Keep the draft time control outside the link form and its validation. */}
      {initial !== null &&
        !pending &&
        createPortal(
          <dialog
            ref={dialog}
            className="expiry-calendar"
            aria-labelledby={id + '-title'}
            onCancel={close}
            onKeyDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              if (event.target === event.currentTarget) close();
            }}
          >
            <div className="expiry-panel" onKeyDown={(event) => handleDialogKey(event, close)}>
              <div className="expiry-heading">
                <strong id={id + '-title'}>{ui.modals.fieldExpires}</strong>
                <button
                  type="button"
                  className="icon-button"
                  onClick={close}
                  aria-label={ui.common.close}
                >
                  <Icon name="close" />
                </button>
              </div>
              <React.Suspense fallback={<p role="status">{ui.common.loading}</p>}>
                <ExpiryCalendar
                  locale={locale}
                  initial={initial}
                  onApply={(dateTime) => {
                    input.current!.value = dateTime;
                    close();
                  }}
                />
              </React.Suspense>
            </div>
          </dialog>,
          document.body,
        )}
    </div>
  );
}

interface Props {
  locale: Locale;
  row?: LinkRow;
  domains: DomainOption[];
  features?: SessionData['features'];
  pending: boolean;
  responseMode: 'redirect' | 'text';
  plainTextDraft: string;
  onModeChange: (mode: 'redirect' | 'text') => void;
  onTextChange: (draft: string) => void;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  footer: React.ReactNode;
}
export function LinkForm({
  locale,
  row,
  domains,
  features,
  pending,
  responseMode,
  plainTextDraft,
  onModeChange,
  onTextChange,
  onSubmit,
  footer,
}: Props) {
  const ui = UI[locale];
  const cacheInput = React.useRef<HTMLInputElement>(null);
  const cacheErrorId = React.useId();
  const [cacheError, setCacheError] = React.useState('');
  const submit: React.FormEventHandler<HTMLFormElement> = (event) => {
    const input = cacheInput.current;
    const error = input?.value ? kvCacheError(input.valueAsNumber, locale) : '';
    if (input && error) {
      event.preventDefault();
      setCacheError(error);
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: 'center' });
      return;
    }
    onSubmit(event);
  };
  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        <Field label={responseLabels[locale].mode} wide>
          <select
            name="response_mode"
            value={responseMode}
            disabled={pending}
            onChange={(event) => onModeChange(event.target.value === 'text' ? 'text' : 'redirect')}
          >
            <option value="redirect">{responseLabels[locale].redirect}</option>
            <option value="text">{responseLabels[locale].text}</option>
          </select>
        </Field>
        {responseMode === 'text' && (
          <Field label={responseLabels[locale].content} hint={responseLabels[locale].hint} wide>
            <textarea
              name="text_content"
              rows={8}
              maxLength={MAX_TEXT_RESPONSE_CHARS}
              required
              value={plainTextDraft}
              onChange={(event) => onTextChange(event.target.value)}
              autoFocus
            />
          </Field>
        )}
        <Field label={ui.modals.fieldDomain}>
          <select
            name="domain_id"
            defaultValue={row?.domain_id ?? domains[0]?.id}
            onChange={(event) => {
              if (!row) {
                const code = event.currentTarget.form?.elements.namedItem(
                  'redirect_code',
                ) as HTMLSelectElement | null;
                if (code)
                  code.value = String(
                    domains.find((domain) => domain.id === event.currentTarget.value)
                      ?.default_redirect_code ?? 301,
                  );
              }
            }}
            required
          >
            {row && !domains.some((domain) => domain.id === row.domain_id) && (
              <option value={row.domain_id}>{row.hostname}</option>
            )}
            {domains.map((domain) => (
              <option key={domain.id} value={domain.id}>
                {domain.hostname}
                {domain.enabled ? '' : locale === 'zh-CN' ? '（已停用）' : ' (disabled)'}
              </option>
            ))}
          </select>
        </Field>
        <Field label={ui.modals.fieldSlug} hint={ui.modals.fieldSlugHint}>
          <input
            name="slug"
            defaultValue={row?.slug ?? ''}
            pattern="[A-Za-z0-9_\-]{1,64}"
            maxLength={64}
            required={!!row}
            placeholder={ui.modals.fieldSlugPlaceholder}
          />
        </Field>
        {responseMode === 'redirect' && (
          <Field label={ui.modals.fieldTarget} hint={ui.modals.fieldTargetHint} wide>
            <input
              name="target_url"
              type="url"
              required
              maxLength={MAX_TARGET_URL_CHARS}
              defaultValue={row?.target_url ?? ''}
              placeholder="https://example.com/your-page"
              autoFocus
            />
          </Field>
        )}
        <Field label={ui.modals.fieldTitle}>
          <input name="title" maxLength={200} defaultValue={row?.title ?? ''} />
        </Field>
        {responseMode === 'redirect' && (
          <Field label={ui.modals.fieldCode}>
            <select
              name="redirect_code"
              defaultValue={row?.redirect_code ?? domains[0]?.default_redirect_code ?? 301}
            >
              {[301, 302, 307, 308].map((code) => (
                <option key={code} value={code}>
                  {code} ·{' '}
                  {[301, 308].includes(code) ? ui.modals.codePermanent : ui.modals.codeTemporary}
                </option>
              ))}
            </select>
          </Field>
        )}
        {responseMode === 'redirect' && (
          <Field label={ui.modals.fieldQuery} hint={ui.modals.fieldQueryHint}>
            <select name="query_mode" defaultValue={row?.query_mode ?? 'discard'}>
              <option value="discard">{ui.modals.queryDiscard}</option>
              <option value="merge">{ui.modals.queryMerge}</option>
              <option value="replace">{ui.modals.queryReplace}</option>
            </select>
          </Field>
        )}
        <ExpiryField locale={locale} pending={pending} value={localDateTime(row?.expires_at)} />
        {responseMode === 'redirect' && (
          <Field label={ui.modals.fieldCache} hint={ui.modals.fieldCacheHint}>
            <input
              name="cache_ttl"
              type="number"
              min="0"
              max="3600"
              required
              defaultValue={row?.cache_ttl ?? 0}
            />
          </Field>
        )}
        <Field
          label={locale === 'zh-CN' ? 'KV 路由缓存（秒）' : 'KV route cache (seconds)'}
          hint={
            locale === 'zh-CN'
              ? `留空继承全局 ${features?.redirect_cache_default_ttl ?? DEFAULT_REDIRECT_CACHE_TTL_SECONDS} 秒；0 禁用，或 60–86400 秒。密码、浏览器检查、次数限制、到期、地区分流和纯文本会跳过 KV。此项不改变浏览器缓存。`
              : `Blank inherits the global ${features?.redirect_cache_default_ttl ?? DEFAULT_REDIRECT_CACHE_TTL_SECONDS} seconds; 0 disables KV, or use 60–86400. Password, browser checks, limits, expiry, geo routing, and text bypass KV. Browser caching is separate.`
          }
          wide
        >
          <input
            name="kv_cache_ttl"
            ref={cacheInput}
            aria-invalid={cacheError ? true : undefined}
            aria-describedby={cacheError ? cacheErrorId : undefined}
            onInput={() => setCacheError('')}
            type="number"
            min="0"
            max="86400"
            step="1"
            defaultValue={row?.kv_cache_ttl ?? ''}
            placeholder={locale === 'zh-CN' ? '继承全局' : 'Inherit global'}
          />
          {cacheError && (
            <span className="field-error" id={cacheErrorId} role="alert">
              {cacheError}
            </span>
          )}
        </Field>
        <label className="checkbox-field">
          <input type="checkbox" name="enabled" defaultChecked={row ? !!row.enabled : true} />
          {ui.modals.fieldEnabledLink}
        </label>
        <Field label={ui.modals.fieldDescription} wide>
          <textarea
            name="description"
            rows={3}
            maxLength={2000}
            defaultValue={row?.description ?? ''}
          />
        </Field>
      </div>
      <LinkOptions
        key={row?.id ?? 'new'}
        textMode={responseMode === 'text'}
        locale={locale}
        link={row}
        passwordsConfigured={!!features?.passwords_configured}
        browserChecksConfigured={!!features?.browser_checks_configured}
        disabled={pending}
      />
      <div className="warning-note">
        {responseMode === 'text' ? responseLabels[locale].warning : ui.modals.linkWarning}
      </div>
      {footer}
    </form>
  );
}
