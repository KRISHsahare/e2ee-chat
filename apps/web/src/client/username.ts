/** The same rule as on the server. */
const USERNAME = /^[a-z0-9_]{3,32}$/;

export function isUsername(text: string): boolean {
  return USERNAME.test(text);
}
