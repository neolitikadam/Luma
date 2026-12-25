/** Mounted only while open: the polling below is the only measurement it causes. */
import { useEffect, useState } from 'react';
import { media } from '../native.ts';
import { statRows, type EngineStats, type Opening, type Stalls } from './stats.ts';

export function PerfPanel({ startupMs, reconnects, stalls, opening }: { startupMs: number | null; reconnects: number; stalls: Stalls; opening: Opening | null }) {
  const [stats, setStats] = useState<EngineStats>({});
  useEffect(() => {
    let open = true;
    let timer = 0;
    const read = () => {
      media.stats().then((s) => open && setStats(s), () => {}).finally(() => {
        if (open) timer = window.setTimeout(read, 1000);
      });
    };
    read();
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, []);
  return (
    <aside className="perf" data-glass="18" aria-label="Yayın performansı">
      <h3>Yayın performansı</h3>
      {statRows(stats, { startupMs, reconnects, stalls, opening }, Date.now()).map((group, i) => (
        <dl key={i}>
          {group.map((row) => (
            <div key={row.label} data-row={row.label}>
              <dt>{row.label}</dt>
              {row.value === null
                ? <dd className="none">Ölçülemiyor</dd>
                : <dd>{row.value}{row.note && <small>{row.note}</small>}</dd>}
            </div>
          ))}
        </dl>
      ))}
    </aside>
  );
}
