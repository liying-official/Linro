import React from 'react';
import type { Locale } from './i18n';
import { formatNumber } from './view-format';

const duration = 460;
const timing: KeyframeAnimationOptions = {
  easing: 'cubic-bezier(0.2, 0.75, 0.2, 1)',
  fill: 'both',
};

function rollDigits(layer: HTMLElement, from: string, to: string, rising: boolean) {
  const animations: Animation[] = [];
  // Open or close the leading places as a group, e.g. the "1," in 999 ↔ 1,000.
  const extra = Math.abs(to.length - from.length);
  const leading = document.createElement('span');
  if (extra) {
    const group = document.createElement('span');
    group.className = 'metric-number__leading';
    group.appendChild(leading);
    layer.appendChild(group);
    animations.push(
      group.animate(
        {
          gridTemplateColumns: rising ? ['0fr', '1fr'] : ['1fr', '0fr'],
          opacity: rising ? [0, 1] : [1, 0],
        },
        { ...timing, duration: 340 },
      ),
    );
  }

  const longest = rising ? to : from;
  const direction = rising ? 1 : -1;
  Array.from(longest).forEach((character, index) => {
    const column = document.createElement('span');
    (index < extra ? leading : layer).appendChild(column);
    column.dataset.strip = character;
    if (!/\d/.test(character)) return;
    // Count from the units place so grouping marks stay aligned across updates.
    const place = longest.length - index;
    const start = Number(from.at(-place)) || 0;
    const end = Number(to.at(-place)) || 0;
    const steps = (direction * (end - start) + 10) % 10;
    if (!steps) return;
    const digits = Array.from({ length: steps + 1 }, (_, i) => (start + i * direction + 10) % 10);
    column.dataset.strip = (rising ? digits : digits.reverse()).join('\n');
    const offset = `translateY(-${steps * 100}%)`;
    animations.push(
      column.animate(
        { transform: rising ? ['none', offset] : [offset, 'none'] },
        { ...timing, duration: duration - Math.min(place - 1, 5) * 18 },
      ),
    );
  });
  return animations;
}

export function MetricNumber({ value, locale }: { value: unknown; locale: Locale }) {
  const text = formatNumber(value, locale);
  const number = Math.round(Number(value) || 0);
  const previous = React.useRef({ number: 0, text: '0' });
  const label = React.useRef<HTMLSpanElement>(null);
  const reels = React.useRef<HTMLSpanElement>(null);

  React.useLayoutEffect(() => {
    const from = previous.current;
    previous.current = { number, text };
    const output = label.current;
    const layer = reels.current;
    if (
      !output?.animate ||
      !layer ||
      from.number === number ||
      !Number.isSafeInteger(number) ||
      !Number.isSafeInteger(from.number) ||
      Math.min(number, from.number) < 0 ||
      document.hidden
    )
      return;
    const motion = window.matchMedia?.('(prefers-reduced-motion: no-preference)');
    if (!motion?.matches || output.getClientRects().length !== 1) return;

    // Only mask the real text visually. Copying and assistive technology always see the result.
    const animations = rollDigits(layer, from.text, text, number > from.number);
    const mask = output.animate({ opacity: [0, 0] }, { duration, fill: 'both' });
    const clear = () => {
      mask.onfinish = null;
      motion.removeEventListener('change', clear);
      mask.cancel();
      animations.forEach((animation) => animation.cancel());
      animations.length = 0;
      layer.replaceChildren();
    };
    mask.onfinish = clear;
    motion.addEventListener('change', clear);
    return clear;
  }, [number, text]);

  return (
    <span className="metric-number" data-columns={text.length}>
      <span ref={label}>{text}</span>
      <span ref={reels} className="metric-number__reels" aria-hidden="true" />
    </span>
  );
}
