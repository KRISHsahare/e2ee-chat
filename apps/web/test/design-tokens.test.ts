/** The rules of docs/AEGIS_DESIGN_SYSTEM.md that a computer can check, for both themes. */
import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const tokens = read('src/styles/tokens.css');
const styles = readdirSync(new URL('../src/styles', import.meta.url))
  .filter((name) => name !== 'tokens.css')
  .map((name) => `src/styles/${name}`)
  .concat('src/lab/lab.css');

/** The value of a colour in the light and in the dark theme. */
function colour(name: string): [string, string] {
  const [, light, dark] =
    new RegExp(`--${name}: light-dark\\((#\\w{6}), (#\\w{6})\\);`).exec(tokens) ?? [];
  if (!light || !dark) throw new Error(`No colour --${name}`);
  return [light, dark];
}

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** As the accessibility guidelines (WCAG) define it. */
function contrast(a: string, b: string): number {
  const [dark = 0, light = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

const surfaces = ['page', 'surface', 'raised', 'field'];
const TEXT = 4.5;
const CONTROL = 3;
const pairs: [string, string[], number][] = [
  ['ink', [...surfaces, 'bubble', 'marker-soft', 'warning-soft'], TEXT],
  ['ink-soft', [...surfaces, 'bubble', 'warning-soft'], TEXT],
  ['marker-ink', ['marker'], TEXT],
  ['action-ink', ['action'], TEXT],
  ['danger-ink', ['danger'], TEXT],
  ['good', [...surfaces, 'warning-soft'], TEXT],
  ['danger', surfaces, TEXT],
  ['warning', [...surfaces, 'warning-soft'], TEXT],
  ['action', surfaces, CONTROL],
  ['focus', surfaces, CONTROL],
  ['control-line', surfaces, CONTROL],
  ...[0, 1, 2, 3, 4, 5].map((tone): [string, string[], number] => [
    `avatar-${String(tone)}-ink`,
    [`avatar-${String(tone)}`],
    TEXT,
  ]),
];

test.each(pairs)('--%s can be seen on %j', (front, backs, least) => {
  for (const back of backs)
    for (const theme of [0, 1] as const)
      expect(contrast(colour(front)[theme], colour(back)[theme]), back).toBeGreaterThanOrEqual(
        least,
      );
});

test('colours are only in tokens.css', () => {
  for (const file of styles) {
    // The QR code has to be black on white in both themes, or cameras cannot read it.
    const text = read(file).replace(/\.qr-code \{[^}]*\}/, '');
    expect(text.match(/#[\da-f]{3,8}\b|(?:rgb|hsl|oklch)a?\([^)]*\)/gi), file).toBeNull();
  }
});

test('every token that is used exists', () => {
  const css = [tokens, ...styles.map(read)].join('\n');
  const defined = new Set(Array.from(css.matchAll(/(--[\w-]+):/g), ([, name]) => name));
  const used = Array.from(css.matchAll(/var\((--[\w-]+)/g), ([, name]) => name);
  expect(used.filter((name) => !defined.has(name))).toEqual([]);
});

test.each(['index.html', 'lab.html'])('%s gives the browser the colour of the page', (file) => {
  const bars = Array.from(read(file).matchAll(/name="theme-color"[^>]*content="(#\w+)"/g));
  expect(bars.map(([, value]) => value)).toEqual(colour('page'));
});
