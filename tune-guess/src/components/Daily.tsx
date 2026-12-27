import { useEffect, useState } from 'react';
import type { Player, RoundResult, Track } from '../types';
import { SONGBOOK } from '../data/songbook';
import { DAILY_SONGS, pickDaily } from '../lib/blink';
import { songsByIds } from '../lib/itunes';
import { isDailyDone, loadDaily, recordSong, saveDaily } from '../lib/stats';
import { Blink } from './Blink';
import { Results } from './Results';
import { BackButton, ErrorBox, Spinner } from './ui';

const SOLO: Player[] = [{ id: 'me', name: 'You', color: '#ff4d8d' }];

/** Five songs a day, the same for everyone. Progress is saved after every song. */
export function Daily({ onClose, onMore }: { onClose: () => void; onMore: () => void }) {
  const [saved] = useState(loadDaily);
  const [results, setResults] = useState<RoundResult[]>(saved.results);
  const [finished, setFinished] = useState(isDailyDone(saved));
  const [songs, setSongs] = useState<Track[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (finished) return;
    let cancelled = false;
    const today = pickDaily(SONGBOOK, saved.key);
    songsByIds(today.map(([id]) => id))
      .then((tracks) => {
        if (cancelled) return;
        const played = new Set(saved.results.map((r) => r.track.id));
        const left = tracks.filter((t) => !played.has(t.id));
        if (left.length + played.size < DAILY_SONGS) throw new Error('Not enough songs');
        setSongs(left);
      })
      .catch(() => !cancelled && setError("Today's songs could not be loaded. Check your internet connection."));
    return () => {
      cancelled = true;
    };
  }, [attempt, finished, saved]);

  if (finished) {
    const points = results.reduce((sum, r) => sum + (r.points.me ?? 0), 0);
    return <Results players={SOLO} scores={{ me: points }} results={results} mode="blink" daily={saved.key} onPlayAgain={onMore} onChangeMusic={onClose} />;
  }

  if (!songs) {
    return (
      <div className="screen">
        <BackButton onClick={onClose} />
        <h1 className="screen-title">🗓️ Daily challenge</h1>
        {error ? (
          <ErrorBox>
            {error}
            <div>
              <button
                className="btn btn--small"
                onClick={() => {
                  setError('');
                  setAttempt((a) => a + 1);
                }}
              >
                Try again
              </button>
            </div>
          </ErrorBox>
        ) : (
          <Spinner label="Getting today's songs…" />
        )}
      </div>
    );
  }

  return (
    <Blink
      players={SOLO}
      level="hard"
      total={DAILY_SONGS}
      pool={songs}
      keepOrder
      previous={saved.results}
      title="Daily"
      resolve={async (t) => t}
      onSong={(result, all) => {
        recordSong(result);
        setResults(all);
        saveDaily({ key: saved.key, results: all });
      }}
      onFinish={() => setFinished(true)}
      onQuit={onClose}
    />
  );
}
