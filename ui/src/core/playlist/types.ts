export interface Channel {
  /** Stable across playlist refreshes even if the stream address changes. */
  id: string;
  name: string;
  url: string;
  logo: string;
  group: string;
  tvgId: string;
  tvgName: string;
}

export interface Playlist {
  channels: Channel[];
  /** XMLTV address announced by the provider, if any. */
  epgUrl: string;
  skippedVod: number;
  fetchedAt: number;
}
