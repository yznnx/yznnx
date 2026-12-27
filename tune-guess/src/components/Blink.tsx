import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { GameSettings, Mark, Player, RoundResult, Track } from '../types';
import { SONGBOOK } from '../data/songbook';
import {
  LADDERS,
  blinkPoints,
  buildSuggestions,
  judgeGuess,
  letterHint,
  peaks,
  type Guess,
} from '../lib/blink';
import { clipPlayer, type Clip } from '../lib/clip';
import { RoundSource } from '../lib/game';
import { cleanTitle, normalize, titleKey } from '../lib/match';
import { Scoreboard } from './Game';
import { SongSearch } from './SongSearch';
import { Cover, Ring, Spinner } from './ui';

interface Try {
  mark: Mark;
  label: string;
  playerId: string;
}

type Hint = 'moment' | 'year' | 'cover' | 'letters';

const HINTS: { id: Hint; label: string }[] = [
  { id: 'moment', label: '🎯 Louder part' },
  { id: 'year', label: '📅 Year' },
  { id: 'cover', label: '🖼️ Blurry cover' },
  { id: 'letters', label: '🔤 First letters' },
];

const DECOYS = SONGBOOK.map(([, title, artist]) => ({ title, artist }));
const BOOK_YEARS = new Map(SONGBOOK.map(([, title, artist, year]) => [`${titleKey(title)}|${normalize(artist)}`, year]));
const BARS = 7;

/** Remastered albums carry the wrong year, so prefer the year from our own songbook. */
function releaseYear(t: Track): number | undefined {
  return BOOK_YEARS.get(`${titleKey(t.title)}|${normalize(t.artist)}`) ?? t.year;
}

