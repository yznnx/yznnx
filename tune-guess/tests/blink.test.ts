import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_SONGS,
  LADDERS,
  TRY_POINTS,
  audibleStart,
  blinkPoints,
  buildSuggestions,
  dayKey,
  filterSuggestions,
  judgeGuess,
  letterHint,
  loudestMoment,
  pickDaily,
  shareText,
} from '../src/lib/blink.ts';
import { SONGBOOK } from '../src/data/songbook.ts';
import { ARTIST_IDS } from '../src/data/artists.ts';
import { PACKS } from '../src/lib/packs.ts';

test('every ladder has six growing clips', () => {
  for (const l of Object.values(LADDERS)) {
    assert.equal(l.length, TRY_POINTS.length);
    assert.ok(l.every((v, i) => i === 0 || v > l[i - 1]));
  }
});

test('later tries and hints are worth less, but never nothing', () => {
  assert.equal(blinkPoints(0, 0), 100);
  assert.equal(blinkPoints(0, 1), 80);
  assert.ok(blinkPoints(1, 0) < blinkPoints(0, 0));
  assert.ok(blinkPoints(5, 4) >= 1);
});

test('a picked song must match title and artist', () => {
  const answer = { title: 'Get Lucky (feat. Pharrell Williams & Nile Rodgers) [Radio Edit]', artist: 'Daft Punk' };
  assert.equal(judgeGuess({ title: 'Get Lucky', artist: 'Daft Punk, Pharrell Williams & Nile Rodgers' }, answer), 'right');
  assert.equal(judgeGuess({ title: 'One More Time', artist: 'Daft Punk' }, answer), 'artist');
  assert.equal(judgeGuess({ title: 'Get Lucky', artist: 'Someone Else' }, answer), 'wrong');
});

test('typed text works too', () => {
  const answer = { title: 'Bohemian Rhapsody - Remastered 2011', artist: 'Queen' };
  assert.equal(judgeGuess({ title: 'bohemian rapsody' }, answer), 'right');
  assert.equal(judgeGuess({ title: 'queen bohemian rhapsody' }, answer), 'right');
  assert.equal(judgeGuess({ title: 'Queen' }, answer), 'artist');
  assert.equal(judgeGuess({ title: 'wonderwall' }, answer), 'wrong');
});

test('suggestions have no duplicates and can be found by title or artist', () => {
  const all = buildSuggestions([
    { title: 'Under Pressure (2011 Remaster)', artist: 'Queen & David Bowie' },
    { title: 'Under Pressure', artist: 'Queen' },
    { title: 'Halo', artist: 'Beyoncé' },
  ]);
  assert.equal(all.length, 2);
  assert.deepEqual(filterSuggestions(all, 'beyonce').map((s) => s.title), ['Halo']);
  assert.deepEqual(filterSuggestions(all, 'queen under').map((s) => s.title), ['Under Pressure']);
  assert.deepEqual(filterSuggestions(all, '  '), []);
});

test('letter hint shows only first letters', () => {
  assert.equal(letterHint('Bohemian Rhapsody - Remastered'), 'B••••••• R•••••••');
  assert.equal(letterHint("Don't Stop"), "D••'• S•••");
});

test('silence at the start is skipped and the loudest part is found', () => {
  const rate = 1000;
  const s = new Float32Array(30 * rate);
  for (let i = 1.5 * rate; i < s.length; i++) s[i] = (i % 2 ? 1 : -1) * (i >= 8 * rate && i < 9 * rate ? 0.9 : 0.3);
  assert.ok(Math.abs(audibleStart(s, rate) - 1.5) < 0.05);
  assert.equal(loudestMoment(s, rate, 5, 12), 8);
  assert.equal(loudestMoment(s, rate, 12, 5), null);
  assert.equal(audibleStart(new Float32Array(1000), rate), 0);
});

test('daily songs: same for everyone, different each day, no repeats for a month', () => {
  assert.deepEqual(pickDaily(SONGBOOK, '2026-12-27'), pickDaily(SONGBOOK, '2026-12-27'));
  assert.notDeepEqual(pickDaily(SONGBOOK, '2026-12-27'), pickDaily(SONGBOOK, '2026-12-28'));
  const perCycle = Math.floor(SONGBOOK.length / (DAILY_SONGS + 3));
  assert.ok(perCycle >= 30);
  for (let offset = 0; offset < 400; offset++) {
    const key = dayKey(new Date(2026, 11, 1 + offset, 12));
    const songs = pickDaily(SONGBOOK, key);
    assert.equal(new Set(songs.map((s) => s[0])).size, DAILY_SONGS + 3, key);
  }
});

test('share text has no spoilers', () => {
  const track = { id: '1', title: 'Secret Song', artist: 'Secret Artist' };
  const text = shareText('2026-12-27', [
    { track, points: { me: 64 }, marks: ['skip', 'right'], hints: 1 },
    { track, points: {}, marks: ['wrong', 'artist', 'skip', 'skip', 'skip', 'skip'], hints: 0 },
  ]);
  assert.ok(!text.includes('Secret'));
  assert.ok(text.includes('1/2 songs · 64 points'));
  assert.ok(text.includes('⬛🟩💡'));
});

test('song data is complete', () => {
  assert.equal(new Set(SONGBOOK.map((s) => s[0])).size, SONGBOOK.length);
  for (const p of PACKS) for (const a of p.artists) assert.ok(ARTIST_IDS[a], `${p.name}: ${a}`);
});
