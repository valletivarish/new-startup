'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { GripVertical, LayoutGrid, Settings2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AddWidgets } from './add-widgets';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/notice';
import { cn } from '@/components/ui/cn';
import {
  BOARD_COLS,
  addWidget,
  colsAt,
  dropIndex,
  moveSection,
  normalizeLayout,
  parsePrefs,
  readStored,
  setCols,
  setHidden,
  setSetting,
  storageKey,
  writeStored,
  type Cols,
  type DashboardPrefs,
  type Layout,
  type WidgetSpec,
} from '@/lib/dashboard-layout';

export interface Widget extends WidgetSpec {
  title: string;
  /** One line on what it shows, for the Add widgets list and an empty widget while customising. */
  note: string;
  /** Called only for widgets on the board, so a removed one never mounts or fetches. */
  render: (settings: Record<string, string>) => ReactNode;
}

/** The person's saved product and layouts; defaults until the browser's copy is read after mount. */
export function useDashboardPrefs(orgId: string | undefined, userId: string | undefined) {
  const key = orgId && userId ? storageKey(orgId, userId) : null;
  const [prefs, setPrefs] = useState<DashboardPrefs>(() => parsePrefs(null));
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    if (!key) return;
    setPrefs(parsePrefs(readStored(key)));
    // Another tab changed the layout: follow it.
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) setPrefs(parsePrefs(e.newValue));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  function update(next: DashboardPrefs) {
    setPrefs(next);
    if (key) setSaveFailed(!writeStored(key, next));
  }
  return { prefs, update, saveFailed };
}

// Laptop: the widget's own width. Tablet: 2 columns, so 3 and 4 fill it. Phone: always one.
const SPAN: Record<Cols, string> = {
  1: 'lg:col-span-1',
  2: 'md:col-span-2 lg:col-span-2',
  3: 'md:col-span-2 lg:col-span-3',
  4: 'md:col-span-2 lg:col-span-4',
};

