/** Luma's own line icons on a 24 grid. Filled shapes only for transport controls. */
const line = (d: string) => <path d={d} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />;
const solid = (d: string) => <path d={d} fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />;
const ten = <text x="12" y="15.9" textAnchor="middle" fontSize="8.4" fontWeight="600" fill="currentColor">10</text>;

const ICONS = {
  play: solid('M8 5.2 19 12 8 18.8Z'),
  pause: solid('M7 5.5h3v13H7ZM14 5.5h3v13h-3Z'),
  stop: solid('M7 7h10v10H7Z'),
  back10: <>{line('M12 4.2a8.3 8.3 0 1 1-8 6.2M12 4.2 9.2 1.8M12 4.2 9.4 6.9')}{ten}</>,
  forward10: <>{line('M12 4.2a8.3 8.3 0 1 0 8 6.2M12 4.2l2.8-2.4M12 4.2l2.6 2.7')}{ten}</>,
  previous: <>{solid('M19 5.5 9.5 12 19 18.5Z')}{line('M6 6v12')}</>,
  next: <>{solid('M5 5.5 14.5 12 5 18.5Z')}{line('M18 6v12')}</>,
  channelUp: line('M5.5 14.5 12 8l6.5 6.5'),
  channelDown: line('M5.5 9.5 12 16l6.5-6.5'),
  subtitles: line('M4.5 5h15A1.5 1.5 0 0 1 21 6.500v11a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 17.500v-11A1.500 1.500 0 0 1 4.500 5ZM6.500 12h4M13.500 12h4M6.500 15.500h7M16.500 15.500h1'),
  audio: line('M4 9.500h3.500L12 5.500v13l-4.500-4H4ZM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11'),
  aspect: line('M3 6h18v12H3ZM6.500 12v-2.500H9M17.500 12v2.500H15'),
  activity: line('M3 12h4l2.5-6.500 5 13L17 12h4'),
  info: line('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18ZM12 11v5.500M12 7.800v.100'),
  heart: line('M12 19.500S4 14.800 4 9.200A4.200 4.200 0 0 1 12 7a4.200 4.200 0 0 1 8 2.200c0 5.600-8 10.300-8 10.300Z'),
  heartOn: solid('M12 19.500S4 14.800 4 9.200A4.200 4.200 0 0 1 12 7a4.200 4.200 0 0 1 8 2.200c0 5.600-8 10.300-8 10.300Z'),
  plus: line('M12 5v14M5 12h14'),
  eye: line('M3 12s3.2-6 9-6 9 6 9 6-3.2 6-9 6-9-6-9-6ZM12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6Z'),
  eyeOff: line('M3 12s3.2-6 9-6 9 6 9 6-3.2 6-9 6-9-6-9-6ZM12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6ZM4 20 20 4'),
  globe: line('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18ZM3 12h18M12 3c2.6 2.4 3.9 5.4 3.9 9S14.6 18.600 12 21c-2.6-2.4-3.9-5.4-3.9-9S9.400 5.400 12 3Z'),
  news: line('M4 5h13v14H5.500A1.500 1.500 0 0 1 4 17.500ZM17 9h3v8.500a1.500 1.500 0 0 1-3 0M7 9h7M7 12.500h7M7 16h4'),
  documentary: line('M12 3 21 8l-9 5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5'),
  music: line('M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0ZM19 16a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0Z'),
  kids: line('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18ZM8.500 14c1 1.400 2.100 2 3.500 2s2.500-.600 3.500-2M9 9.500v.100M15 9.500v.100'),
  check: line('M5 12.500 10 17.500 19 7'),
  search: line('M10.500 4a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13ZM15.500 15.500 20 20'),
  settings: line('M4 7h9M17 7h3M4 17h3M11 17h9M15 4.800a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400ZM9 14.800a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400Z'),
  back: line('M14.500 5 7.500 12l7 7'),
  filter: line('M4 6.500h16M7 12h10M10 17.500h4'),
  sort: line('M8 5v14M4.500 15.500 8 19l3.500-3.500M16 19V5M12.500 8.500 16 5l3.500 3.500'),
  restart: line('M5 12a7 7 0 1 0 2.200-5.100M5 3.500V8h4.500'),
  guide: line('M4 5h16v14H4ZM4 9.500h16M9 9.500V19'),
  home: line('M4 11 12 4.500l8 6.500M6 9.500V19.500h12V9.500M10 19.500v-5h4v5'),
  tv: line('M4 6h16v11.500H4ZM8.500 20.500h7'),
  sports: line('M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18ZM12 8.200l3.600 2.600-1.400 4.200H9.800l-1.400-4.200ZM12 8.200V3.200M15.600 10.800l4.700-1.600M14.200 15l2.900 3.800M9.800 15l-2.900 3.800M8.400 10.800 3.700 9.200'),
  film: line('M4 5h16v14H4ZM8 5v14M16 5v14M4 9.500h4M4 14.500h4M16 9.500h4M16 14.500h4'),
  series: line('M4 8.500h13v11H4ZM7 5.500h13v11'),
  bookmark: line('M7 4.500h10v15.500l-5-3.800-5 3.800Z'),
  bell: line('M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15ZM10 20.500h4'),
  history: line('M12 4a8 8 0 1 1-7.700 5.800M4 4.500V10h5.500M12 8v4.500l3 2'),
  grid: line('M5 5h5.500v5.500H5ZM13.500 5H19v5.500h-5.500ZM5 13.500h5.500V19H5ZM13.500 13.500H19V19h-5.500Z'),
  connection: line('M4 9.500a12 12 0 0 1 16 0M7 13a7.500 7.500 0 0 1 10 0M10 16.500a3 3 0 0 1 4 0M12 19.500v.100'),
  storage: line('M5 6.500C5 5 8 4 12 4s7 1 7 2.500S16 9 12 9 5 8 5 6.500ZM5 6.500v11C5 19 8 20 12 20s7-1 7-2.500v-11M5 12c0 1.500 3 2.500 7 2.500s7-1 7-2.500'),
  list: line('M9 6.500h11M9 12h11M9 17.500h11M4.500 6.500v.100M4.500 12v.100M4.500 17.500v.100'),
  pip: line('M4.5 5h15A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11A1.5 1.5 0 0 1 4.5 5ZM12.5 12h5.5v4h-5.5Z'),
  fullscreen: line('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'),
  fullscreenExit: line('M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5'),
  muted: line('M4 9.5h3.5L12 5.5v13l-4.5-4H4ZM16 9.5l5 5M21 9.5l-5 5'),
  exit: line('M10 4H5v16h5M15 8l4 4-4 4M19 12H9'),
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 30 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}
