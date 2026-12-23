/** The same rule as on the server. */
const USERNAME = /^[a-z0-9_]{3,32}$/;

export const USERNAME_RULE = 'Use 3 to 32 characters: a to z, 0 to 9, and _';

/** Phones like to start with a capital letter or end with a space, so those are forgiven. */
export function cleanUsername(input: string): string {
  return input.trim().toLowerCase();
}

export function isUsername(text: string): boolean {
  return USERNAME.test(text);
}
