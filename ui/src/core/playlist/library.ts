/** Pure helpers for categories, search and favorites. */
import type { Channel } from './types.ts';

export const ALL = 'Tümü';

/** Case and Turkish-letter insensitive form: "İSTANBUL" matches "istanbul". */
export function fold(text: string): string {
  // Plain ASCII needs no locale rules: "I" ends as "i" either way. Most names are.
  if (!/[^\x00-\x7f]/.test(text)) return text.toLowerCase();
  return text
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

export function categories(channels: Channel[]): string[] {
  const set = new Set<string>();
  for (const c of channels) set.add(c.group);
  return [ALL, ...set];
}

export function inCategory(channels: Channel[], category: string): Channel[] {
  return category === ALL ? channels : channels.filter((c) => c.group === category);
}

/** Folded names, prepared in small steps ahead of the first query or all at once by it. */
export function createIndex<T extends { name: string }>(items: T[]) {
  const names: string[] = [];
  const upTo = (end: number) => {
    for (let i = names.length; i < end; i++) names.push(fold(items[i].name));
  };
  return {
    /** Prepares some more; true when all are done. */
    warm(step: number): boolean {
      upTo(Math.min(items.length, names.length + step));
      return names.length === items.length;
    },
    all(): string[] {
      upTo(items.length);
      return names;
    },
  };
}

export function createSearch(channels: Channel[]) {
  const index = createIndex(channels);
  const find = (query: string): Channel[] => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const names = index.all();
    return channels.filter((_, i) => words.every((w) => names[i].includes(w)));
  };
  return Object.assign(find, { warm: index.warm });
}

export function toggle(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** Neighbouring channel for up/down zapping, wrapping at both ends. */
export function step(list: Channel[], id: string, delta: number): Channel | undefined {
  if (!list.length) return undefined;
  const i = list.findIndex((c) => c.id === id);
  if (i === -1) return list[0];
  return list[(((i + delta) % list.length) + list.length) % list.length];
}

export const MAX_RECENTS = 20;

export function pushRecent<T extends { id: string }>(list: T[], entry: T): T[] {
  return [entry, ...list.filter((r) => r.id !== entry.id)].slice(0, MAX_RECENTS);
}

/** Category order: favorite categories, then the user's order, then list order. */
export function orderGroups(groups: string[], order: string[], favorites: string[]): string[] {
  const at = new Map(order.map((g, i) => [g, i]));
  const rank = (g: string, i: number) => at.get(g) ?? order.length + i;
  const fav = new Set(favorites);
  return groups
    .map((g, i) => [g, rank(g, i)] as const)
    .sort((a, b) => Number(fav.has(b[0])) - Number(fav.has(a[0])) || a[1] - b[1])
    .map(([g]) => g);
}

export function move<T>(list: T[], index: number, delta: number): T[] {
  const to = index + delta;
  if (index < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}
