// Library: one input (search, or resolve a URL / playlist), tabs for Results / Collection / Queue / Browse.
// Key cells light up when the track mixes with the playing deck's effective key.
import { forwardRef, useEffect, useMemo, useState, type CSSProperties, type RefObject } from 'react';
import type { CachedTrack, DeckId, TrackMeta } from '@shared/types';
import { addToQueue, loadNext, moveInQueue, removeFromQueue, runQuery } from '../state/actions';
import { classifyInput } from '../state/input';
import { referenceDeck, sortTracks, type SortKey } from '../state/library';
import { loadTrack } from '../state/loader';
import { camelotColor, camelotCompat, camelotInk, keyName } from '../state/music';
import { useApp, type LibraryTab } from '../state/store';
import { Browse } from './Browse';
import { startTrackDrag } from './dnd';
import { formatBpm, formatDuration } from './format';
import { DECK_COLOR } from './theme';

function useReference() {
  const ref = useApp((s) => referenceDeck(s.decks, s.mixer.crossfader));
  const key = useApp((s) => (ref ? (s.decks[ref].effectiveKey?.camelot ?? null) : null));
  return { ref, key };
}

interface RowProps {
  meta: TrackMeta;
  cached: CachedTrack | undefined;
  refKey: string | null;
  inQueue?: { index: number; count: number };
}

function Row({ meta, cached, refKey, inQueue }: RowProps) {
  const dl = useApp((s) => s.downloads[meta.id]);
  const deckA = useApp((s) => s.deckLoad.A.meta?.id === meta.id);
  const deckB = useApp((s) => s.deckLoad.B.meta?.id === meta.id);
  const queued = useApp((s) => s.queue.some((q) => q.id === meta.id));
  const key = cached?.analysis?.key ?? null;
  const compat = camelotCompat(key?.camelot, refKey);
  const keyStyle = key ? ({ '--key': camelotColor(key.camelot), '--key-ink': camelotInk(key.camelot) } as CSSProperties) : undefined;
  const busy = dl && (dl.phase === 'queued' || dl.phase === 'downloading');
  const load = (deck: DeckId) => void loadTrack(deck, meta);

  return (
    <div className={`row ${compat ? `is-${compat}` : ''}`} draggable onDragStart={(e) => startTrackDrag(e, meta)} onDoubleClick={() => load('A')} role="row">
      <div className="c-art" role="cell" style={meta.thumbnailUrl ? { backgroundImage: `url("${meta.thumbnailUrl}")` } : undefined} />
      <div className="c-title" role="cell" title={meta.title}>
        {(deckA || deckB) && (
          <span className="on-deck">
            {deckA && <i style={{ background: DECK_COLOR.A }}>A</i>}
            {deckB && <i style={{ background: DECK_COLOR.B }}>B</i>}
          </span>
        )}
        {meta.title}
      </div>
      <div className="c-channel" role="cell" title={meta.channel}>
        {meta.channel}
      </div>
      <div className="c-num" role="cell">
        {formatDuration(meta.durationSec)}
      </div>
      <div className="c-num" role="cell">
        {formatBpm(cached?.analysis?.bpm)}
      </div>
      <div className="c-key" role="cell">
        {key ? (
          <span className={`keychip ${compat ? 'is-match' : ''}`} style={keyStyle} title={compat ? `${compat === 'same' ? 'Same key as' : 'Mixes with'} ${refKey}` : keyName(key)}>
            {key.camelot}
            <small>{keyName(key)}</small>
          </span>
        ) : (
          <span className="dim">—</span>
        )}
      </div>
      <div className="c-state" role="cell">
        {dl?.phase === 'error' ? (
          <span className="row-err" title={dl.error}>
            {dl.error}
          </span>
        ) : busy ? (
          <span className="progress" title={`${Math.round(dl.percent)}%`}>
            <i style={{ width: `${dl.percent}%` }} />
          </span>
        ) : cached ? (
          <span className="dim" title="Downloaded">
            Saved
          </span>
        ) : null}
      </div>
      <div className="c-actions" role="cell">
        {inQueue ? (
          <>
            <button type="button" className="btn-xs" onClick={() => moveInQueue(meta.id, -1)} disabled={inQueue.index === 0} aria-label="Move up">
              ↑
            </button>
            <button type="button" className="btn-xs" onClick={() => moveInQueue(meta.id, 1)} disabled={inQueue.index === inQueue.count - 1} aria-label="Move down">
              ↓
            </button>
            <button type="button" className="btn-xs" onClick={() => removeFromQueue(meta.id)} aria-label="Remove from queue">
              ×
            </button>
          </>
        ) : (
          <button type="button" className={`btn-xs ${queued ? 'is-on' : ''}`} onClick={() => (queued ? removeFromQueue(meta.id) : addToQueue(meta))} title={queued ? 'Remove from queue' : 'Add to queue'}>
            {queued ? 'Queued' : 'Queue'}
          </button>
        )}
        <button type="button" className="btn-load" style={{ '--deck': DECK_COLOR.A } as CSSProperties} onClick={() => load('A')} title="Load into deck A">
          A
        </button>
        <button type="button" className="btn-load" style={{ '--deck': DECK_COLOR.B } as CSSProperties} onClick={() => load('B')} title="Load into deck B">
          B
        </button>
      </div>
    </div>
  );
}

const SORTS: [SortKey, string][] = [
  ['added', 'Added'],
  ['title', 'Title'],
  ['bpm', 'BPM'],
  ['key', 'Key'],
];

