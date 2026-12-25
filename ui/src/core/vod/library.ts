/** Stores the library in pieces: a light index plus address chunks read on demand. */
import { dbDelete, dbGet, dbSet } from '../storage/db.ts';
import type { VodBuild } from './builder.ts';
import type { TitleDetail, VodIndex } from './types.ts';

const indexKey = (profile: string) => `vod:${profile}`;
const chunkKey = (profile: string, gen: number, n: number) => `vod:${profile}:${gen}:${n}`;

export const loadIndex = (profile: string) => dbGet<VodIndex>(indexKey(profile));

export async function loadDetail(profile: string, gen: number, chunk: number, id: string): Promise<TitleDetail | null> {
  const stored = await dbGet<Record<string, TitleDetail>>(chunkKey(profile, gen, chunk));
  return stored?.[id] ?? null;
}

/** The new index is written last, so a failure leaves the previous library usable. */
export async function saveLibrary(profile: string, build: VodBuild, now = Date.now()): Promise<VodIndex | null> {
  const previous = await loadIndex(profile);
  const gen = (previous?.gen ?? 0) + 1;
  const known = new Map(previous?.titles.map((t) => [t.id, t.added]));
  const titles = build.titles.map((t) => ({ ...t, added: previous ? (known.get(t.id) ?? now) : 0 }));
  for (let n = 0; n < build.chunks.length; n++) {
    if (!(await dbSet(chunkKey(profile, gen, n), build.chunks[n]))) return null;
    await new Promise((r) => setTimeout(r, 0));
  }
  const index: VodIndex = { gen, chunks: build.chunks.length, fetchedAt: now, titles };
  if (!(await dbSet(indexKey(profile), index))) return null;
  if (previous) for (let n = 0; n < previous.chunks; n++) await dbDelete(chunkKey(profile, previous.gen, n));
  return index;
}

export async function deleteLibrary(profile: string): Promise<void> {
  const index = await loadIndex(profile);
  if (!index) return;
  await dbDelete(indexKey(profile));
  for (let n = 0; n < index.chunks; n++) await dbDelete(chunkKey(profile, index.gen, n));
}
