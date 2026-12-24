const THEME_KEY = 'e2ee-chat:theme';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export function savedTheme(): Theme {
  const saved = localStorage.getItem(THEME_KEY);
  return THEMES.find((theme) => theme === saved) ?? 'system';
}

/** The colours themselves are in styles/tokens.css and follow the color-scheme property. */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset['theme'] = theme;
  localStorage.setItem(THEME_KEY, theme);
  // The bars of the browser on phones: index.html has one colour for light and one for dark.
  const bars = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  for (const [index, scheme] of (['light', 'dark'] as const).entries()) {
    const media = theme === 'system' ? `(prefers-color-scheme: ${scheme})` : '';
    bars[index]?.setAttribute('media', media || (theme === scheme ? 'all' : 'not all'));
  }
}
