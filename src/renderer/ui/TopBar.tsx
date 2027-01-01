// Top bar: wordmark, view switch, master meter + limiter lamp, REC, output devices, yt-dlp status.
import { useRef } from 'react';
import type { View } from '@shared/types';
import { retryTools, setOutput, toggleRecording, updateSettings } from '../state/actions';
import { services } from '../state/services';
import { useApp } from '../state/store';
import { formatTime } from './format';
import { useFrame } from './frame';
import { Meter } from './Meter';

const VIEWS: [View, string, string][] = [
  ['essentials', 'Essentials', 'Play, match, pitch, speed and volume'],
  ['pro', 'Pro', 'Every control'],
];

function ViewSwitch() {
  const view = useApp((s) => s.settings.view);
  return (
    <div className="seg views" role="radiogroup" aria-label="View">
      {VIEWS.map(([v, label, title]) => (
        <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'is-on' : ''} onClick={() => void updateSettings({ view: v })} title={title}>
          {label}
        </button>
      ))}
    </div>
  );
}

function MasterMeter() {
  const lamp = useRef<HTMLSpanElement>(null);
  const hold = useRef(0);
  const { mixer } = services().engine;
  useFrame((now) => {
    const { limiting } = mixer.getMasterLevel();
    if (limiting) hold.current = now;
    lamp.current?.classList.toggle('is-on', now - hold.current < 250);
  });
  return (
    <div className="master" title="Master output level (pre-limiter)">
      <span className="tb-label">Master</span>
      <Meter read={() => mixer.getMasterLevel().peak} orientation="horizontal" className="master-meter" segments={32} />
      <span ref={lamp} className="limit-lamp pro-only">
        Limit
      </span>
    </div>
  );
}

function Recorder() {
  const rec = useApp((s) => s.recording);
  const clock = useRef<HTMLSpanElement>(null);
  useFrame((now) => {
    const st = useApp.getState().recording;
    if (clock.current && st.active && st.startedAt != null) clock.current.textContent = formatTime((now - st.startedAt) / 1000);
  });
  return (
    <div className="rec">
      <button type="button" className={`btn-rec ${rec.active ? 'is-on' : ''}`} aria-pressed={rec.active} onClick={() => void toggleRecording()} disabled={rec.saving} title="Record the master output">
        <i />
        {rec.saving ? 'Saving' : 'Rec'}
      </button>
      {rec.active && (
        <span ref={clock} className="rec-time">
          0:00
        </span>
      )}
      {!rec.active && rec.savedPath && (
        <span className="rec-saved" title={rec.savedPath}>
          Saved.{' '}
          <button type="button" className="link" onClick={() => void services().ytdj.revealInFinder(rec.savedPath!)}>
            Reveal in Finder
          </button>
        </span>
      )}
      {rec.error && (
        <span className="tb-error" title={rec.error}>
          {rec.error}
        </span>
      )}
    </div>
  );
}

function Outputs() {
  const outputs = useApp((s) => s.outputs);
  const settings = useApp((s) => s.settings);
  return (
    <div className="outputs">
      <label>
        <span className="tb-label">Out</span>
        <select value={settings.mainOutputDeviceId || 'default'} onChange={(e) => void setOutput('main', e.target.value)} aria-label="Main output device">
          {outputs.devices.length === 0 && <option value="default">System default</option>}
          {outputs.devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      <label className="pro-only">
        <span className="tb-label">Cue</span>
        <select value={settings.cueOutputDeviceId ?? ''} onChange={(e) => void setOutput('cue', e.target.value || null)} aria-label="Headphone cue output device">
          <option value="">Off</option>
          {outputs.devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      {outputs.error && (
        <span className="tb-error" title={outputs.error}>
          {outputs.error}
        </span>
      )}
    </div>
  );
}

function ToolState() {
  const tool = useApp((s) => s.tool);
  if (!tool) return <span className="tool">Checking yt-dlp…</span>;
  if (tool.ytdlp.updating)
    return (
      <span className="tool is-busy">
        <i className="dot" /> Updating yt-dlp…
      </span>
    );
  if (!tool.ready || tool.error)
    return (
      <span className="tool is-bad" title={tool.error ?? ''}>
        <i className="dot" /> yt-dlp error
        <button type="button" className="link" onClick={() => void retryTools()}>
          Retry
        </button>
      </span>
    );
  return (
    <span className="tool is-ok pro-only" title={`${tool.ytdlp.path ?? ''}\n${tool.jsRuntime.name ?? ''} ${tool.jsRuntime.version ?? ''}`}>
      <i className="dot" /> yt-dlp {tool.ytdlp.version}
      {tool.jsRuntime.name && <span className="tool-rt">{tool.jsRuntime.name}</span>}
    </span>
  );
}

export function TopBar() {
  const mock = services().mock;
  return (
    <header className="topbar">
      <div className="brand">
        <svg viewBox="0 0 28 20" width="26" height="18" aria-hidden>
          <path d="M1 10 Q4.5 1 8 10 T15 10 T22 10 T27 10" fill="none" stroke="var(--a)" strokeWidth="2" />
          <path d="M1 13 Q5.5 5 10 13 T19 13 T27 13" fill="none" stroke="var(--b)" strokeWidth="2" opacity=".85" />
        </svg>
        <span className="brand-name">YouTube DJ</span>
        {mock && <span className="mock-tag">Mock engine</span>}
      </div>
      <ViewSwitch />
      <MasterMeter />
      <Recorder />
      <Outputs />
      <ToolState />
    </header>
  );
}

/** Full yt-dlp error text, verbatim, below the bar until dismissed. */
export function ToolBanner() {
  const tool = useApp((s) => s.tool);
  const dismissed = useApp((s) => s.toolBannerDismissed);
  const engineError = useApp((s) => s.engineError);
  if (engineError)
    return (
      <div className="banner" role="alert">
        <pre>{engineError}</pre>
        <button type="button" aria-label="Dismiss" onClick={() => useApp.setState({ engineError: null })}>
          ×
        </button>
      </div>
    );
  if (!tool?.error || dismissed) return null;
  return (
    <div className="banner" role="alert">
      <b>yt-dlp can't run, so search and downloads are off.</b>
      <pre>{tool.error}</pre>
      <button type="button" className="link" onClick={() => void retryTools()}>
        Update and retry
      </button>
      <button type="button" aria-label="Dismiss" onClick={() => useApp.setState({ toolBannerDismissed: true })}>
        ×
      </button>
    </div>
  );
}
