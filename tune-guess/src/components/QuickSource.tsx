import { useState } from 'react';
import type { MusicSelection, Track } from '../types';
import { CHARTS, PACKS } from '../lib/packs';
import { chartSongs, knownArtistId, searchSongs, songsByArtist, songsByArtistIds } from '../lib/itunes';
import { dedupeTracks } from '../lib/game';
import { BackButton, ErrorBox, PickRow, Spinner } from './ui';

export function QuickSource({ onBack, onReady }: { onBack: () => void; onReady: (s: MusicSelection) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set(['pop']));
  const [charts, setCharts] = useState<Set<string>>(new Set());
  const [artists, setArtists] = useState('');
  const [term, setTerm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const customArtists = artists
    .split(/[,;\n]/)
    .map((a) => a.trim())
    .filter(Boolean);
  const canGo = picked.size > 0 || charts.size > 0 || customArtists.length > 0 || term.trim().length > 1;

  async function load() {
    setError('');
    const names: string[] = [];
    const artistList = new Set<string>(customArtists);
    for (const p of PACKS) {
      if (picked.has(p.id)) {
        names.push(p.name);
        p.artists.forEach((a) => artistList.add(a));
      }
    }
    if (customArtists.length) names.push(customArtists.join(', '));

    const all: Track[] = [];
    let failures = 0;
    const list = [...artistList];
    // Fewer songs per artist when many artists are mixed, so loading stays quick.
    const perArtist = list.length > 20 ? 8 : list.length > 10 ? 10 : 15;
    const attempt = async (label: string, fn: () => Promise<Track[]>) => {
      setBusy(label);
      try {
        all.push(...(await fn()));
        return true;
      } catch {
        failures++;
        return false;
      }
    };
    // Artists we have an id for are loaded together in small groups; the rest one by one.
    const known = list.map(knownArtistId).filter((id): id is number => id !== undefined);
    const unknown = list.filter((a) => knownArtistId(a) === undefined);
    const groups: number[][] = [];
    for (let i = 0; i < known.length; i += 5) groups.push(known.slice(i, i + 5));
    await Promise.all(groups.map((ids) => attempt('Finding songs…', () => songsByArtistIds(ids, perArtist))));
    for (const artist of unknown) {
      await attempt(`Finding songs by ${artist}…`, () => songsByArtist(artist, undefined, perArtist));
    }
    for (const c of CHARTS) {
      if (!charts.has(c.country)) continue;
      if (await attempt(`Loading the ${c.name} charts…`, () => chartSongs(c.country))) names.push(`${c.name} charts`);
    }
    if (term.trim()) {
      setBusy(`Searching "${term.trim()}"…`);
      try {
        all.push(...(await searchSongs(term.trim())));
        names.push(`"${term.trim()}"`);
      } catch {
        failures++;
      }
    }
    setBusy('');
    const pool = dedupeTracks(all);
    if (pool.length < 4) {
      setError(
        failures
          ? 'Could not reach the music catalog. Check your internet connection and try again.'
          : 'Not enough songs found. Try other artists or another pack.',
      );
      return;
    }
    onReady({ source: 'quick', label: names.join(' + '), pool, playback: 'previews' });
  }

  return (
    <div className="screen">
      <BackButton onClick={onBack} />
      <h1 className="screen-title">⚡ Quick play</h1>
      <p className="lead">No login needed. Songs play as 30-second previews from Apple's public music catalog.</p>
      <ErrorBox onClose={() => setError('')}>{error}</ErrorBox>

      <h2 className="section-title">Song packs</h2>
      <div className="picks picks--grid">
        {PACKS.map((p) => (
          <PickRow
            key={p.id}
            checked={picked.has(p.id)}
            onChange={(v) => {
              const next = new Set(picked);
              if (v) next.add(p.id);
              else next.delete(p.id);
              setPicked(next);
            }}
            emoji={p.emoji}
            title={p.name}
            subtitle={p.artists.slice(0, 3).join(', ') + '…'}
          />
        ))}
      </div>

      <h2 className="section-title">Top 100 charts right now</h2>
      <div className="picks picks--grid">
        {CHARTS.map((c) => (
          <PickRow
            key={c.country}
            checked={charts.has(c.country)}
            onChange={(v) => {
              const next = new Set(charts);
              if (v) next.add(c.country);
              else next.delete(c.country);
              setCharts(next);
            }}
            emoji={c.emoji}
            title={c.name}
            subtitle="Best-selling songs today"
          />
        ))}
      </div>

      <h2 className="section-title">Your own artists</h2>
      <textarea
        className="input"
        rows={2}
        placeholder="e.g. Queen, Adele, Linkin Park"
        value={artists}
        onChange={(e) => setArtists(e.target.value)}
      />
      <p className="hint">Separate artists with commas. Great for "who knows the most songs by …" rounds.</p>

      <h2 className="section-title">Or search anything</h2>
      <input
        className="input"
        placeholder='e.g. "christmas", "disney", "eurovision"'
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />

      <div className="footer-bar">
        {busy ? (
          <Spinner label={busy} />
        ) : (
          <button className="btn btn--primary btn--big" disabled={!canGo} onClick={load}>
            Continue
          </button>
        )}
      </div>
    </div>
  );
}
