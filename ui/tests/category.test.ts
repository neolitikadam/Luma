import assert from 'node:assert/strict';
import { test } from 'node:test';
import { categoryIcon } from '../src/core/ui/categoryIcon.ts';

test('category names map to icons; unknown ones share the plain list icon', () => {
  const cases: [string, string][] = [
    ['SPOR HD', 'sports'], ['TR | Sinema', 'film'], ['Haber', 'news'], ['BELGESEL', 'documentary'], ['Müzik', 'music'],
    ['Çocuk', 'kids'], ['DE | Deutschland', 'globe'], ['Ulusal', 'list'],
  ];
  for (const [name, icon] of cases) assert.equal(categoryIcon(name), icon, name);
});
