/**
 * Apple's public iTunes Search API: no account or key needed, returns 30-second previews.
 * Used for "Quick play" and to find previews for Spotify songs when Spotify can't play them.
 * Songs are fetched by artist id ("lookup") where possible: it is faster than the search and
 * keeps working on networks where Apple refuses searches.
 * The API allows roughly 20 requests per minute, so requests are spaced out.
 */
import type { Track } from '../types';
import { ARTIST_IDS } from '../data/artists';
import { cleanTitle, isArtistMatch, normalize, similarity, titleKey } from './match';

interface ItunesResult {
  wrapperType?: string;
  kind?: string;
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  previewUrl?: string;
  trackViewUrl?: string;
}

interface ItunesResponse {
  resultCount: number;
  results: ItunesResult[];
}

export function defaultCountry(): string {
  const region = (navigator.language || 'en-US').split('-')[1];
  return region && /^[A-Za-z]{2}$/.test(region) ? region.toUpperCase() : 'US';
}

/** Apple refuses normal requests from a page opened as a file, but still answers JSONP. */
let transport: 'fetch' | 'jsonp' = globalThis.location?.protocol === 'file:' ? 'jsonp' : 'fetch';
let jsonpCounter = 0;
/** After Apple refuses a search twice in a row, don't try again before this time. */
let searchPausedUntil = 0;

function jsonp<T>(url: string, timeoutMs = 12000): Promise<T> {
  return new Promise((resolve, reject) => {
    // Letters and digits only: the charts refuse names with an underscore.
    const name = `tuneGuess${Date.now()}x${jsonpCounter++}`;
    const script = document.createElement('script');
    const w = window as unknown as Record<string, unknown>;
    const cleanup = () => {
      delete w[name];
      script.remove();
      clearTimeout(timer);
    };
    w[name] = (data: T) => {
      cleanup();
      resolve(data);
    };
    script.onerror = () => {
      cleanup();
      reject(new Error('Could not reach the iTunes music catalog.'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('The iTunes music catalog did not answer in time.'));
    }, timeoutMs);
    script.src = `${url}${url.includes('?') ? '&' : '?'}callback=${name}`;
    document.head.append(script);
  });
}

// Simple request spacing to stay under the rate limit.
let last: Promise<unknown> = Promise.resolve();
const SPACING_MS = 150;

function request(path: 'search' | 'lookup', params: Record<string, string>): Promise<ItunesResponse> {
  const url = `https://itunes.apple.com/${path}?${new URLSearchParams(params)}`;
  const run = async (): Promise<ItunesResponse> => {
    if (path === 'search' && Date.now() < searchPausedUntil) throw new Error('Song search is not available right now.');
    if (transport === 'fetch') {
      try {
        const res = await fetch(url);
        if (res.ok) return (await res.json()) as ItunesResponse;
        if (res.status === 403 || res.status === 429) {
          await new Promise((r) => setTimeout(r, 3000));
          const retry = await fetch(url);
          if (retry.ok) return (await retry.json()) as ItunesResponse;
          if (path === 'search') searchPausedUntil = Date.now() + 60_000;
        }
        throw new Error(`iTunes catalog error (${res.status})`);
      } catch (err) {
        // A TypeError means the browser blocked the request (CORS); fall back to JSONP for good.
        if (!(err instanceof TypeError)) throw err;
        transport = 'jsonp';
      }
    }
    return jsonp<ItunesResponse>(url);
  };
  // Lookups are quick and rarely limited, so they may run side by side.
  if (path === 'lookup') return run();
  const p = last.then(run, run);
  last = p.catch(() => {}).then(() => new Promise((r) => setTimeout(r, SPACING_MS)));
  return p;
}

function toTrack(r: ItunesResult): Track | null {
  if (!r.trackId || !r.trackName || !r.artistName || !r.previewUrl) return null;
  if (r.kind && r.kind !== 'song') return null;
  return {
    id: String(r.trackId),
    title: r.trackName,
    artist: r.artistName,
    album: r.collectionName,
    artwork: r.artworkUrl100?.replace(/\/\d+x\d+bb\./, '/400x400bb.'),
    year: r.releaseDate ? Number(r.releaseDate.slice(0, 4)) || undefined : undefined,
    durationMs: r.trackTimeMillis,
    previewUrl: r.previewUrl,
    appleId: String(r.trackId),
    link: r.trackViewUrl,
  };
}

const idByName = new Map(Object.entries(ARTIST_IDS).map(([name, id]) => [normalize(name), id]));

export function knownArtistId(name: string): number | undefined {
  return idByName.get(normalize(name));
}

const VERSION = /\b(live|remix|karaoke|instrumental|acoustic|sped up|slowed|demo|commentary|a cappella)\b/i;

/** Popular songs by several artists in one request. */
export async function songsByArtistIds(ids: readonly number[], perArtist = 15, country = defaultCountry()): Promise<Track[]> {
  if (!ids.length) return [];
  // Ask for a few more than needed: live versions and remixes are dropped.
  const limit = Math.min(200, perArtist + 5);
  const res = await request('lookup', { id: ids.join(','), entity: 'song', limit: String(limit), country });
  // The answer lists each artist followed by that artist's songs.
  const out: Track[] = [];
  let seen = new Set<string>();
  for (const r of res.results) {
    if (r.wrapperType === 'artist') {
      seen = new Set();
      continue;
    }
    const t = toTrack(r);
    if (!t || VERSION.test(t.title) || seen.size >= perArtist || seen.has(titleKey(t.title))) continue;
    seen.add(titleKey(t.title));
    out.push(t);
  }
  return out;
}

