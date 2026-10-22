/** A list of things that plug in by id: sorted by `order`, one entry per id. */
export interface Keyed {
  id: string;
  order?: number;
}

export function createRegistry<T extends Keyed>() {
  const items = new Map<string, T>();
  return {
    register(item: T): void {
      if (items.has(item.id)) throw new Error(`Registry: "${item.id}" is already registered.`);
      items.set(item.id, item);
    },
    get: (id: string): T | undefined => items.get(id),
    all(): T[] {
      return [...items.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    },
  };
}
