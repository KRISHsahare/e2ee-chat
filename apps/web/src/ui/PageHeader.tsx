import { useEffect, useRef } from 'react';
import { Icon } from './Icon.tsx';
import { HOME_LINK, useFocusIfLost } from './hooks.ts';

interface PageHeaderProps {
  title: string;
  /** The parts of the page. Each has an address of its own. */
  views?: readonly (readonly [view: string, label: string, link: string])[];
  /** The part that is open. */
  view?: string;
}

/** The title of a page beside the list of chats, and on phones the way back to them. */
export function PageHeader({ title, views, view }: PageHeaderProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusIfLost(heading);

  const lastView = useRef(view);
  useEffect(() => {
    if (lastView.current === view) return;
    lastView.current = view;
    heading.current?.closest('main')?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [view]);

  return (
    <>
      <header className="settings-header">
        <a href={HOME_LINK} className="icon-button back">
          <Icon name="back" />
          <span className="visually-hidden">Back to the chats</span>
        </a>
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
      </header>
      {views && (
        <nav className="tabs" aria-label={`${title} pages`}>
          {views.map(([name, label, link]) => (
            <a key={name} href={link} aria-current={view === name ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
      )}
    </>
  );
}
