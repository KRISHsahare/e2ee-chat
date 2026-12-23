export type LogFields = Record<string, string | number>;
export type Log = (event: string, fields?: LogFields) => void;

/**
 * Writes one JSON line per event. Fields are chosen by hand at each call. Never pass request
 * bodies, payloads, tokens, or who is talking to whom.
 */
export const consoleLog: Log = (event, fields = {}) => {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
};
