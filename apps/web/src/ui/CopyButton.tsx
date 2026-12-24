import { useEffect, useState } from 'react';
import { Icon } from './Icon.tsx';

const SHOWN_MS = 2500;
const RESULTS = { copied: 'Copied', failed: 'Copying is blocked here. Select it instead.' };

/** Copies a text, and says whether that worked. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState<keyof typeof RESULTS | null>(null);

  useEffect(() => {
    if (result === null) return;
    const timer = setTimeout(() => {
      setResult(null);
    }, SHOWN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };

  return (
    <div className="copy">
      <button type="button" className="button is-quiet" onClick={() => void copy()}>
        <span className={`copy-icons ${result === 'copied' ? 'is-copied' : ''}`}>
          <Icon name="copy" />
          <Icon name="check" />
        </span>
        {label}
      </button>
      <span aria-live="polite">{result && RESULTS[result]}</span>
    </div>
  );
}
