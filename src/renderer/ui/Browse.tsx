// Browse: YouTube itself, in a native view that main lays over the empty box below the toolbar.
// That view paints above all HTML, so it is hidden whenever something here has to be read or clicked.
import { useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import type { DeckId } from '@shared/types';
import { pickVideo, removeFromQueue } from '../state/actions';
import { browserCommand, placeView, retryBrowser, viewBounds } from '../state/browser';
import { ensureDownloaded, loadTrack } from '../state/loader';
import { services } from '../state/services';
import { setDeckError, useApp } from '../state/store';
import { loadStatus } from './format';
import { DECK_COLOR } from './theme';

const DECKS: DeckId[] = ['A', 'B'];
const deckVar = (d: DeckId) => ({ '--deck': DECK_COLOR[d] }) as CSSProperties;

function NavButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" className="btn-sm" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  );
}

/** What the covered deck header would say while a track loads. */
function DeckStatus({ id }: { id: DeckId }) {
  const load = useApp((s) => s.deckLoad[id]);
  const dl = useApp((s) => (load.meta ? s.downloads[load.meta.id] : undefined));
  const opening = useApp((s) => s.openingLink[id]);
  const status = opening ? 'Opening link…' : loadStatus(load.phase, dl);
  if (!status) return null;
  return (
    <span className="browse-status" style={deckVar(id)} title={opening ? undefined : load.meta?.title}>
      <b>{id}</b> {status}
    </span>
  );
}

function Alert({ where, error, action = 'Retry', onAction }: { where: string; error: string; action?: string; onAction: () => void }) {
  return (
    <div className="browse-alert" role="alert">
      <b>{where}</b>
      <span>{error}</span>
      <button type="button" className="link" onClick={onAction}>
        {action}
      </button>
    </div>
  );
}

/** The covered deck header's errors: a failed load, and the deck's own, such as a sync with no beatgrid. */
function DeckAlerts({ id }: { id: DeckId }) {
  const { meta, phase, error } = useApp((s) => s.deckLoad[id]);
  const deckError = useApp((s) => s.deckErrors[id]);
  return (
    <>
      {deckError && <Alert where={`Deck ${id}`} error={deckError} action="Dismiss" onAction={() => setDeckError(id, null)} />}
      {phase === 'error' && meta && error && <Alert where={`Deck ${id}`} error={error} onAction={() => void loadTrack(id, meta)} />}
    </>
  );
}

function QueueAlerts() {
  const queue = useApp((s) => s.queue);
  const downloads = useApp((s) => s.downloads);
  const failed = useMemo(() => queue.filter((q) => downloads[q.id]?.phase === 'error'), [queue, downloads]);
  return failed.map((m) => (
    // The retry's own failure lands back in the downloads map, so it shows here again.
    <Alert key={m.id} where="Queue" error={`${m.title}: ${downloads[m.id].error}`} onAction={() => void ensureDownloaded(m).catch(() => {})} />
  ));
}

function Toolbar() {
  const b = useApp((s) => s.browser);
  const tall = useApp((s) => s.browseTall);
  const failed = useApp((s) => !!(s.browserShowError ?? s.browser.error));
  const { video } = b;
  const queued = useApp((s) => !!video && s.queue.some((q) => q.id === video.id));
  return (
    <div className={`browse-bar ${b.loading ? 'is-loading' : ''}`} role="toolbar" aria-label="YouTube browser">
      <div className="browse-nav">
        <NavButton label="Back" onClick={() => browserCommand((x) => x.back())} disabled={!b.canGoBack}>
          <path d="M10 3 L5 8 L10 13" />
        </NavButton>
        <NavButton label="Forward" onClick={() => browserCommand((x) => x.forward())} disabled={!b.canGoForward}>
          <path d="M6 3 L11 8 L6 13" />
        </NavButton>
        <NavButton label="Reload" onClick={() => browserCommand((x) => x.reload())}>
          <path d="M13 8 A5 5 0 1 1 11.2 4.2 M11.6 1.6 V4.6 H8.6" />
        </NavButton>
        <NavButton label="YouTube home" onClick={() => browserCommand((x) => x.home())}>
          <path d="M2.5 7.5 L8 2.8 L13.5 7.5 M4 6.6 V13 H12 V6.6" />
        </NavButton>
      </div>
      <div className={`browse-title ${video && !failed ? '' : 'is-empty'}`} title={video?.title}>
        {failed ? "YouTube didn't load" : video ? video.title : b.loading ? 'Loading YouTube…' : 'Open a video, or point at one, to load it'}
      </div>
      {tall && DECKS.map((d) => <DeckStatus key={d} id={d} />)}
      <div className="browse-load" role="group" aria-label="Load the open video">
        {DECKS.map((d) => (
          <button key={d} type="button" className="btn-load" style={deckVar(d)} disabled={!video} onClick={() => pickVideo(video!, d)} title={`Load the open video into deck ${d}`}>
            Load {d}
          </button>
        ))}
        <button
          type="button"
          className={`btn-xs ${queued ? 'is-on' : ''}`}
          disabled={!video}
          onClick={() => (queued ? removeFromQueue(video!.id) : pickVideo(video!, 'queue'))}
          title={queued ? 'Remove the open video from the queue' : 'Add the open video to the queue'}
        >
          {queued ? 'Queued' : 'Queue'}
        </button>
      </div>
      <button
        type="button"
        className={`btn-sm browse-sound ${b.muted ? '' : 'is-on'}`}
        aria-pressed={!b.muted}
        onClick={() => browserCommand((x) => x.setMuted(!b.muted))}
        title={b.muted ? 'Turn on to preview videos. They play over the mix.' : 'Videos play over the mix. Turn off to silence them.'}
      >
        Page sound {b.muted ? 'off' : 'on'}
      </button>
      <button type="button" className="btn-sm browse-size" onClick={() => useApp.setState({ browseTall: !tall })} title={tall ? 'Shrink YouTube and show the decks' : 'Cover the decks with YouTube'}>
        {tall ? 'Show decks' : 'Hide decks'}
      </button>
    </div>
  );
}

export function Browse() {
  const box = useRef<HTMLDivElement>(null);
  const tall = useApp((s) => s.browseTall);
  const error = useApp((s) => s.browserShowError ?? s.browser.error);
  const gateOpen = useApp((s) => s.audioState !== 'running');
  const visible = !error && !gateOpen;

  useLayoutEffect(() => {
    if (!visible) return;
    const el = box.current!;
    const place = () => placeView(viewBounds(el.getBoundingClientRect()));
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener('resize', place);
    place();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
      placeView(null);
    };
  }, [visible]);

  return (
    <div className="browse">
      <Toolbar />
      <div className="browse-alerts">
        {tall && DECKS.map((d) => <DeckAlerts key={d} id={d} />)}
        <QueueAlerts />
      </div>
      <div ref={box} className="browse-view">
        {error ? (
          <div className="browse-error" role="alert">
            <b>YouTube didn't load.</b>
            <pre>{error}</pre>
            <button type="button" className="btn-sm" onClick={retryBrowser}>
              Retry
            </button>
          </div>
        ) : (
          services().mock && <div className="lib-empty">The YouTube browser only runs in the app.</div>
        )}
      </div>
    </div>
  );
}
