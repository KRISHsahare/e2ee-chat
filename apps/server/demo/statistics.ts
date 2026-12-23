import { Client } from '../test/client.ts';

/** Registers and logs in many users, a few at a time. */
export async function startClients(address: string, prefix: string, count: number) {
  const clients: Client[] = [];
  while (clients.length < count) {
    const size = Math.min(20, count - clients.length);
    const names = Array.from({ length: size }, (_, i) => `${prefix}_${String(clients.length + i)}`);
    clients.push(...(await Promise.all(names.map((name) => Client.start(address, name)))));
  }
  return clients;
}

export function milliseconds(times: number[]) {
  const sorted = times.toSorted((a, b) => a - b);
  const percentile = (part: number) =>
    `${(sorted[Math.floor(sorted.length * part)] ?? NaN).toFixed(1)} ms`;
  return {
    'half arrive within': percentile(0.5),
    '95 % within': percentile(0.95),
    '99 % within': percentile(0.99),
  };
}
