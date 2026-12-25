export type VodKind = 'movie' | 'series';

/** Light entry kept in memory for every film and series. */
export interface Title {
  /** Built from kind, name and year, so it survives list refreshes and address changes. */
  id: string;
  kind: VodKind;
  name: string;
  year: number;
  group: string;
  logo: string;
  /** Labels of all versions, space separated. */
  tags: string;
  /** When this title first appeared in a refresh; 0 if it was there from the start. */
  added: number;
  /** Storage chunk holding the addresses. */
  chunk: number;
}

export interface Version {
  url: string;
  /** Labels that tell versions apart, e.g. "4K HDR TR". */
  label: string;
}

export interface Episode {
  season: number;
  episode: number;
  title: string;
  logo: string;
  versions: Version[];
}

export interface TitleDetail {
  versions: Version[];
  episodes: Episode[];
}

export interface VodIndex {
  gen: number;
  chunks: number;
  fetchedAt: number;
  titles: Title[];
}
