/** Rules for Blink mode: hear a split second, every miss unlocks a longer piece of the song. */
import type { Mark, RoundResult, Track } from '../types';
import { cleanTitle, isArtistMatch, isTitleMatch, normalize, splitArtists, titleKey } from './match.ts';

export type BlinkLevel = 'easy' | 'normal' | 'hard';

/** Clip length in seconds for each of the six tries. */
export const LADDERS: Record<BlinkLevel, readonly number[]> = {
  easy: [1, 2, 4, 7, 12, 18],
  normal: [0.5, 1, 2, 4, 8, 15],
  hard: [0.1, 0.4, 1, 2.5, 6, 15],
};

export const TRY_POINTS = [100, 80, 60, 45, 30, 15] as const;
/** Every hint takes away this share of the points. */
export const HINT_COST = 0.2;

export function blinkPoints(tryIndex: number, hints: number): number {
  return Math.max(1, Math.round((TRY_POINTS[tryIndex] ?? 0) * Math.max(0.2, 1 - HINT_COST * hints)));
}

export interface Guess {
  title: string;
  /** Set when the player picked a song from the list, missing for free text. */
  artist?: string;
}

function artistsOverlap(a: string, b: string): boolean {
  if (normalize(a) === normalize(b)) return true;
  const other = new Set(splitArtists(b));
  return splitArtists(a).some((x) => other.has(x));
}

export function judgeGuess(guess: Guess, answer: Pick<Track, 'title' | 'artist'>): Exclude<Mark, 'skip'> {
  if (guess.artist !== undefined) {
    if (!artistsOverlap(guess.artist, answer.artist)) return 'wrong';
    return titleKey(guess.title) === titleKey(answer.title) ? 'right' : 'artist';
  }
  if (isTitleMatch(guess.title, answer.title)) return 'right';
  // "queen bohemian rhapsody": title and artist typed together.
  const text = ` ${normalize(guess.title)} `;
  const hasArtist = splitArtists(answer.artist).some((a) => text.includes(` ${a} `));
  if (hasArtist && text.includes(` ${titleKey(answer.title)} `)) return 'right';
  return hasArtist || isArtistMatch(guess.title, answer.artist) ? 'artist' : 'wrong';
}

export interface Suggestion {
  key: string;
  title: string;
  artist: string;
}

/** Songs offered while typing: everything in the game plus well-known decoys, without duplicates. */
export function buildSuggestions(songs: readonly Pick<Track, 'title' | 'artist'>[]): Suggestion[] {
  const seen = new Map<string, Suggestion>();
  for (const s of songs) {
    const key = `${titleKey(s.title)}|${splitArtists(s.artist)[0] ?? ''}`;
    if (!seen.has(key)) seen.set(key, { key, title: cleanTitle(s.title), artist: s.artist });
  }
  return [...seen.values()].sort((a, b) => a.title.localeCompare(b.title));
}

export function filterSuggestions(all: readonly Suggestion[], query: string, limit = 6): Suggestion[] {
  const q = normalize(query);
  if (!q) return [];
  const words = q.split(' ');
  const scored: { s: Suggestion; score: number }[] = [];
  for (const s of all) {
    const title = normalize(s.title);
    const artist = normalize(s.artist);
    const both = `${title} ${artist}`;
    if (!words.every((w) => both.includes(w))) continue;
    scored.push({ s, score: title.startsWith(q) ? 0 : artist.startsWith(q) ? 1 : title.includes(q) ? 2 : 3 });
  }
  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((x) => x.s);
}

/** "Bohemian Rhapsody" → "B••••••• R•••••••" */
export function letterHint(title: string): string {
  return cleanTitle(title)
    .split(/\s+/)
    .map((w) => {
      let first = true;
      return [...w].map((c) => (/[\p{L}\p{N}]/u.test(c) ? (first ? ((first = false), c.toUpperCase()) : '•') : c)).join('');
    })
    .join(' ');
}

// ---------- Audio analysis (plain sample arrays, so it can be tested without a browser) ----------

function loudness(samples: Float32Array, from: number, to: number): number {
  let sum = 0;
  const end = Math.min(to, samples.length);
  for (let i = from; i < end; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, end - from));
}

/** Seconds until the music is really audible, so a 0.1 s clip is never just silence. */
export function audibleStart(samples: Float32Array, rate: number): number {
  const win = Math.max(1, Math.round(rate * 0.02));
  const threshold = Math.max(0.01, loudness(samples, 0, samples.length) * 0.35);
  // Only look at the first few seconds: a quiet intro should stay a quiet intro.
  const limit = Math.min(samples.length, rate * 5);
  for (let i = 0; i + win <= limit; i += win) {
    if (loudness(samples, i, i + win) >= threshold) return i / rate;
  }
  return 0;
}

/** The loudest moment between two points (seconds): used for the "another moment" hint. */
export function loudestMoment(samples: Float32Array, rate: number, from: number, to: number): number | null {
  if (to <= from) return null;
  let best = from;
  let bestLevel = -1;
  for (let t = from; t <= to; t += 0.25) {
    const level = loudness(samples, Math.round(t * rate), Math.round((t + 1) * rate));
    if (level > bestLevel) {
      bestLevel = level;
      best = t;
    }
  }
  return best;
}

/** Bar heights (0–1) for drawing a piece of the song. */
export function peaks(samples: Float32Array, rate: number, from: number, to: number, bars: number): number[] {
  const out: number[] = [];
  const step = (to - from) / bars;
  for (let i = 0; i < bars; i++) {
    out.push(loudness(samples, Math.round((from + i * step) * rate), Math.round((from + (i + 1) * step) * rate)));
  }
  const max = Math.max(...out, 0.05);
  return out.map((v) => Math.min(1, v / max));
}

// ---------- Daily challenge ----------

export const DAILY_SONGS = 5;

/** Local calendar day, e.g. "2026-12-27". */
export function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayNumber(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  let s = (seed * 2654435761) >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * The songs for a day: the same for everyone, and no song repeats until the whole book was used.
 * `spare` songs at the end replace any that can't be played.
 */
export function pickDaily<T>(book: readonly T[], key: string, count = DAILY_SONGS, spare = 3): T[] {
  const perCycle = Math.floor(book.length / (count + spare));
  const day = dayNumber(key);
  const order = seededShuffle(book, Math.floor(day / perCycle) + 1);
  const at = (day % perCycle) * (count + spare);
  return order.slice(at, at + count + spare);
}

const MARK_EMOJI: Record<Mark, string> = { skip: '⬛', wrong: '🟥', artist: '🟨', right: '🟩' };

export function marksToEmoji(marks: readonly Mark[] = []): string {
  return marks.map((m) => MARK_EMOJI[m]).join('');
}

/** Spoiler-free text to paste into a chat. */
export function shareText(key: string, results: readonly RoundResult[], url?: string): string {
  const solved = results.filter((r) => r.marks?.includes('right')).length;
  const points = results.reduce((sum, r) => sum + Object.values(r.points).reduce((a, b) => a + b, 0), 0);
  return [
    `🎵 TuneGuess Daily ${key}`,
    `${solved}/${results.length} songs · ${points} points`,
    ...results.map((r) => marksToEmoji(r.marks) + '💡'.repeat(r.hints ?? 0)),
    ...(url ? [url] : []),
  ].join('\n');
}
