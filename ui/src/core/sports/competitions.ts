/** Order is priority: this is also the order in which they are fetched. Add a league with one line. */
import type { Competition } from './types.ts';

export const COMPETITIONS: Competition[] = [
  { code: 'TR1', name: 'Süper Lig', sportsDb: 4339 },
  { code: 'TRC', name: 'Türkiye Kupası', sportsDb: 4960 },
  { code: 'UCL', name: 'Şampiyonlar Ligi', sportsDb: 4480 },
  { code: 'UEL', name: 'Avrupa Ligi', sportsDb: 4481 },
  { code: 'UECL', name: 'Konferans Ligi', sportsDb: 5071 },
  { code: 'EPL', name: 'Premier League', sportsDb: 4328 },
  { code: 'LALIGA', name: 'La Liga', sportsDb: 4335 },
  { code: 'SERIEA', name: 'Serie A', sportsDb: 4332 },
  { code: 'BUND', name: 'Bundesliga', sportsDb: 4331 },
  { code: 'LIG1', name: 'Ligue 1', sportsDb: 4334 },
  { code: 'WC', name: 'Dünya Kupası', sportsDb: 4429 },
  { code: 'EURO', name: 'Avrupa Şampiyonası', sportsDb: 4502 },
];

export const competitionName = (code: string) => COMPETITIONS.find((c) => c.code === code)?.name ?? '';