/** Exact songs by their Apple track ids, in the order given. */
export async function songsByIds(ids: readonly number[], country = 'US'): Promise<Track[]> {
  const res = await request('lookup', { id: ids.join(','), country });
  const byId = new Map(res.results.map(toTrack).map((t) => [t?.id, t]));
  return ids.map((id) => byId.get(String(id))).filter((t): t is Track => !!t);
}

interface ChartEntry {
  'im:name': { label: string };
  'im:artist': { label: string };
  'im:image'?: { label: string }[];
  'im:releaseDate'?: { label: string };
  'im:collection'?: { 'im:name'?: { label: string } };
  id: { label: string; attributes: { 'im:id': string } };
  link: { attributes: { rel?: string; href: string } }[] | { attributes: { rel?: string; href: string } };
}

/** The 100 best-selling songs in a country right now. */
export async function chartSongs(country: string): Promise<Track[]> {
  const url = `https://itunes.apple.com/${country.toLowerCase()}/rss/topsongs/limit=100/json`;
  // Apple's cache sometimes leaves out the header that lets browsers read the answer: then use JSONP.
  const res = transport === 'fetch' ? await fetch(url).catch(() => null) : null;
  if (res && !res.ok) throw new Error(`Charts not available (${res.status})`);
  const chart: { feed?: { entry?: ChartEntry[] } } = res ? await res.json() : await jsonp(url);
  const entries = chart.feed?.entry ?? [];
  const out: Track[] = [];
  for (const e of entries) {
    const previewUrl = [e.link].flat().find((l) => l.attributes.rel === 'enclosure')?.attributes.href;
    if (!previewUrl) continue;
    const id = e.id.attributes['im:id'];
    out.push({
      id,
      title: e['im:name'].label,
      artist: e['im:artist'].label,
      album: e['im:collection']?.['im:name']?.label,
      artwork: e['im:image']?.at(-1)?.label.replace(/\/\d+x\d+bb\./, '/400x400bb.'),
      year: Number(e['im:releaseDate']?.label.slice(0, 4)) || undefined,
      previewUrl,
      appleId: id,
      link: e.id.label,
    });
  }
  return out;
}

/** Popular songs by one artist. */
export async function songsByArtist(artist: string, country = defaultCountry(), limit = 15): Promise<Track[]> {
  const known = knownArtistId(artist);
  if (known) return songsByArtistIds([known], limit, country);
  const res = await request('search', {
    term: artist,
    entity: 'song',
    attribute: 'artistTerm',
    limit: '50',
    country,
  });
  const wanted = normalize(artist);
  const tracks = res.results
    .map(toTrack)
    .filter((t): t is Track => !!t)
    .filter((t) => {
      const a = normalize(t.artist);
      return a === wanted || a.startsWith(wanted) || isArtistMatch(artist, t.artist);
    });
  const seen = new Set<string>();
  return tracks
    .filter((t) => {
      const k = titleKey(t.title);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, limit);
}

/** Songs for any search term (genre, mood, movie, ...). */
export async function searchSongs(term: string, country = defaultCountry(), limit = 50): Promise<Track[]> {
  const res = await request('search', { term, entity: 'song', limit: String(limit), country });
  return res.results.map(toTrack).filter((t): t is Track => !!t);
}

const catalogs = new Map<number, Promise<Track[]>>();

/** Finds a 30-second preview for a song that came from another service (e.g. Spotify). */
export async function findPreview(track: Track, country = defaultCountry()): Promise<Track | null> {
  if (track.previewUrl) return track;

  // Apple Music catalog ids are the same as iTunes ids: look them up directly.
  if (track.appleId && /^\d+$/.test(track.appleId)) {
    const res = await request('lookup', { id: track.appleId, country });
    const hit = res.results.map(toTrack).find(Boolean);
    if (hit) return { ...track, previewUrl: hit.previewUrl, artwork: track.artwork ?? hit.artwork };
  }

  const firstArtist = track.artist.split(/,|&| feat/i)[0].trim();
  // For artists we know, one request covers all their popular songs. Search is the slower plan B.
  const id = knownArtistId(firstArtist);
  if (id) {
    let songs = catalogs.get(id);
    if (!songs) {
      songs = songsByArtistIds([id], 100, country);
      songs.catch(() => catalogs.delete(id));
      catalogs.set(id, songs);
    }
    const hit = bestMatch(track, firstArtist, await songs.catch(() => []));
    if (hit) return hit;
  }
  const res = await request('search', {
    term: `${cleanTitle(track.title)} ${firstArtist}`,
    entity: 'song',
    limit: '10',
    country,
  });
  return bestMatch(track, firstArtist, res.results.map(toTrack));
}

function bestMatch(track: Track, firstArtist: string, candidates: (Track | null)[]): Track | null {
  const want = titleKey(track.title);
  let best: { t: Track; score: number } | null = null;
  for (const t of candidates) {
    if (!t) continue;
    const titleScore = similarity(titleKey(t.title), want);
    const artistOk = isArtistMatch(firstArtist, t.artist) || isArtistMatch(t.artist, track.artist);
    if (titleScore < 0.75 || !artistOk) continue;
    if (!best || titleScore > best.score) best = { t, score: titleScore };
  }
  if (!best) return null;
  return {
    ...track,
    previewUrl: best.t.previewUrl,
    artwork: track.artwork ?? best.t.artwork,
    year: track.year ?? best.t.year,
  };
}
