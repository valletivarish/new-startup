/**
 * The home dashboard's layout, per person and per workspace: which product is picked and, for each
 * product, the order of its widgets, which are removed from the board, each one's width in board
 * columns and its own settings. Stored in the browser (localStorage). Anything stored is
 * untrusted: a broken, old or hand-edited value always comes back as a valid layout, and widgets
 * added after it was saved appear at the end.
 */

import { DEFAULT_PRODUCT, PRODUCTS, type ProductId } from './products';

// ponytail: per browser, not per account; move to the API if people ask for it on every device.

/** The board is 4 columns wide on a laptop (2 on a tablet, 1 on a phone). */
export const BOARD_COLS = 4;
export type Cols = 1 | 2 | 3 | 4;

/** One setting of a widget: a short list of choices, stored as the choice's value. */
export interface WidgetOption {
  key: string;
  label: string;
  choices: readonly { value: string; label: string }[];
  default: string;
}
export interface WidgetSpec {
  id: string;
  cols: Cols;
  options?: readonly WidgetOption[];
  /** Off until the person adds it with Customise, so the first view stays short. */
  offByDefault?: boolean;
}
export interface Layout {
  order: string[];
  hidden: string[];
  cols: Record<string, Cols>;
  settings: Record<string, Record<string, string>>;
}
export interface DashboardPrefs {
  product: ProductId;
  /** As saved: normalizeLayout makes each one valid for its product's widgets. */
  layouts: Partial<Record<ProductId, unknown>>;
}

const VERSION = 2; // 2: a shorter default board
export const storageKey = (orgId: string, userId: string) => `hrvoice.dashboard.v${VERSION}:${orgId}:${userId}`;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
/** A key the object itself has: never one inherited from Object.prototype ("__proto__", "constructor"). */
const own = (o: Record<string, unknown>, k: string) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

export const clampCols = (n: number): Cols =>
  Math.max(1, Math.min(BOARD_COLS, Math.round(Number.isFinite(n) ? n : BOARD_COLS))) as Cols;

/** A valid layout for these widgets, whatever was saved. */
export function normalizeLayout(raw: unknown, widgets: readonly WidgetSpec[]): Layout {
  const r = obj(raw);
  const ids = widgets.map((w) => w.id);
  const known = new Set(ids);
  const order = [...new Set(strings(r.order))].filter((id) => known.has(id));
  for (const id of ids) if (!order.includes(id)) order.push(id);
  const hidden =
    r.hidden === undefined
      ? widgets.filter((w) => w.offByDefault).map((w) => w.id)
      : [...new Set(strings(r.hidden))].filter((id) => known.has(id));

  const savedCols = obj(r.cols);
  const oldSizes = obj(r.sizes); // the second version saved widths as half or full
  const savedSettings = obj(r.settings);
  const cols: Record<string, Cols> = {};
  const settings: Record<string, Record<string, string>> = {};
  for (const w of widgets) {
    const c = own(savedCols, w.id);
    const old = own(oldSizes, w.id);
    cols[w.id] =
      typeof c === 'number' && Number.isInteger(c) && c >= 1 && c <= BOARD_COLS
        ? (c as Cols)
        : old === 'half'
          ? 2
          : old === 'full'
            ? 4
            : w.cols;
    const mine = obj(own(savedSettings, w.id));
    const s: Record<string, string> = {};
    for (const o of w.options ?? []) {
      const v = own(mine, o.key);
      s[o.key] = o.choices.some((ch) => ch.value === v) ? (v as string) : o.default;
    }
    settings[w.id] = s;
  }
  return { order, hidden, cols, settings };
}

export function parsePrefs(text: string | null): DashboardPrefs {
  let raw: unknown = null;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  const r = obj(raw);
  const product = PRODUCTS.find((p) => p.id === r.product)?.id ?? DEFAULT_PRODUCT;
  const saved = obj(r.layouts);
  const layouts: DashboardPrefs['layouts'] = {};
  for (const p of PRODUCTS) {
    const l = own(saved, p.id);
    if (l && typeof l === 'object') layouts[p.id] = l;
  }
  return { product, layouts };
}

/** Moves a widget to `to` (clamped); unknown widgets leave the layout as it was. */
export function moveSection(layout: Layout, id: string, to: number): Layout {
  const from = layout.order.indexOf(id);
  if (from === -1) return layout;
  const target = Math.max(0, Math.min(layout.order.length - 1, Math.trunc(Number.isFinite(to) ? to : from)));
  if (target === from) return layout;
  const order = layout.order.filter((x) => x !== id);
  order.splice(target, 0, id);
  return { ...layout, order };
}

export function setHidden(layout: Layout, id: string, hide: boolean): Layout {
  if (!layout.order.includes(id)) return layout;
  const hidden = layout.hidden.filter((x) => x !== id);
  return { ...layout, hidden: hide ? [...hidden, id] : hidden };
}

/** Puts a removed widget back, at the end of the board where it can be seen. */
export function addWidget(layout: Layout, id: string): Layout {
  if (!layout.hidden.includes(id)) return layout;
  const shown = setHidden(layout, id, false);
  return moveSection(shown, id, shown.order.length - 1);
}

export function setCols(layout: Layout, id: string, cols: number): Layout {
  if (!layout.order.includes(id) || !Number.isFinite(cols)) return layout;
  const c = clampCols(cols);
  if (layout.cols[id] === c) return layout;
  return { ...layout, cols: { ...layout.cols, [id]: c } };
}

/** Changes one setting; values a widget doesn't offer are refused. */
export function setSetting(layout: Layout, spec: WidgetSpec, key: string, value: string): Layout {
  const o = spec.options?.find((x) => x.key === key);
  if (!o || !o.choices.some((c) => c.value === value) || layout.settings[spec.id]?.[key] === value) return layout;
  return { ...layout, settings: { ...layout.settings, [spec.id]: { ...layout.settings[spec.id], [key]: value } } };
}

/** Columns a widget spans when its edge is dragged to `pointerX`, given its left edge and the column width. */
export function colsAt(pointerX: number, left: number, colWidth: number): Cols {
  return clampCols(colWidth > 0 ? (pointerX - left) / colWidth : BOARD_COLS);
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where a dragged widget lands on the board: the widget under the pointer, or else the one whose
 * edge is nearest (so a pointer far off the board still picks the first or last widget).
 */
export function dropIndex(pointer: { x: number; y: number }, tiles: readonly Box[]): number {
  let best = -1;
  let bestD = Infinity;
  tiles.forEach((t, i) => {
    const dx = Math.max(t.left - pointer.x, 0, pointer.x - t.right);
    const dy = Math.max(t.top - pointer.y, 0, pointer.y - t.bottom);
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Storage that never throws: private mode, a full disk or a blocked store just means "not saved". */
export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writeStored(key: string, prefs: DashboardPrefs): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}
