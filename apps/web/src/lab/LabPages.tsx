import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Player } from './Player.tsx';
import { ATTACKS } from './attacks.ts';
import { KEY_LOG } from './key-log-scenarios.ts';
import { TOPICS } from './topics.ts';
import type { Walkthrough } from './walkthrough.ts';

const COLLECTIONS = [
  {
    name: 'attacks',
    label: 'Attacks',
    title: 'Eight attacks, step by step',
    text: 'Every attack runs in this page, on new sample users. Run it with the protection of AEGIS, and without it.',
    walkthroughs: ATTACKS,
  },
  {
    name: 'protocol',
    label: 'How it works',
    title: 'The protocol, step by step',
    text: 'Watch which keys are made, used and deleted. The codes are short fingerprints of sample keys.',
    walkthroughs: TOPICS,
  },
  {
    name: 'key-log',
    label: 'Key log',
    title: 'A log of keys, step by step',
    text: 'Can everyone see which keys a server hands out? A simulation of an idea that AEGIS does not use.',
    walkthroughs: KEY_LOG,
  },
] as const satisfies {
  name: string;
  label: string;
  title: string;
  text: string;
  walkthroughs: Walkthrough[];
}[];

function onHashChange(tell: () => void) {
  addEventListener('hashchange', tell);
  return () => {
    removeEventListener('hashchange', tell);
  };
}

/** The experiments, or one step-by-step simulation. The address says which. */
export function LabPages({ children }: { children: ReactNode }) {
  const [name, id] = useSyncExternalStore(onHashChange, () => location.hash)
    .slice(1)
    .split('/');
  const collection = COLLECTIONS.find((one) => one.name === name);
  const tabs = [{ name: undefined, label: 'Experiments', link: '#' }, ...COLLECTIONS];
  return (
    <>
      <nav className="tabs" aria-label="Parts of the lab">
        {tabs.map((tab) => (
          <a
            key={tab.label}
            href={'link' in tab ? tab.link : `#${tab.name}`}
            aria-current={tab.name === collection?.name ? 'page' : undefined}
          >
            {tab.label}
          </a>
        ))}
      </nav>
      {collection ? <Collection {...collection} id={id} /> : children}
    </>
  );
}

function Collection({
  name,
  title,
  text,
  walkthroughs,
  id,
}: (typeof COLLECTIONS)[number] & { id: string | undefined }) {
  const open: Walkthrough | undefined =
    walkthroughs.find((one) => one.id === id) ?? walkthroughs[0];
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef(open?.id);
  /** Watched to the end since this page was opened. */
  const [watched, setWatched] = useState<ReadonlySet<string>>(new Set());
  /** Kept from one simulation to the next. */
  const [speed, setSpeed] = useState(1);
  const next: Walkthrough | undefined = open && walkthroughs[walkthroughs.indexOf(open) + 1];
  useEffect(() => {
    if (last.current !== open?.id) heading.current?.focus();
    last.current = open?.id;
  }, [open]);

  return (
    <div className="collection">
      <div className="collection-list">
        <h2>{title}</h2>
        <p>{text}</p>
        <p className="hint">
          {watched.size} of {walkthroughs.length} watched
        </p>
        <nav aria-label={title}>
          <ul>
            {walkthroughs.map((one) => (
              <li key={one.id}>
                <a
                  href={`#${name}/${one.id}`}
                  aria-current={one.id === open?.id ? 'true' : undefined}
                >
                  <span>
                    {one.title}
                    {/* Not read out, because the simulation itself begins with it. */}
                    <span className="hint" aria-hidden>
                      {one.scenario[0]}
                    </span>
                  </span>
                  {watched.has(one.id) && <span className="watched">Watched</span>}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      {open && (
        <Player
          key={open.id}
          walkthrough={open}
          heading={heading}
          speed={speed}
          onSpeed={setSpeed}
          next={next && { title: next.title, link: `#${name}/${next.id}` }}
          onEnd={() => {
            setWatched((before) => (before.has(open.id) ? before : new Set([...before, open.id])));
          }}
        />
      )}
    </div>
  );
}
