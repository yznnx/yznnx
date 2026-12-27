/** Personal Blink statistics and the daily challenge, saved in this browser (no account needed). */
import type { RoundResult } from '../types';
import { DAILY_SONGS, dayKey, dayNumber } from './blink';

export interface BlinkStats {
  songs: number;
  solved: number;
  /** How often a song was solved on try 1, 2, ... 6. */
  byTry: number[];
  streak: number;
  bestStreak: number;
  dailyStreak: number;
  lastDaily: string;
}

export interface DailyState {
  key: string;
  results: RoundResult[];
}

const STATS_KEY = 'tuneGuess.blink.stats';
const DAILY_KEY = 'tuneGuess.blink.daily';
const EMPTY: BlinkStats = { songs: 0, solved: 0, byTry: [0, 0, 0, 0, 0, 0], streak: 0, bestStreak: 0, dailyStreak: 0, lastDaily: '' };

function read<T>(key: string): Partial<T> | null {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private browsing or storage full: the game still works, it just isn't remembered */
  }
}

export function loadStats(): BlinkStats {
  const s = { ...EMPTY, ...read<BlinkStats>(STATS_KEY) };
  return { ...s, byTry: EMPTY.byTry.map((_, i) => s.byTry[i] ?? 0) };
}

/** Adds one solo song to the statistics. */
export function recordSong(result: RoundResult): void {
  const s = loadStats();
  const at = result.marks?.indexOf('right') ?? -1;
  s.songs++;
  if (at >= 0) {
    s.solved++;
    s.byTry[at]++;
    s.streak++;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
  } else {
    s.streak = 0;
  }
  write(STATS_KEY, s);
}

/** Today's progress, or an empty start if today's challenge wasn't played yet. */
export function loadDaily(): DailyState {
  const key = dayKey();
  const saved = read<DailyState>(DAILY_KEY);
  return saved?.key === key && Array.isArray(saved.results) ? { key, results: saved.results } : { key, results: [] };
}

export function isDailyDone(d: DailyState): boolean {
  return d.results.length >= DAILY_SONGS;
}

export function saveDaily(d: DailyState): void {
  write(DAILY_KEY, d);
  const s = loadStats();
  if (!isDailyDone(d) || s.lastDaily === d.key) return;
  const yesterday = !!s.lastDaily && dayNumber(d.key) - dayNumber(s.lastDaily) === 1;
  write(STATS_KEY, { ...s, dailyStreak: yesterday ? s.dailyStreak + 1 : 1, lastDaily: d.key });
}

/** The streak still counts today if yesterday's challenge was finished. */
export function currentDailyStreak(s = loadStats()): number {
  return s.lastDaily && dayNumber(dayKey()) - dayNumber(s.lastDaily) <= 1 ? s.dailyStreak : 0;
}
