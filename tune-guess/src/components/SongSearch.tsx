import { useId, useMemo, useState, type RefObject } from 'react';
import { filterSuggestions, type Guess, type Suggestion } from '../lib/blink';

/** Text box with song suggestions. Enter picks the highlighted song, Enter again (or "Guess") sends it. */
export function SongSearch({
  songs,
  exclude,
  value,
  onChange,
  onSubmit,
  inputRef,
}: {
  songs: readonly Suggestion[];
  exclude: ReadonlySet<string>;
  value: Guess;
  onChange: (g: Guess) => void;
  onSubmit: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const picked = value.artist !== undefined;
  const matches = useMemo(
    () => (picked ? [] : filterSuggestions(songs.filter((s) => !exclude.has(s.key)), value.title)),
    [songs, exclude, value.title, picked],
  );
  const showList = open && matches.length > 0;

  function pick(s: Suggestion) {
    onChange({ title: s.title, artist: s.artist });
    setOpen(false);
    inputRef.current?.focus();
  }

  return (
    <div className="search">
      <input
        ref={inputRef}
        className="input input--big"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList ? `${listId}-${active}` : undefined}
        aria-label="Your guess"
        placeholder="Type a song or artist…"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        value={picked ? `${value.title} – ${value.artist}` : value.title}
        onChange={(e) => {
          // Editing a picked song starts a new search instead of changing its label.
          onChange({ title: picked ? '' : e.target.value });
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (showList && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
          } else if (e.key === 'Escape') {
            setOpen(false);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (showList) pick(matches[Math.min(active, matches.length - 1)]);
            else onSubmit();
          }
        }}
      />
      {showList && (
        <ul className="search__list" id={listId} role="listbox">
          {matches.map((s, i) => (
            <li
              key={s.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'on' : ''}
              // Mouse down would take focus from the input and close the list before the click arrives.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(s)}
              onMouseEnter={() => setActive(i)}
            >
              <strong>{s.title}</strong>
              <small>{s.artist}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