export const Library = forwardRef<HTMLInputElement>(function Library(_props, inputRef) {
  const [text, setText] = useState('');
  const tab = useApp((s) => s.tab);
  const results = useApp((s) => s.results);
  const resultsQuery = useApp((s) => s.resultsQuery);
  const busy = useApp((s) => s.searchBusy);
  const searchError = useApp((s) => s.searchError);
  const library = useApp((s) => s.library);
  const queue = useApp((s) => s.queue);
  const sort = useApp((s) => s.sort);
  const toolReady = useApp((s) => !!s.tool?.ready);
  const { ref, key: refKey } = useReference();
  const kind = classifyInput(text);
  const collection = useMemo(() => sortTracks(Object.values(library), sort.key, sort.dir), [library, sort]);

  const submit = (value: string) => {
    void runQuery(value);
    // An opened link is done with; clear it so the next one can be pasted.
    if (classifyInput(value) === 'resolve') setText('');
  };

  // ⌘V works anywhere: a link opens right away, other text lands in the search box.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const box = (inputRef as RefObject<HTMLInputElement | null>).current;
      const pasted = e.clipboardData?.getData('text/plain').trim();
      if (!pasted) return;
      if (classifyInput(pasted) === 'resolve') {
        e.preventDefault();
        submit(pasted);
        return;
      }
      if (e.target === box) return; // ordinary text paste
      e.preventDefault();
      setText(pasted);
      box?.focus();
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [inputRef]);

  const setTab = (t: LibraryTab) => useApp.setState({ tab: t });
  const setSort = (key: SortKey) => useApp.setState((s) => ({ sort: { key, dir: s.sort.key === key && s.sort.dir === 'desc' ? 'asc' : key === 'title' && s.sort.key !== key ? 'asc' : 'desc' } }));

  let body;
  if (tab === 'results') {
    if (searchError) body = <div className="lib-empty is-error">{searchError}</div>;
    else if (busy && results.length === 0) body = <div className="lib-empty">{classifyInput(resultsQuery) === 'resolve' ? 'Opening link…' : 'Searching YouTube…'}</div>;
    else if (results.length === 0) body = <div className="lib-empty">Paste a YouTube link anywhere (⌘V) to put it on a deck, or type a search and press Return.</div>;
    else body = results.map((m) => <Row key={m.id} meta={m} cached={library[m.id]} refKey={refKey} />);
  } else if (tab === 'collection') {
    body = collection.length ? collection.map((t) => <Row key={t.id} meta={t} cached={t} refKey={refKey} />) : <div className="lib-empty">Tracks you load are kept here, with their BPM, key and cues.</div>;
  } else if (tab === 'queue') {
    body = queue.length ? queue.map((m, i) => <Row key={m.id} meta={library[m.id] ?? m} cached={library[m.id]} refKey={refKey} inQueue={{ index: i, count: queue.length }} />) : <div className="lib-empty">Queue tracks from Results, Collection or Browse. They download in the background.</div>;
  }

  return (
    <section className="library" aria-label="Library">
      <div className="lib-bar">
        <form
          className={`search ${busy ? 'is-busy' : ''}`}
          onSubmit={(e) => {
            e.preventDefault();
            submit(text);
          }}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <circle cx="6.5" cy="6.5" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <path d="M10.5 10.5 L15 15" stroke="currentColor" strokeWidth="1.6" />
          </svg>
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') e.currentTarget.blur();
            }}
            placeholder={toolReady ? 'Search YouTube, or paste a link or playlist' : 'yt-dlp is not ready'}
            aria-label="Search YouTube or paste a link"
            spellCheck={false}
          />
          {kind === 'empty' ? (
            <span className="search-mode">/</span>
          ) : (
            <button type="submit" className={`search-mode mode-${kind}`}>
              {kind === 'resolve' ? 'Open link' : 'Search'}
            </button>
          )}
        </form>
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'results'} onClick={() => setTab('results')}>
            Results <span>{results.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'collection'} onClick={() => setTab('collection')}>
            Collection <span>{Object.keys(library).length}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'queue'} onClick={() => setTab('queue')}>
            Queue <span>{queue.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'browse'} onClick={() => setTab('browse')}>
            Browse
          </button>
        </div>
        {tab === 'collection' && (
          <div className="seg sorts" role="group" aria-label="Sort collection">
            {SORTS.map(([k, label]) => (
              <button key={k} type="button" className={sort.key === k ? 'is-on' : ''} onClick={() => setSort(k)}>
                {label}
                {sort.key === k ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
              </button>
            ))}
          </div>
        )}
        {tab === 'queue' && (
          <div className="queue-next">
            <span>Load next into</span>
            {(['A', 'B'] as const).map((d) => (
              <button key={d} type="button" className="btn-load" style={{ '--deck': DECK_COLOR[d] } as CSSProperties} disabled={!queue.length} onClick={() => loadNext(d)}>
                {d}
              </button>
            ))}
          </div>
        )}
        {tab === 'results' && resultsQuery && <span className="lib-query">“{resultsQuery}”</span>}
        {tab !== 'browse' && (
          <div className="keymatch" title="Keys that mix with the playing deck are highlighted">
            {ref && refKey ? (
              <>
                <span>Key match</span>
                <i style={{ background: DECK_COLOR[ref] }}>{ref}</i>
                <b style={{ background: camelotColor(refKey), color: camelotInk(refKey) }}>{refKey}</b>
              </>
            ) : (
              <span className="dim">Key match shows when a deck plays</span>
            )}
          </div>
        )}
      </div>
      {tab === 'browse' ? (
        <Browse />
      ) : (
        <>
          <div className="lib-head" role="row">
            <span />
            <span>Title</span>
            <span>Channel</span>
            <span className="r">Time</span>
            <span className="r">BPM</span>
            <span>Key</span>
            <span />
            <span />
          </div>
          <div className="lib-list" role="table">
            {body}
          </div>
        </>
      )}
    </section>
  );
});
