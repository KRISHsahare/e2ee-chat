import { WAVEFORM_MAX } from '../client/content.ts';

/** How many bars a voice message has. */
const BARS = 48;

/** Turns the measured levels, from 0 to 1, into bars. The loudest one is always full. */
export function toWaveform(levels: readonly number[]): number[] {
  if (levels.length === 0) return [];
  const count = Math.min(BARS, levels.length);
  const loudest = Math.max(...levels, 0.01);
  return Array.from({ length: count }, (_, index) => {
    const from = Math.floor((index * levels.length) / count);
    const to = Math.floor(((index + 1) * levels.length) / count);
    return Math.round((Math.max(...levels.slice(from, to)) / loudest) * WAVEFORM_MAX);
  });
}
