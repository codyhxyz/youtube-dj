// Connects the services to the store: engine subscriptions, IPC events, settings, library, test hooks.
import type { DeckId } from '@shared/types';
import { errorMessage } from '../ui/format';
import { pickVideo, refreshOutputs } from './actions';
import { watchDeckPersistence } from './loader';
import { services } from './services';
import { setDeckError, useApp } from './store';

const DECKS: DeckId[] = ['A', 'B'];

export async function bindServices(): Promise<void> {
  const { engine, ytdj, installTestHooks } = services();

  useApp.setState({
    decks: { A: engine.decks.A.getState(), B: engine.decks.B.getState() },
    mixer: engine.mixer.getState(),
    audioState: engine.context.state,
  });
  for (const d of DECKS) {
    engine.decks[d].subscribe((s) => useApp.setState((st) => ({ decks: { ...st.decks, [d]: s } })));
    watchDeckPersistence(d);
  }
  engine.mixer.subscribe((m) => useApp.setState({ mixer: m }));
  engine.onError((deck, message) => {
    if (deck) setDeckError(deck, message);
    else useApp.setState({ engineError: message });
  });
  engine.context.addEventListener('statechange', () => useApp.setState({ audioState: engine.context.state }));

  ytdj.onDownloadProgress((p) => useApp.setState((s) => ({ downloads: { ...s.downloads, [p.id]: p } })));
  ytdj.onToolStatus((tool) => useApp.setState({ tool, toolBannerDismissed: false }));
  ytdj.browser.onState((browser) => useApp.setState({ browser }));
  ytdj.browser.onPick(({ target, ...video }) => pickVideo(video, target));

  const [settings, library, tool, browser] = await Promise.all([ytdj.getSettings(), ytdj.listLibrary(), ytdj.toolStatus(), ytdj.browser.getState()]);
  useApp.setState({ settings, tool, browser, library: Object.fromEntries(library.map((t) => [t.id, t])) });

  for (const d of DECKS) {
    engine.decks[d].setTempoRange(settings.tempoRange);
    engine.decks[d].setKeyLock(settings.keyLockDefault);
    engine.decks[d].setQuantize(settings.quantize);
  }
  engine.mixer.setCurve(settings.crossfaderCurve);

  const outputErrors: string[] = [];
  if (settings.mainOutputDeviceId && settings.mainOutputDeviceId !== 'default') {
    await engine.setMainOutput(settings.mainOutputDeviceId).catch((e) => outputErrors.push(`Main output: ${errorMessage(e)}`));
  }
  if (settings.cueOutputDeviceId) {
    await engine.setCueOutput(settings.cueOutputDeviceId).catch((e) => outputErrors.push(`Cue output: ${errorMessage(e)}`));
  }
  if (outputErrors.length) useApp.setState((s) => ({ outputs: { ...s.outputs, error: outputErrors.join(' · ') } }));

  void refreshOutputs();
  navigator.mediaDevices?.addEventListener('devicechange', () => void refreshOutputs());

  if (installTestHooks) installTestHooks(engine);
}