/** Follows one pointer on the window until it lifts: moving a widget in the page drops pointer capture. */
function followPointer(e: PointerEvent, onMove: (x: number, y: number) => void, onEnd: () => void) {
  const move = (ev: globalThis.PointerEvent) => {
    if (ev.pointerId === e.pointerId) onMove(ev.clientX, ev.clientY);
  };
  const end = (ev: globalThis.PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    onEnd();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

/**
 * A product's home as a 4-column board of widgets. While customising, the widgets stay live on the
 * board: drag one by its title bar to any place, drag its right edge to make it 1 to 4 columns
 * wide, open its settings to change what it shows, or remove it. Every handle also works from the
 * keyboard. Removed widgets wait under "Add widgets".
 */
export function CustomDashboard({
  widgets,
  layout: saved,
  onChange,
  editing,
  onEdit,
  onDone,
  saveFailed,
}: {
  widgets: Widget[];
  layout: unknown;
  onChange: (layout: Layout) => void;
  editing: boolean;
  onEdit: () => void;
  onDone: () => void;
  saveFailed: boolean;
}) {
  const layout = normalizeLayout(saved, widgets);
  const byId = new Map(widgets.map((w) => [w.id, w]));
  const onBoard = layout.order.filter((id) => !layout.hidden.includes(id));
  const removed = layout.order.filter((id) => layout.hidden.includes(id));
  const [said, setSaid] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<string | null>(null);
  const cells = useRef(new Map<string, HTMLElement>());
  const board = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // The board can start below the fold (under the setup steps): bring it into view and focus it.
  useEffect(() => {
    if (!editing) {
      setSettingsOpen(null);
      return;
    }
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [editing]);

  function change(next: Layout, message: string) {
    if (next === layout) return;
    onChange(next);
    setSaid(message);
  }
  const title = (id: string) => byId.get(id)?.title ?? id;

  // Places count widgets on the board; removed ones keep their place in `order` out of sight.
  function moveTo(id: string, place: number) {
    const clamped = Math.max(0, Math.min(onBoard.length - 1, place));
    const target = onBoard[clamped];
    if (target === undefined) return;
    change(
      moveSection(layout, id, layout.order.indexOf(target)),
      `${title(id)} moved to place ${clamped + 1} of ${onBoard.length}`,
    );
  }
  function resize(id: string, cols: number) {
    const next = setCols(layout, id, cols);
    change(next, `${title(id)} is ${next.cols[id]} of ${BOARD_COLS} columns wide`);
  }

  // The latest board, for the window listeners of a drag in progress.
  const live = useRef({ moveTo, resize, onBoard });
  live.current = { moveTo, resize, onBoard };

  function startMove(e: PointerEvent<HTMLButtonElement>, id: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    setActive(id);
    followPointer(
      e,
      (x, y) => {
        const { onBoard: now } = live.current;
        const boxes = now.map(
          (b) =>
            cells.current.get(b)?.getBoundingClientRect() ?? {
              left: Infinity,
              top: Infinity,
              right: Infinity,
              bottom: Infinity,
            },
        );
        const to = dropIndex({ x, y }, boxes);
        if (to !== -1 && to !== now.indexOf(id)) live.current.moveTo(id, to);
        // Near the window's top or bottom edge, scroll so the far end of a long board can be reached.
        if (y < 64) window.scrollBy(0, -24);
        else if (y > window.innerHeight - 64) window.scrollBy(0, 24);
      },
      () => setActive(null),
    );
  }

  function startResize(e: PointerEvent<HTMLButtonElement>, id: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    setActive(id);
    followPointer(
      e,
      (x) => {
        const cell = cells.current.get(id)?.getBoundingClientRect();
        const grid = board.current;
        if (!cell || !grid) return;
        const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
        const colWidth = (grid.getBoundingClientRect().width + gap) / BOARD_COLS;
        live.current.resize(id, colsAt(x + gap / 2, cell.left, colWidth));
      },
      () => setActive(null),
    );
  }

  function onMoveKey(e: KeyboardEvent, id: string) {
    const at = onBoard.indexOf(id);
    const to = {
      ArrowUp: at - 1,
      ArrowLeft: at - 1,
      ArrowDown: at + 1,
      ArrowRight: at + 1,
      Home: 0,
      End: onBoard.length - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    moveTo(id, to);
  }
  function onResizeKey(e: KeyboardEvent, id: string) {
    const c = layout.cols[id] ?? BOARD_COLS;
    const to = { ArrowLeft: c - 1, ArrowDown: c - 1, ArrowRight: c + 1, ArrowUp: c + 1, Home: 1, End: BOARD_COLS }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    resize(id, to);
  }

  const warning = saveFailed ? (
    <Alert kind="warning" title="This layout isn’t saved" className="mb-6">
      This browser wouldn’t store it, so the page goes back to the default when you reload.
    </Alert>
  ) : null;

  let grid: ReactNode;
  if (onBoard.length === 0) {
    grid = editing ? (
      <p className="m-0 rounded-card border border-dashed border-border px-5 py-10 text-center text-meta text-text-3">
        No widgets on your home. Add some from the list below.
      </p>
    ) : (
      <EmptyState
        icon={<LayoutGrid />}
        title="Your home has no widgets"
        description="Add widgets back to see your jobs and calls here."
        action={
          <Button type="button" variant="secondary" onClick={onEdit}>
            Add widgets
          </Button>
        }
        className="rounded-card border border-border"
      />
    );
  } else {
    grid = (
      <div
        ref={board}
        className={cn('grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4', editing ? 'gap-4' : 'gap-x-6')}
      >
        {onBoard.map((id, i) => {
          const w = byId.get(id);
          if (!w) return null;
          const cols = layout.cols[id] ?? w.cols;
          const settings = layout.settings[id] ?? {};
          const content = w.render(settings);
          if (!editing) {
            return (
              <div key={id} data-section={id} className={cn('min-w-0 empty:hidden', SPAN[cols])}>
                {content}
              </div>
            );
          }
          const open = settingsOpen === id;
          return (
            <div
              key={id}
              data-section={id}
              ref={(el) => {
                if (el) cells.current.set(id, el);
                else cells.current.delete(id);
              }}
              className={cn(
                'relative flex min-w-0 flex-col rounded-card border border-dashed border-input bg-canvas',
                SPAN[cols],
                active === id && 'z-10 border-solid border-accent shadow-md',
              )}
            >
              <div className="flex items-center gap-1 border-b border-border px-1.5 py-1">
                <button
                  type="button"
                  aria-label={`Move ${w.title}, place ${i + 1} of ${onBoard.length}`}
                  className="inline-flex min-h-11 min-w-0 flex-1 cursor-grab touch-none items-center gap-2 rounded-input px-2 text-left text-label font-medium text-text hover:bg-subtle active:cursor-grabbing"
                  onKeyDown={(e) => onMoveKey(e, id)}
                  onPointerDown={(e) => startMove(e, id)}
                >
                  <GripVertical aria-hidden strokeWidth={1.5} className="size-4 shrink-0 text-text-3" />
                  <span className="truncate">{w.title}</span>
                </button>
                <span aria-hidden className="shrink-0 px-1 text-meta tabular-nums text-text-3 max-lg:hidden">
                  {cols}/{BOARD_COLS}
                </span>
                {w.options?.length ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Settings for ${w.title}`}
                    aria-expanded={open}
                    onClick={() => setSettingsOpen(open ? null : id)}
                  >
                    <Settings2 aria-hidden strokeWidth={1.5} />
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${w.title}`}
                  onClick={() => change(setHidden(layout, id, true), `${w.title} removed`)}
                >
                  <X aria-hidden strokeWidth={1.5} />
                </Button>
              </div>
              {open ? (
                <div
                  role="group"
                  aria-label={`${w.title} settings`}
                  className="grid gap-3 border-b border-border bg-subtle p-4 sm:grid-cols-2"
                >
                  {w.options?.map((o) => (
                    <Field key={o.key} label={o.label}>
                      <Select
                        value={settings[o.key] ?? o.default}
                        onChange={(e) =>
                          change(setSetting(layout, w, o.key, e.target.value), `${w.title}: ${o.label} changed`)
                        }
                      >
                        {o.choices.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  ))}
                </div>
              ) : null}
              {/* The real widget, live but not clickable while it's being arranged. */}
              <div inert data-widget-body className="min-w-0 flex-1 p-3 [&_*]:!mb-0">
                {content ?? <p className="m-0 px-1 py-3 text-meta text-text-3">{w.note}</p>}
              </div>
              <button
                type="button"
                aria-label={`Resize ${w.title}, ${cols} of ${BOARD_COLS} columns wide`}
                className="absolute -right-2 top-1/2 inline-flex h-12 w-4 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center rounded-pill border border-border bg-canvas text-text-3 shadow-xs hover:text-text max-lg:hidden"
                onKeyDown={(e) => onResizeKey(e, id)}
                onPointerDown={(e) => startResize(e, id)}
              >
                <span aria-hidden className="h-5 w-px bg-current" />
              </button>
            </div>
          );
        })}
      </div>
    );
  }

  if (!editing) {
    return (
      <>
        {warning}
        {grid}
      </>
    );
  }

  return (
    <section aria-labelledby="customise-home" className="mb-8">
      {warning}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2
            id="customise-home"
            ref={heading}
            tabIndex={-1}
            className="m-0 scroll-mt-24 text-section text-text outline-none"
          >
            Customise your home
          </h2>
          <p className="mb-0 mt-1 max-w-[65ch] text-meta text-text-3">
            Drag a widget by its title to move it and by its right edge to resize it. The settings button changes
            what a widget shows. Handles work with the arrow keys too. Saved in this browser.
          </p>
        </div>
        <div className="flex shrink-0 gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => change(normalizeLayout(null, widgets), 'Default layout restored')}
          >
            Reset to default
          </Button>
          <Button type="button" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>

      {grid}

      <AddWidgets
        removed={removed}
        byId={byId}
        onAdd={(id, title) => change(addWidget(layout, id), `${title} added at the end`)}
      />
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </section>
  );
}
