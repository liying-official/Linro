import React from 'react';
import { DayPicker } from 'react-day-picker';
import { zhCN } from 'react-day-picker/locale/zh-CN';
import type { Locale } from './i18n';

interface Props {
  locale: Locale;
  initial: string;
  onApply: (value: string) => void;
}

// Keep the wall clock separate from the date, including through DST folds.
function localDay(date: Date) {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function ExpiryCalendar({ locale, initial, onApply }: Props) {
  const zh = locale === 'zh-CN';
  const [date, time = '23:59:59'] = initial.split('T');
  const [selected, setSelected] = React.useState(() => {
    if (!date) return undefined;
    const day = new Date(`${date}T12:00`);
    return Number.isFinite(day.getTime()) ? day : undefined;
  });
  const clock = React.useRef<HTMLInputElement>(null);
  const apply = () => {
    if (selected && clock.current?.reportValidity()) {
      onApply(`${localDay(selected)}T${clock.current.value}`);
    }
  };
  return (
    <>
      <DayPicker
        locale={zh ? zhCN : undefined}
        mode="single"
        navLayout="around"
        defaultMonth={selected}
        selected={selected}
        onSelect={setSelected}
        required
        fixedWeeks
        showOutsideDays
        autoFocus
      />
      <div className="expiry-time">
        <span aria-live="polite">
          {selected
            ? selected.toLocaleDateString(locale, { dateStyle: 'medium' })
            : zh
              ? '请选择日期'
              : 'Choose a date'}
        </span>
        <input
          ref={clock}
          type="time"
          step={1}
          required
          aria-label={zh ? '本地时间' : 'Local time'}
          defaultValue={time}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              apply();
            }
          }}
        />
      </div>
      <div className="expiry-actions">
        <button type="button" className="text-button expiry-clear" onClick={() => onApply('')}>
          {zh ? '清除到期时间' : 'Clear expiration'}
        </button>
        <button type="button" className="primary expiry-apply" disabled={!selected} onClick={apply}>
          {zh ? '应用' : 'Apply'}
        </button>
      </div>
    </>
  );
}
