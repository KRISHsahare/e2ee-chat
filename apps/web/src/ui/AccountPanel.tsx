import { useState } from 'react';
import { THEMES, type Theme, applyTheme, savedTheme } from '../theme.ts';

const THEME_NAMES: Record<Theme, string> = { system: 'Automatic', light: 'Light', dark: 'Dark' };

export function AccountPanel() {
  const [theme, setTheme] = useState(savedTheme);

  return (
    <footer className="account">
      <p>
        Your account and messages are only in this browser.{' '}
        <strong>Clearing its data deletes both.</strong>
      </p>
      <fieldset className="themes">
        <legend>Appearance</legend>
        {THEMES.map((option) => (
          <label key={option}>
            <input
              type="radio"
              name="theme"
              checked={theme === option}
              onChange={() => {
                setTheme(option);
                applyTheme(option);
              }}
            />
            {THEME_NAMES[option]}
          </label>
        ))}
      </fieldset>
    </footer>
  );
}
