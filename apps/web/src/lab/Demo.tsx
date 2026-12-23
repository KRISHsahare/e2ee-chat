import { type ReactNode, useId } from 'react';

interface DemoProps {
  title: string;
  /** What to look for, beside the demo. */
  explanation: ReactNode;
  children: ReactNode;
}

export function Demo({ title, explanation, children }: DemoProps) {
  const id = useId();
  return (
    <section className="demo" aria-labelledby={id}>
      <div className="demo-text">
        <h2 id={id}>{title}</h2>
        {explanation}
      </div>
      <div className="demo-work">{children}</div>
    </section>
  );
}
