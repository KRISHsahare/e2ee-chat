import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Log } from './log.ts';

/**
 * Numbers for whoever runs the server, in the text format of Prometheus. Labels only ever hold
 * fixed words from this code: no names, no addresses, and nothing about a single user.
 */
export class Metrics {
  readonly #events = new Map<string, number>();
  readonly #responses = new Map<string, number>();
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

  /** The delay is the longest since the last call, because the average hides a short stop. */
  render(gauges: Record<string, number>): string {
    const delay = this.#loopDelay.max / 1e9;
    this.#loopDelay.reset();
    const all = { ...gauges, event_loop_delay_max_seconds: delay };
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
