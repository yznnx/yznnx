/**
 * Plays exact slices of a song preview. A normal <audio> element can't stop after 0.1 seconds
 * reliably, so the preview is decoded first and played with the Web Audio API.
 * If a browser can't decode it, an <audio> element takes over (a little less exact).
 */
import type { Track } from '../types';
import { audibleStart, loudestMoment } from './blink';

export interface Clip {
  /** Where the music starts (silence skipped), in seconds. */
  start: number;
  /** A second, louder place in the song for the "another moment" hint. */
  other: number | null;
  duration: number;
  samples: Float32Array | null;
  rate: number;
  buffer: AudioBuffer | null;
  url: string;
}

/** Longest clip in any ladder: there must be this much music left after a starting point. */
const LONGEST = 18;

class ClipPlayer {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private element: HTMLAudioElement | null = null;
  private volume = 0.9;
  private cache = new Map<string, Promise<Clip>>();
  private token = 0;
  private startedAt = 0;

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.ctx.destination);
      // iPhones mute web audio when the ring switch is off, unless the page says it plays media.
      const session = (navigator as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
    }
    return this.ctx;
  }

  /** Downloads and prepares a song. Fails if it can't be played at all. */
  load(track: Track): Promise<Clip> {
    const url = track.previewUrl;
    if (!url) return Promise.reject(new Error('No preview available for this song.'));
    let clip = this.cache.get(url);
    if (!clip) {
      clip = this.decode(url).catch(() => this.loadElement(url));
      clip.catch(() => this.cache.delete(url));
      this.cache.set(url, clip);
      // Decoded audio is big: keep the current song and the next few only.
      while (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value!);
    }
    return clip;
  }

  private async decode(url: string): Promise<Clip> {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Preview not available (${res.status})`);
    const buffer = await this.context().decodeAudioData(await res.arrayBuffer());
    const samples = buffer.getChannelData(0);
    const rate = buffer.sampleRate;
    const start = audibleStart(samples, rate);
    return {
      start,
      other: loudestMoment(samples, rate, start + 4, buffer.duration - LONGEST),
      duration: buffer.duration,
      samples,
      rate,
      buffer,
      url,
    };
  }

  private loadElement(url: string): Promise<Clip> {
    return new Promise((resolve, reject) => {
      const probe = new Audio();
      const timer = setTimeout(() => reject(new Error('This song took too long to load.')), 12_000);
      probe.preload = 'auto';
      probe.oncanplay = () => {
        clearTimeout(timer);
        resolve({ start: 0, other: probe.duration > LONGEST + 5 ? 8 : null, duration: probe.duration || 30, samples: null, rate: 0, buffer: null, url });
      };
      probe.onerror = () => {
        clearTimeout(timer);
        reject(new Error('This song could not be loaded.'));
      };
      probe.src = url;
    });
  }

  /** Plays `seconds` of the clip. Call from a click or key press. Resolves true when it ended by itself. */
  async play(clip: Clip, from: number, seconds: number): Promise<boolean> {
    this.stop();
    const token = ++this.token;
    const length = Math.min(seconds, clip.duration - from);
    if (!clip.buffer) return this.playElement(clip, from, length, token);

    const ctx = this.context();
    if (ctx.state !== 'running') await ctx.resume();
    if (token !== this.token) return false;
    const source = ctx.createBufferSource();
    source.buffer = clip.buffer;
    // Tiny fades stop the clicks you'd hear when cutting music mid-wave.
    const fade = ctx.createGain();
    const at = ctx.currentTime + 0.03;
    fade.gain.setValueAtTime(0, at);
    fade.gain.linearRampToValueAtTime(1, at + 0.004);
    fade.gain.setValueAtTime(1, at + length - 0.006);
    fade.gain.linearRampToValueAtTime(0, at + length);
    source.connect(fade).connect(this.gain!);
    this.source = source;
    this.startedAt = performance.now() + 30;
    return new Promise((resolve) => {
      source.onended = () => {
        if (this.source === source) this.source = null;
        resolve(token === this.token);
      };
      source.start(at, from, length);
    });
  }

  private async playElement(clip: Clip, from: number, length: number, token: number): Promise<boolean> {
    const el = (this.element ??= new Audio());
    if (el.src !== clip.url) el.src = clip.url;
    el.volume = this.volume;
    el.currentTime = from;
    await el.play();
    if (token !== this.token) return false;
    this.startedAt = performance.now();
    return new Promise((resolve) => {
      const check = () => {
        if (token !== this.token) return resolve(false);
        if (el.ended || el.currentTime - from >= length) {
          el.pause();
          return resolve(true);
        }
        setTimeout(check, 10);
      };
      check();
    });
  }

  /** Seconds since the current clip started. */
  elapsed(): number {
    return Math.max(0, (performance.now() - this.startedAt) / 1000);
  }

  stop(): void {
    this.token++;
    this.source?.stop();
    this.source = null;
    this.element?.pause();
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.gain) this.gain.gain.value = volume;
    if (this.element) this.element.volume = volume;
  }
}

export const clipPlayer = new ClipPlayer();
