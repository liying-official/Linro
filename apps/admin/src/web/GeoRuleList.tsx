import React from 'react';
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { MAX_TARGET_URL_CHARS } from '../../../../packages/shared/src/limits';
import type { Locale } from './i18n';
import type { optionLabels } from './LinkOptions';
import type { GeoRule } from './models';

export interface GeoRuleRow {
  id: number;
  rule: GeoRule;
}

interface Props {
  rows: GeoRuleRow[];
  setRows: React.Dispatch<React.SetStateAction<GeoRuleRow[]>>;
  labels: (typeof optionLabels)[Locale];
  disabled: boolean;
}

const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

export function GeoRuleList({ rows, setRows, labels: t, disabled }: Props) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      scrollBehavior: 'auto',
    }),
  );
  const locked = disabled || rows.length < 2;
  const position = (id: UniqueIdentifier) => rows.findIndex((row) => row.id === id) + 1;
  function reorder({ active, over }: DragEndEvent) {
    if (locked || !over || active.id === over.id) return;
    setRows((current) => {
      const from = current.findIndex((row) => row.id === active.id);
      const to = current.findIndex((row) => row.id === over.id);
      return from < 0 || to < 0 ? current : arrayMove(current, from, to);
    });
  }

  return (
    <DndContext
      sensors={sensors}
      modifiers={[vertical]}
      collisionDetection={closestCenter}
      onDragEnd={reorder}
      accessibility={{
        screenReaderInstructions: { draggable: t.sortHint },
        announcements: {
          onDragStart: ({ active }) => `${t.pickedUp} ${position(active.id)}`,
          onDragOver: ({ over }) =>
            over ? `${t.position} ${position(over.id)} / ${rows.length}` : undefined,
          onDragEnd: ({ over }) => (over ? `${t.dropped} ${position(over.id)}` : t.cancelled),
          onDragCancel: () => t.cancelled,
        },
      }}
    >
      <SortableContext items={rows} strategy={verticalListSortingStrategy} disabled={locked}>
        <div className="geo-rules">
          {rows.map(({ id, rule }, index) => (
            <SortableRule
              key={id}
              id={id}
              rule={rule}
              index={index}
              labels={t}
              disabled={locked}
              update={(change) =>
                setRows((current) =>
                  current.map((row) =>
                    row.id === id ? { ...row, rule: { ...row.rule, ...change } } : row,
                  ),
                )
              }
              remove={() => setRows((current) => current.filter((row) => row.id !== id))}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

interface RuleProps extends GeoRuleRow {
  index: number;
  labels: Props['labels'];
  disabled: boolean;
  update: (change: Partial<GeoRule>) => void;
  remove: () => void;
}

function SortableRule({ id, rule, index, labels: t, disabled, update, remove }: RuleProps) {
  const {
    attributes,
    listeners,
    isDragging,
    node,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
  } = useSortable({ id, attributes: { roleDescription: t.sortable } });

  // Update individual CSSOM properties under style-src 'self'.
  React.useLayoutEffect(() => {
    if (!node.current) return;
    node.current.style.transition = transition ?? '';
    node.current.style.transform = CSS.Translate.toString(transform) ?? '';
  }, [node, transform, transition]);

  return (
    <div className="geo-rule" ref={setNodeRef} data-dragging={isDragging || undefined}>
      <select
        aria-label={`${t.geo} ${index + 1}`}
        value={rule.kind}
        onChange={(event) => update({ kind: event.target.value as GeoRule['kind'], code: '' })}
      >
        <option value="country">{t.country}</option>
        <option value="continent">{t.continent}</option>
      </select>
      {rule.kind === 'country' ? (
        <input
          aria-label={`${t.code} ${index + 1}`}
          title={t.codeHint}
          placeholder="CN"
          value={rule.code}
          pattern="[A-Z]{2}"
          minLength={2}
          maxLength={2}
          required
          onChange={(event) => update({ code: event.target.value.toUpperCase() })}
        />
      ) : (
        <select
          aria-label={`${t.continent} ${index + 1}`}
          required
          value={rule.code}
          onChange={(event) => update({ code: event.target.value })}
        >
          <option value="">—</option>
          {Object.entries(t.regions).map(([code, label]) => (
            <option key={code} value={code}>
              {label} ({code})
            </option>
          ))}
        </select>
      )}
      <input
        aria-label={`${t.target} ${index + 1}`}
        type="url"
        placeholder="https://example.org/regional"
        maxLength={MAX_TARGET_URL_CHARS}
        required
        value={rule.target_url}
        onChange={(event) => update({ target_url: event.target.value })}
      />
      <div className="geo-rule-actions">
        <button
          type="button"
          className="geo-sort-handle"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          onPointerDownCapture={(event) => {
            // Move focus before the sensor clears the selection in an offscreen input.
            if (event.isPrimary && event.button === 0)
              event.currentTarget.focus({ preventScroll: true });
          }}
          aria-label={`${t.reorder} ${index + 1}`}
          title={t.sortHint}
          disabled={disabled}
        >
          <svg aria-hidden="true" viewBox="0 0 16 20" width="16" height="20" fill="currentColor">
            <circle cx="5" cy="4" r="1.5" />
            <circle cx="11" cy="4" r="1.5" />
            <circle cx="5" cy="10" r="1.5" />
            <circle cx="11" cy="10" r="1.5" />
            <circle cx="5" cy="16" r="1.5" />
            <circle cx="11" cy="16" r="1.5" />
          </svg>
        </button>
        <button
          type="button"
          className="danger-text"
          aria-label={`${t.remove} ${index + 1}`}
          title={t.remove}
          onClick={remove}
        >
          {t.removeShort}
        </button>
      </div>
    </div>
  );
}
