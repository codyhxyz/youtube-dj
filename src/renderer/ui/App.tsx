import { useRef, useState } from 'react';
import { services } from '../state/services';
import { useApp } from '../state/store';
import { DeckPanel } from './DeckPanel';
import { EssentialsMixer } from './Essentials';
import { errorMessage } from './format';
import { useKeyboard } from './keyboard';
import { Library } from './Library';
import { Mixer } from './Mixer';
import { ToolBanner, TopBar } from './TopBar';
import { Waveforms } from './Waveforms';

/** Chromium starts an AudioContext suspended until a user gesture. Say so instead of playing silence. */
function AudioGate() {
  const state = useApp((s) => s.audioState);
  const [error, setError] = useState<string | null>(null);
  if (state === 'running') return null;
  const closed = state === 'closed';
  return (
    <div className="gate" role="dialog" aria-modal="true" aria-label="Start audio">
      <button
        type="button"
        className="gate-btn"
        autoFocus
        disabled={closed}
        onClick={() => {
          services()
            .engine.context.resume()
            .then(() => useApp.setState({ audioState: services().engine.context.state }))
            .catch((e) => setError(errorMessage(e)));
        }}
      >
        <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden>
          <path d="M7 4 L19 12 L7 20 Z" fill="currentColor" />
        </svg>
        {closed ? 'Audio stopped' : 'Click to start audio'}
      </button>
      <p>{closed ? 'The audio engine closed. Restart the app.' : 'macOS needs one click before the app can make sound.'}</p>
      {error && <p className="gate-err">{error}</p>}
    </div>
  );
}

export function App() {
  const search = useRef<HTMLInputElement>(null);
  const browsing = useApp((s) => s.tab === 'browse');
  const tall = useApp((s) => s.tab === 'browse' && s.browseTall);
  useKeyboard(search);
  const view = useApp((s) => s.settings.view);
  return (
    <div className={`app view-${view} ${browsing ? 'is-browsing' : ''} ${tall ? 'is-tall' : ''}`}>
      <TopBar />
      <ToolBanner />
      <Waveforms />
      <main className="stage">
        <DeckPanel id="A" />
        {view === 'pro' ? <Mixer /> : <EssentialsMixer />}
        <DeckPanel id="B" />
      </main>
      <Library ref={search} />
      <AudioGate />
    </div>
  );
}

export function BootScreen({ message, error }: { message: string; error?: boolean }) {
  return (
    <div className={`boot ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'}>
      <div className="brand-name">YouTube DJ</div>
      {error ? <pre>{message}</pre> : <p>{message}</p>}
    </div>
  );
}
