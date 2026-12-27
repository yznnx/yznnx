import { useEffect, useState, type CSSProperties } from 'react';
import type { GameSettings, Player, RoundResult } from '../types';
import { marksToEmoji, shareText } from '../lib/blink';
import { currentDailyStreak, loadStats } from '../lib/stats';
import { Cover } from './ui';

export function Results({
  players,
  scores,
  results,
  mode,
  daily,
  onPlayAgain,
  onChangeMusic,
}: {
  players: Player[];
  scores: Record<string, number>;
  results: RoundResult[];
  mode: GameSettings['mode'];
  /** Day of the daily challenge, e.g. "2026-12-27". */
  daily?: string;
  onPlayAgain: () => void;
  onChangeMusic: () => void;
}) {
  const ranked = players.slice().sort((a, b) => (scores[b.id] ?? 0) - (scores[a.id] ?? 0));
  const best = scores[ranked[0]?.id] ?? 0;
  const winners = ranked.filter((p) => (scores[p.id] ?? 0) === best);
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  const correct = results.filter((r) => Object.values(r.points).some((v) => v > 0)).length;

  let headline: string;
  if (players.length === 1) {
    headline = `You got ${correct} of ${results.length} songs!`;
  } else if (best === 0) {
    headline = 'Nobody scored… rematch?';
  } else if (winners.length > 1) {
    headline = `It's a tie: ${winners.map((w) => w.name).join(' & ')}!`;
  } else {
    headline = `${winners[0].name} wins!`;
  }

  return (
    <div className="screen results">
      {best > 0 && (
        <div className="confetti" aria-hidden>
          {Array.from({ length: 24 }, (_, i) => (
            <i key={i} style={{ '--i': i } as CSSProperties} />
          ))}
        </div>
      )}
      <h1 className="screen-title center">
        {best > 0 ? '🏆' : '😅'} {headline}
      </h1>

      {daily && <DailyShare day={daily} results={results} />}

      <ol className="ranking">
        {ranked.map((p) => {
          // Players with the same score share a place.
          const place = ranked.findIndex((q) => (scores[q.id] ?? 0) === (scores[p.id] ?? 0));
          return (
          <li key={p.id} className={place === 0 && best > 0 ? 'first' : ''} style={{ '--c': p.color } as CSSProperties}>
            <span className="ranking__place">{['🥇', '🥈', '🥉'][place] ?? `${place + 1}.`}</span>
            <span className="dot" />
            <span className="ranking__name">{p.name}</span>
            <b>
              {scores[p.id] ?? 0}
              <small> pts</small>
            </b>
          </li>
          );
        })}
      </ol>

      <div className="row center">
        <button className="btn btn--primary btn--big" onClick={onPlayAgain}>
          {daily ? '⚡ Keep playing' : '↻ Play again'}
        </button>
        <button className="btn btn--big" onClick={onChangeMusic}>
          {daily ? '🏠 Home' : '🎵 Other music'}
        </button>
      </div>

      {mode === 'blink' && players.length === 1 && <MyStats />}

      <h2 className="section-title">Songs in this game</h2>
      <ul className="played">
        {results.map((r, i) => {
          const who = r.playerId ? byId[r.playerId] : undefined;
          const winnersOfSong = Object.entries(r.points)
            .filter(([, v]) => v > 0)
            .map(([id, v]) => `${byId[id]?.name ?? '?'} +${v}`);
          return (
            <li key={`${r.track.id}-${i}`}>
              <Cover src={r.track.artwork} alt="" size={48} />
              <div className="played__text">
                <strong>{r.track.title}</strong>
                <small>
                  {r.track.artist}
                  {r.track.year ? ` · ${r.track.year}` : ''}
                </small>
                {r.marks && (
                  <span className="played__marks" title={`${r.hints ?? 0} hints used`}>
                    {marksToEmoji(r.marks)}
                    {'💡'.repeat(r.hints ?? 0)}
                  </span>
                )}
              </div>
              <div className="played__result">
                {mode === 'party'
                  ? winnersOfSong.join(', ') || '—'
                  : `${who && players.length > 1 ? `${who.name}: ` : ''}${r.note ?? ''}${
                      r.playerId && r.points[r.playerId] ? ` +${r.points[r.playerId]}` : ''
                    }`}
              </div>
              {r.track.link && (
                <a className="link" href={r.track.link} target="_blank" rel="noreferrer" title="Open song">
                  ↗
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function DailyShare({ day, results }: { day: string; results: RoundResult[] }) {
  const [copied, setCopied] = useState(false);
  const [left, setLeft] = useState(untilTomorrow);
  useEffect(() => {
    const timer = setInterval(() => setLeft(untilTomorrow()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Only share a link that works for others, never a path on this computer.
  const online = window.location.protocol === 'https:';
  const text = shareText(day, results, online ? window.location.origin + window.location.pathname : undefined);
  async function share() {
    // Phones get their share sheet; elsewhere the text is copied.
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ text }).catch(() => {});
      return;
    }
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <section className="card center share">
      <pre>{text}</pre>
      <button className="btn btn--primary" onClick={share}>
        {copied ? 'Copied! Paste it in a chat' : '📤 Share result (no spoilers)'}
      </button>
      <small className="muted">Next challenge in {left}</small>
    </section>
  );
}

function untilTomorrow(): string {
  const now = new Date();
  const s = Math.max(0, Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime()) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

function MyStats() {
  const [s] = useState(loadStats);
  if (!s.songs) return null;
  const max = Math.max(...s.byTry, 1);
  return (
    <section className="card stats">
      <div className="stats__row">
        <span><b>{s.songs}</b> songs</span>
        <span><b>{Math.round((100 * s.solved) / s.songs)}%</b> guessed</span>
        <span><b>{s.streak}</b> in a row</span>
        <span><b>{s.bestStreak}</b> best run</span>
        <span><b>🔥 {currentDailyStreak(s)}</b> daily streak</span>
      </div>
      <small className="muted">Guessed on try…</small>
      {s.byTry.map((n, i) => (
        <div className="stats__bar" key={i}>
          <span>{i + 1}</span>
          <i style={{ width: `${(100 * n) / max}%` }} />
          <b>{n}</b>
        </div>
      ))}
    </section>
  );
}
