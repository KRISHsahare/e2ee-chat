import type { Bytes } from '@e2ee-chat/crypto';
import { toWaveform } from './waveform.ts';

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
const SAMPLE_MS = 100;
/** Enough for speech, at about a quarter of a megabyte per minute. */
const BITS_PER_SECOND = 32_000;
export const MAX_RECORDING_MS = 10 * 60_000;

export interface Recording {
  content: Bytes;
  /** In milliseconds, without pauses. */
  duration: number;
  waveform: number[];
}

/** Records the microphone. It is switched off as soon as the recording is stopped or thrown away. */
export class VoiceRecorder {
  readonly #stream: MediaStream;
  readonly #recorder: MediaRecorder;
  readonly #audio = new AudioContext();
  readonly #levels: number[] = [];
  readonly #chunks: Blob[] = [];
  readonly #sampler: ReturnType<typeof setInterval>;
  #elapsed = 0;
  #resumedAt: number | undefined;

  static readonly isSupported = () => 'MediaRecorder' in globalThis && 'mediaDevices' in navigator;

  /** Asks the user for the microphone. Rejects with a DOMException if that is not possible. */
  static async start(onChange: () => void): Promise<VoiceRecorder> {
    const audio = { echoCancellation: true, noiseSuppression: true };
    return new VoiceRecorder(await navigator.mediaDevices.getUserMedia({ audio }), onChange);
  }

  private constructor(stream: MediaStream, onChange: () => void) {
    this.#stream = stream;
    const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    this.#recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      audioBitsPerSecond: BITS_PER_SECOND,
    });
    this.#recorder.addEventListener('dataavailable', ({ data }) => {
      this.#chunks.push(data);
    });
    // Also happens when the microphone is unplugged.
    this.#recorder.addEventListener('stop', () => {
      this.#stopClock();
      onChange();
    });

    const analyser = this.#audio.createAnalyser();
    this.#audio.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    this.#sampler = setInterval(() => {
      if (!this.isRecording) return;
      analyser.getFloatTimeDomainData(samples);
      this.#levels.push(samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0));
      if (this.elapsed >= MAX_RECORDING_MS) this.pause();
      onChange();
    }, SAMPLE_MS);
    this.#recorder.start();
    this.#resumedAt = performance.now();
  }

  get isRecording(): boolean {
    return this.#recorder.state === 'recording';
  }

  /** False once it is full, or the microphone is gone. */
  get canResume(): boolean {
    return this.#recorder.state === 'paused' && this.elapsed < MAX_RECORDING_MS;
  }

  /** In milliseconds. */
  get elapsed(): number {
    const running = this.#resumedAt === undefined ? 0 : performance.now() - this.#resumedAt;
    return this.#elapsed + running;
  }

  /** How loud it was in the last moments, from 0 to 1. */
  recentLevels(count: number): number[] {
    return this.#levels.slice(-count);
  }

  pause(): void {
    if (!this.isRecording) return;
    this.#recorder.pause();
    this.#stopClock();
  }

  resume(): void {
    if (!this.canResume) return;
    this.#recorder.resume();
    this.#resumedAt = performance.now();
  }

  async stop(): Promise<Recording> {
    if (this.#recorder.state !== 'inactive') {
      const stopped = new Promise((resolve) => {
        this.#recorder.addEventListener('stop', resolve, { once: true });
      });
      this.#recorder.stop();
      await stopped;
    }
    this.cancel();
    const content = new Uint8Array(await new Blob(this.#chunks).arrayBuffer());
    const duration = Math.round(this.#elapsed);
    return { content, duration, waveform: toWaveform(this.#levels) };
  }

  /** Switches the microphone off. Safe to call more than once. */
  cancel(): void {
    clearInterval(this.#sampler);
    if (this.#recorder.state !== 'inactive') this.#recorder.stop();
    for (const track of this.#stream.getTracks()) track.stop();
    if (this.#audio.state !== 'closed') void this.#audio.close();
  }

  #stopClock(): void {
    this.#elapsed = this.elapsed;
    this.#resumedAt = undefined;
  }
}
