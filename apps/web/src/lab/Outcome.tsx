import type { ReactNode } from 'react';

interface OutcomeProps {
  /** Whether an attack was stopped or worked. Leave it out if nothing was attacked. */
  attack?: 'blocked' | 'succeeded';
  title: string;
  children: ReactNode;
}

/** The result of an experiment, also read out by screen readers when it changes. */
export function Outcome({ attack, title, children }: OutcomeProps) {
  return (
    <div className={`outcome ${attack ? `is-${attack}` : ''}`} role="status">
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}