export function Blink({
  players,
  level,
  total,
  pool,
  keepOrder = false,
  previous = [],
  title,
  resolve,
  onSong,
  onFinish,
  onQuit,
}: {
  players: Player[];
  level: GameSettings['level'];
  total: number;
  pool: Track[];
  /** Play the pool in the given order (daily challenge) instead of shuffled. */
  keepOrder?: boolean;
  /** Songs already played, when continuing a daily challenge. */
  previous?: RoundResult[];
  title?: string;
  resolve: (t: Track) => Promise<Track | null>;
  onSong?: (result: RoundResult, all: RoundResult[]) => void;
  onFinish: (results: RoundResult[], scores: Record<string, number>) => void;
  onQuit: () => void;
}) {
  const ladder = LADDERS[level];
  const [source] = useState(
    () =>
      new RoundSource(
        pool,
        async (t) => {
          const playable = await resolve(t);
          if (playable) await clipPlayer.load(playable);
          return playable;
        },
        2,
        keepOrder,
      ),
  );
  const suggestions = useMemo(() => buildSuggestions([...pool, ...DECOYS]), [pool]);

  const [results, setResults] = useState<RoundResult[]>(previous);
  const [song, setSong] = useState<{ track: Track; clip: Clip } | null>(null);
  const [tries, setTries] = useState<Try[]>([]);
  const [hints, setHints] = useState<Hint[]>([]);
  const [useMoment, setUseMoment] = useState(false);
  const [guess, setGuess] = useState<Guess>({ title: '' });
  const [done, setDone] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [heard, setHeard] = useState(false);
  const [error, setError] = useState('');
  const [volume, setVolume] = useState(0.9);

  /** Address of the cover once it has loaded, so nobody pays for a hint that can't be shown. */
  const [cover, setCover] = useState('');

  const input = useRef<HTMLInputElement>(null);
  const disc = useRef<HTMLButtonElement>(null);
  const loadedFor = useRef(-1);
  const mounted = useRef(true);

  // While the answer is shown, its result is already in `results`.
  const index = results.length - (done ? 1 : 0);
  const step = Math.min(tries.length, ladder.length - 1);
  const active = players[(index + step) % players.length];
  const many = players.length > 1;
  const solved = tries.at(-1)?.mark === 'right';
  const worth = blinkPoints(step, hints.length);
  const from = song ? (useMoment && song.clip.other !== null ? song.clip.other : song.clip.start) : 0;
  const length = done && song ? song.clip.duration - from : ladder[step];

  const scores = useMemo(() => {
    const s: Record<string, number> = Object.fromEntries(players.map((p) => [p.id, 0]));
    for (const r of results) for (const [id, v] of Object.entries(r.points)) s[id] = (s[id] ?? 0) + v;
    return s;
  }, [players, results]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clipPlayer.stop();
    };
  }, []);

  // Fetch the next song.
  useEffect(() => {
    if (song || done || loadedFor.current === results.length) return;
    loadedFor.current = results.length;
    (async () => {
      const track = await source.next();
      const clip = track && (await clipPlayer.load(track));
      if (!mounted.current) return;
      if (track && clip) setSong({ track, clip });
      else if (results.length) onFinish(results, scores);
      else setError("None of these songs could be played. Check your internet connection, or pick other music.");
    })().catch(() => mounted.current && setError('The next song could not be loaded. Check your internet connection.'));
  });

  useEffect(() => {
    if (!song?.track.artwork) return;
    const img = new Image();
    img.onload = () => setCover(img.src);
    img.src = song.track.artwork;
    return () => {
      img.onload = null;
    };
  }, [song]);

  // Move the playhead while a clip is running.
  useEffect(() => {
    if (!playing) return;
    let raf = requestAnimationFrame(function tick() {
      setPosition(clipPlayer.elapsed());
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  async function play(at = from, seconds = length) {
    if (!song) return;
    setError('');
    setPosition(0);
    setPlaying(true);
    setHeard(true);
    try {
      const finished = await clipPlayer.play(song.clip, at, seconds);
      if (finished && mounted.current) setPlaying(false);
    } catch {
      if (!mounted.current) return;
      setPlaying(false);
      setError('Your browser blocked the sound. Press play again.');
    }
  }

  function stop() {
    clipPlayer.stop();
    setPlaying(false);
  }

  function addTry(mark: Mark, label: string) {
    if (!song || done) return;
    const all = [...tries, { mark, label, playerId: active.id }];
    setTries(all);
    setGuess({ title: '' });
    // Space should replay the clip after a skip, not skip again.
    if (mark === 'skip') disc.current?.focus();
    if (mark === 'right' || all.length >= ladder.length) finishSong(all);
    else if (many) {
      // The song goes to the next player, who should press play when ready.
      stop();
      setHeard(false);
    } else play(from, ladder[all.length]);
  }

  function finishSong(all: Try[]) {
    if (!song) return;
    const right = all.at(-1)?.mark === 'right';
    const result: RoundResult = {
      track: song.track,
      playerId: right ? active.id : undefined,
      points: right ? { [active.id]: blinkPoints(all.length - 1, hints.length) } : {},
      note: right ? `Got it in ${ladder[all.length - 1]}s` : 'Not guessed',
      marks: all.map((t) => t.mark),
      hints: hints.length,
    };
    const next = [...results, result];
    setResults(next);
    setDone(true);
    onSong?.(result, next);
    // Let the whole clip play while everyone sees the answer.
    play(from, song.clip.duration - from);
  }

  function submit() {
    if (!song || !guess.title.trim()) return;
    const label = guess.artist !== undefined ? `${guess.title} – ${guess.artist}` : guess.title.trim();
    addTry(judgeGuess(guess, song.track), label);
  }

  function takeHint(h: Hint) {
    if (!song || hints.includes(h)) return;
    setHints([...hints, h]);
    if (h === 'moment' && song.clip.other !== null) {
      setUseMoment(true);
      play(song.clip.other, ladder[step]);
    }
  }

  function next() {
    stop();
    if (results.length >= total) {
      onFinish(results, scores);
      return;
    }
    setSong(null);
    setTries([]);
    setHints([]);
    setUseMoment(false);
    setDone(false);
    setHeard(false);
    setPosition(0);
  }

  // Space plays, and typing anywhere goes to the guess box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inside = (selector: string) => e.target instanceof Element && !!e.target.closest(selector);
      if (!song || e.ctrlKey || e.metaKey || e.altKey || inside('input')) return;
      if (e.key === ' ') {
        if (inside('button, a')) return; // the focused button reacts to space by itself
        e.preventDefault();
        if (playing) stop();
        else play();
      } else if (!done && /^[\p{L}\p{N}]$/u.test(e.key)) {
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const guessed = useMemo(() => new Set(tries.map((t) => t.label)), [tries]);
  const exclude = useMemo(
    () => new Set(suggestions.filter((s) => guessed.has(`${s.title} – ${s.artist}`)).map((s) => s.key)),
    [suggestions, guessed],
  );
  const year = song && releaseYear(song.track);
  const available = HINTS.filter(
    (h) =>
      song &&
      ((h.id === 'moment' && song.clip.other !== null) ||
        (h.id === 'year' && year) ||
        (h.id === 'cover' && song.track.artwork && cover === song.track.artwork) ||
        h.id === 'letters'),
  );

  return (
    <div className="screen game">
      <header className="game__top">
        <button
          className="link"
          onClick={() => {
            if (keepOrder || (results.length === 0 && tries.length === 0) || confirm('Quit this game?')) onQuit();
          }}
        >
          ✕ {keepOrder ? 'Close' : 'Quit'}
        </button>
        <span className="game__count">
          {title && `${title} · `}Song <b>{Math.min(index + 1, total)}</b> / {total}
        </span>
        <label className="volume" title="Volume">
          🔊
          <input
            type="range"
            aria-label="Volume"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => {
              setVolume(Number(e.target.value));
              clipPlayer.setVolume(Number(e.target.value));
            }}
          />
        </label>
      </header>

      <Scoreboard players={players} scores={scores} active={many && song && !done ? active.id : undefined} />

      <main className="stage blink">
        {!song && !error && <Spinner label="Picking a song…" />}
        {error && (
          <div className="error" role="alert">
            <span>⚠️</span>
            <div className="error__text">{error}</div>
            {!song && (
              <button className="btn btn--small" onClick={onQuit}>
                Go back
              </button>
            )}
          </div>
        )}

        {song && !done && (
          <>
            {many && (
              <h2 className="turn" style={{ '--c': active.color } as CSSProperties}>
                {active.name}, {tries.length ? 'the song is yours now!' : 'you go first!'}
              </h2>
            )}
            <button className="disc" ref={disc} onClick={() => (playing ? stop() : play())} aria-label={playing ? 'Stop' : `Play ${length} seconds`}>
              <Ring progress={playing ? position / length : 0} size={150} label={<span className="disc__icon">{playing ? '■' : '▶'}</span>} />
            </button>
            <p className="blink__worth" aria-live="polite">
              <b>{ladder[step]} s</b> of music · worth <b>{worth}</b> points
            </p>

            <Wave clip={song.clip} from={from} ladder={ladder} tries={tries} position={playing ? position : -1} />

            <form
              className="blink__guess"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <SongSearch songs={suggestions} exclude={exclude} value={guess} onChange={setGuess} onSubmit={submit} inputRef={input} />
              <div className="row center">
                <button type="button" className="btn" disabled={!heard} onClick={() => addTry('skip', 'Skipped')}>
                  {tries.length + 1 >= ladder.length ? 'Give up' : many ? 'Pass it on →' : `Skip · hear ${ladder[step + 1]} s`}
                </button>
                <button type="submit" className="btn btn--primary" disabled={!guess.title.trim()}>
                  Guess
                </button>
              </div>
            </form>

            {tries.length > 0 && (
              <ul className="tries">
                {tries.map((t, i) => (
                  <li key={i} className={`try try--${t.mark}`}>
                    <span>{t.label}</span>
                    {t.mark === 'artist' && <em>Right artist, other song!</em>}
                  </li>
                ))}
              </ul>
            )}

            <div className="hints">
              <small className="muted">Need help? Each hint costs 20% of the points.</small>
              <div className="row center">
                {available.map((h) => (
                  <button key={h.id} className="chip" disabled={hints.includes(h.id)} onClick={() => takeHint(h.id)}>
                    {h.label}
                  </button>
                ))}
              </div>
              <div className="hints__shown">
                {hints.includes('year') && <b>{year}</b>}
                {hints.includes('letters') && <b className="hints__letters">{letterHint(song.track.title)}</b>}
                {hints.includes('cover') && (
                  <span className="hints__cover">
                    <img src={song.track.artwork} alt="Blurred album cover" />
                  </span>
                )}
                {hints.includes('moment') && (
                  <button
                    className="link"
                    onClick={() => {
                      const at = useMoment ? song.clip.start : (song.clip.other ?? song.clip.start);
                      setUseMoment(!useMoment);
                      play(at, ladder[step]);
                    }}
                  >
                    {useMoment ? 'Back to the start of the clip' : 'Hear the louder part'}
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {song && done && (
          <div className="reveal">
            <p className={`verdict ${solved ? 'verdict--good' : 'verdict--bad'}`}>
              {solved
                ? `🎉 ${many ? `${players.find((p) => p.id === results.at(-1)?.playerId)?.name} got it` : 'Got it'} in ${ladder[tries.length - 1]} s! +${Object.values(results.at(-1)?.points ?? {})[0] ?? 0}`
                : '😅 That one was hard'}
            </p>
            <div className="reveal__song">
              <Cover src={song.track.artwork} alt={song.track.album ?? song.track.title} size={150} />
              <div>
                <h2>{cleanTitle(song.track.title)}</h2>
                <p className="reveal__artist">{song.track.artist}</p>
                <p className="muted">{[song.track.album, year].filter(Boolean).join(' · ')}</p>
                <button className="link" onClick={() => (playing ? stop() : play())}>
                  {playing ? '■ Stop the music' : '▶ Play it again'}
                </button>
              </div>
            </div>
            <Wave clip={song.clip} from={from} ladder={ladder} tries={tries} position={-1} />
            <button className="btn btn--primary btn--big" onClick={next} autoFocus>
              {results.length >= total ? '🏆 See results' : 'Next song →'}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

const MARK_TEXT: Record<Mark, string> = { skip: 'skipped', wrong: 'wrong', artist: 'right artist', right: 'correct' };

/** The song as sound bars: one block per try, real loudness for the parts you've unlocked. */
function Wave({ clip, from, ladder, tries, position }: { clip: Clip; from: number; ladder: readonly number[]; tries: Try[]; position: number }) {
  const blocks = useMemo(
    () =>
      ladder.map((end, i) => {
        const start = i ? ladder[i - 1] : 0;
        const heights = clip.samples
          ? peaks(clip.samples, clip.rate, from + start, from + end, BARS)
          : Array.from({ length: BARS }, (_, b) => 0.4 + 0.5 * Math.abs(Math.sin(i * 3 + b * 1.7)));
        return { start, end, heights };
      }),
    [clip, from, ladder],
  );
  return (
    <ol className="wave">
      {blocks.map(({ start, end, heights }, i) => {
        const mark = tries[i]?.mark;
        const open = i <= tries.length;
        return (
          <li key={i} className={`wave__block ${mark ? `wave__block--${mark}` : open ? 'wave__block--now' : ''}`}>
            <div className="wave__bars" aria-hidden>
              {heights.map((h, b) => (
                <i
                  key={b}
                  className={position >= start + ((end - start) * b) / BARS ? 'on' : ''}
                  style={{ height: `${open ? 14 + h * 86 : 14}%` }}
                />
              ))}
            </div>
            <small>
              {end}s{mark && <span className="sr-only"> {MARK_TEXT[mark]}</span>}
            </small>
          </li>
        );
      })}
    </ol>
  );
}
