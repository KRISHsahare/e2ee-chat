export type LogFields = Record<string, string | number>;
export type Log = (event: string, fields?: LogFields) => void;

/**
 * Writes one JSON line per event. Fields are chosen by hand at each call. Never pass request
 * bodies, payloads, tokens, or who is talking to whom.
 */
export const consoleLog: Log = (event, fields = {}) => {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
};

/**
 * What may be logged about an error: its kind, and the place in our code. Not the message, because
 * it can quote what a user sent.
 */
export function errorFields(error: unknown): LogFields {
  if (!(error instanceof Error)) return { error: '?' };
  const { name, message, stack = '' } = error;
  // The stack starts with the message, which could contain lines that look like places.
  const places = stack.slice(stack.lastIndexOf(message) + message.length).split('\n');
  const own = places.find((line) => /^\s+at /.test(line) && !/node:|node_modules/.test(line));
  const at = own && /([\w.-]+:\d+):\d+\)?$/.exec(own)?.[1];
  return { error: name, ...(at ? { at } : {}) };
}
