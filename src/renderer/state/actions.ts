// UI actions that span the store and the services: search/resolve, queue, settings, recording, outputs.
import type { DeckId, PickedVideo, Settings, TrackMeta } from '@shared/types';
import { errorMessage, recordingFileName } from '../ui/format';
import { pickedTrack } from './browser';
import { classifyInput } from './input';
import { freeDeck } from './library';
import { ensureDownloaded, loadTrack } from './loader';
import { services } from './services';
import { setDeckError, useApp } from './store';

let queryToken = 0;

/** Searches, or opens a link: one video goes straight to a deck, a playlist is listed in Results. */
export async function runQuery(text: string): Promise<void> {
  const kind = classifyInput(text);
  if (kind === 'empty') return;
  const { ytdj } = services();
  const token = ++queryToken;
  // A link replaces the old rows right away, so it's clear something is happening.
  useApp.setState({ searchBusy: true, searchError: null, tab: 'results', resultsQuery: text.trim(), ...(kind === 'resolve' ? { results: [] } : {}) });
  try {
    const results = kind === 'resolve' ? await ytdj.resolve(text.trim()) : await ytdj.search(text.trim(), 25);
    // Even if something newer was opened meanwhile, a pasted video still gets its deck.
    if (kind === 'resolve' && results.length === 1) placeTrack(results[0]);
    if (token !== queryToken) return;
    useApp.setState({ results, searchBusy: false });
  } catch (e) {
    if (token !== queryToken) return;
    useApp.setState({ searchBusy: false, searchError: errorMessage(e), results: [] });
  }
}

/** Loads into an empty deck. With both decks taken it goes to the queue, never over a loaded track. */
function placeTrack(meta: TrackMeta): void {
  const { decks, deckLoad } = useApp.getState();
  const deck = freeDeck(decks, deckLoad);
  if (deck) {
    void loadTrack(deck, meta);
    return;
  }
  addToQueue(meta);
  useApp.setState({ tab: 'queue' });
}

/** A link dropped on a deck: one video loads there, a playlist is listed in Results. */
export async function openLinkOnDeck(deck: DeckId, link: string): Promise<void> {
  setDeckError(deck, null);
  useApp.setState((s) => ({ openingLink: { ...s.openingLink, [deck]: true } }));
  try {
    const results = await services().ytdj.resolve(link);
    if (results.length === 1) void loadTrack(deck, results[0]);
    else {
      queryToken++; // drop any search still running, so it can't replace this playlist
      useApp.setState({ results, resultsQuery: link, searchBusy: false, searchError: null, tab: 'results' });
    }
  } catch (e) {
    setDeckError(deck, `Couldn't open that link: ${errorMessage(e)}`);
  } finally {
    useApp.setState((s) => ({ openingLink: { ...s.openingLink, [deck]: false } }));
  }
}

export function addToQueue(meta: TrackMeta): void {
  const s = useApp.getState();
  if (s.queue.some((q) => q.id === meta.id)) return;
  useApp.setState({ queue: [...s.queue, meta] });
  // P1: download ahead in the background. Failures show on the row (downloads map), not swallowed.
  if (!s.library[meta.id]) ensureDownloaded(meta).catch(() => {});
}

/** A video picked in the YouTube browser. */
export function pickVideo(video: PickedVideo, target: DeckId | 'queue'): void {
  const meta = pickedTrack(useApp.getState().library, video);
  if (target === 'queue') addToQueue(meta);
  else void loadTrack(target, meta);
}

export function removeFromQueue(id: string): void {
  useApp.setState((s) => ({ queue: s.queue.filter((q) => q.id !== id) }));
}

export function moveInQueue(id: string, dir: -1 | 1): void {
  useApp.setState((s) => {
    const q = [...s.queue];
    const i = q.findIndex((x) => x.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= q.length) return s;
    [q[i], q[j]] = [q[j], q[i]];
    return { queue: q };
  });
}

/** Loads the first queued track into the deck and removes it from the queue. */
export function loadNext(deck: DeckId): void {
  const { queue, library } = useApp.getState();
  const next = queue[0];
  if (!next) return;
  removeFromQueue(next.id);
  void loadTrack(deck, library[next.id] ?? next);
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  const { ytdj } = services();
  try {
    const settings = await ytdj.setSettings(patch);
    useApp.setState({ settings });
  } catch (e) {
    useApp.setState({ engineError: `Saving settings failed: ${errorMessage(e)}` });
  }
}

export async function toggleRecording(): Promise<void> {
  const { engine, ytdj } = services();
  const rec = useApp.getState().recording;
  if (rec.saving) return;
  if (!rec.active) {
    try {
      engine.startRecording();
      useApp.setState({ recording: { active: true, startedAt: performance.now(), saving: false, savedPath: null, error: null } });
    } catch (e) {
      useApp.setState({ recording: { ...rec, error: `Recording failed to start: ${errorMessage(e)}` } });
    }
    return;
  }
  useApp.setState({ recording: { ...rec, active: false, saving: true } });
  try {
    const blob = await engine.stopRecording();
    const path = await ytdj.saveRecording(await blob.arrayBuffer(), recordingFileName(new Date()));
    useApp.setState({ recording: { active: false, startedAt: null, saving: false, savedPath: path, error: null } });
  } catch (e) {
    useApp.setState({ recording: { active: false, startedAt: null, saving: false, savedPath: null, error: `Saving the recording failed: ${errorMessage(e)}` } });
  }
}

export async function refreshOutputs(): Promise<void> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const devices = all
      .filter((d) => d.kind === 'audiooutput')
      .map((d, i) => ({ deviceId: d.deviceId, label: d.label || (d.deviceId === 'default' ? 'System default' : `Output ${i + 1}`) }));
    useApp.setState((s) => ({ outputs: { ...s.outputs, devices } }));
  } catch (e) {
    useApp.setState((s) => ({ outputs: { ...s.outputs, error: `Listing outputs failed: ${errorMessage(e)}` } }));
  }
}

export async function setOutput(which: 'main' | 'cue', deviceId: string | null): Promise<void> {
  const { engine } = services();
  useApp.setState((s) => ({ outputs: { ...s.outputs, error: null } }));
  try {
    if (which === 'main') {
      await engine.setMainOutput(deviceId ?? 'default');
      await updateSettings({ mainOutputDeviceId: deviceId ?? 'default' });
    } else {
      await engine.setCueOutput(deviceId);
      await updateSettings({ cueOutputDeviceId: deviceId });
    }
  } catch (e) {
    useApp.setState((s) => ({ outputs: { ...s.outputs, error: `${which === 'main' ? 'Main' : 'Cue'} output: ${errorMessage(e)}` } }));
  }
}

export async function retryTools(): Promise<void> {
  const { ytdj } = services();
  try {
    useApp.setState({ tool: await ytdj.updateTools(), toolBannerDismissed: false });
  } catch (e) {
    useApp.setState({ engineError: `yt-dlp update failed: ${errorMessage(e)}` });
  }
}
