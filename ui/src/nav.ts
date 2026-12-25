/** Arrow keys move focus to the nearest control in that direction. */
const SELECTOR = 'button:not(:disabled), input, select';

function move(dx: number, dy: number): boolean {
  const scope = document.querySelector('.sheet') ?? document.querySelector('#root');
  if (!scope) return false;
  const all = [...scope.querySelectorAll<HTMLElement>(SELECTOR)].filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed');
  const current = document.activeElement as HTMLElement | null;
  if (!current || !all.includes(current)) {
    const first = all.find((e) => !e.closest('.top'));
    (first ?? all[0])?.focus();
    return !!all.length;
  }
  const a = current.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let score = Infinity;
  for (const e of all) {
    if (e === current) continue;
    const b = e.getBoundingClientRect();
    const x = b.left + b.width / 2 - (a.left + a.width / 2);
    const y = b.top + b.height / 2 - (a.top + a.height / 2);
    const along = x * dx + y * dy;
    if (along <= 4) continue;
    const s = along + 2.5 * Math.abs(x * dy + y * dx);
    if (s < score) {
      score = s;
      best = e;
    }
  }
  if (!best) return false;
  best.focus({ preventScroll: true });
  best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}

export function arrowNavigation(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const t = event.target as HTMLElement;
  const typing = t.tagName === 'INPUT' || t.tagName === 'SELECT';
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!d || (typing && d[0]) || t.tagName === 'SELECT') return false;
  if (move(d[0], d[1])) {
    event.preventDefault();
    return true;
  }
  return false;
}
