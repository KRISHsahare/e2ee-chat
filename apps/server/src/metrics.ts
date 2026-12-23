import { monitorEventLoopDelay } from 'node:perf_hooks';
import { performance } from 'node:perf_hooks';
import type { Log } from './log.ts';

/** In seconds. Prometheus counts for each how many were at most that slow. */
const BUCKETS = [0.005, 0.025, 0.1, 0.5, 2.5];
type Timed = 'http_request' | 'message';

/**
 * Numbers for whoever runs the server, in the text format of Prometheus. Labels only ever hold
 * fixed words from this code: no names, no addresses, and nothing about a single user.
 */
export class Metrics {
  readonly #events = new Map<string, number>();
  readonly #responses = new Map<string, number>();
  readonly #times: Record<Timed, { counts: number[]; count: number; sum: number }> = {
    http_request: { counts: BUCKETS.map(() => 0), count: 0, sum: 0 },
    message: { counts: BUCKETS.map(() => 0), count: 0, sum: 0 },
  };
  readonly #loopDelay = monitorEventLoopDelay({ resolution: 20 });

  constructor() {
    this.#loopDelay.enable();
  }

  /** Counts each logged event by its name. The fields are left out. */
  countEvents(log: Log): Log {
    return (event, fields) => {
      add(this.#events, event);
      log(event, fields);
    };
  }

  countResponse(status: number): void {
    add(this.#responses, `${String(Math.floor(status / 100))}xx`);
  }

  /** Records how long something took, from a time of performance.now() until now. */
  countTime(what: Timed, start: number): void {
    const seconds = (performance.now() - start) / 1000;
    const times = this.#times[what];
    times.count += 1;
    times.sum += seconds;
    BUCKETS.forEach((limit, index) => {
      if (seconds <= limit) times.counts[index] = (times.counts[index] ?? 0) + 1;
    });
  }

  /** The delay is the longest since the last call, because the average hides a short stop. */
  render(gauges: Record<string, number>): string {
    const delay = this.#loopDelay.max / 1e9;
    this.#loopDelay.reset();
    const start = (performance.timeOrigin / 1000).toFixed(0);
    const all = { ...gauges, event_loop_delay_max_seconds: delay, start_time_seconds: start };
    const { rss } = process.memoryUsage();
    return [
      ...Object.entries({ ...all, memory_bytes: rss }).flatMap(([name, value]) => [
        `# TYPE chat_${name} gauge`,
        `chat_${name} ${String(value)}`,
      ]),
      '# TYPE chat_events_total counter',
      ...lines('chat_events_total', 'event', this.#events),
      '# TYPE chat_http_responses_total counter',
      ...lines('chat_http_responses_total', 'status', this.#responses),
      ...Object.entries(this.#times).flatMap(([what, { counts, count, sum }]) => [
        `# TYPE chat_${what}_seconds histogram`,
        ...BUCKETS.map(
          (limit, index) =>
            `chat_${what}_seconds_bucket{le="${String(limit)}"} ${String(counts[index])}`,
        ),
        `chat_${what}_seconds_bucket{le="+Inf"} ${String(count)}`,
        `chat_${what}_seconds_sum ${String(sum)}`,
        `chat_${what}_seconds_count ${String(count)}`,
      ]),
      '',
    ].join('\n');
  }

  stop(): void {
    this.#loopDelay.disable();
  }
}

function add(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

const lines = (name: string, label: string, counts: Map<string, number>) =>
  Array.from(counts, ([key, count]) => `${name}{${label}="${key}"} ${String(count)}`);
