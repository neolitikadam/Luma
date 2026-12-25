import type { IconName } from './Icon.tsx';

/** Order matters: "Spor haber" is sport, "Film müzikleri" is film. Unknown names share one plain icon. */
const RULES: [RegExp, IconName][] = [
  [/favori/, 'heart'],
  [/\bson\b|izlenen|recent/, 'history'],
  [/spor|sport|futbol|bein/, 'sports'],
  [/sinema|film|movie|cinema/, 'film'],
  [/haber|news/, 'news'],
  [/belgesel|documentar|discovery|nat ?geo/, 'documentary'],
  [/muzik|music/, 'music'],
  [/cocuk|kids|cartoon|cizgi/, 'kids'],
  [/dizi|series/, 'series'],
  [/yabanci|international|world|almanya|fransa|ingiltere|arap|^(de|fr|uk|us|nl|it|es|ar|ru|al|az|be|at|ch)\b/, 'globe'],
];

export function categoryIcon(name: string): IconName {
  const text = name.toLocaleLowerCase('tr').replace(/[çğıöşü]/g, (c) => 'cgiosu'['çğıöşü'.indexOf(c)]);
  return RULES.find(([pattern]) => pattern.test(text))?.[1] ?? 'list';
}
