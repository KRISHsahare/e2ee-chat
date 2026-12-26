import { type CSSProperties, useId, useState } from 'react';
import type { Check } from './key-log.ts';
import type { LogPicture, LogView, Mark } from './walkthrough.ts';

const LEGEND: Record<Mark, string> = {
  path: 'Calculated by the app',
  proof: 'Sent by the server as proof',
  seen: 'Root that Alice knows',
  changed: 'Changed by the server',
};
const STATES: Record<Check['state'], string> = {
  good: 'Passed',
  bad: 'Failed',
  open: 'Not possible',
};

/** The simulated log in one step: its entries, the tree over them, and what was checked. */
export function KeyLogView({ log }: { log: LogView }) {
  const { contact, pictures, attempt, checks, details } = log;
  const id = useId();
  const [hasDetails, setHasDetails] = useState(false);
  const marks = new Set(pictures.flatMap(({ nodes }) => nodes.map(({ mark }) => mark)));
  return (
    <div className="log-view">
      <dl className="log-contact">
        <div>
          <dt>Contact</dt>
          <dd>{contact.name}</dd>
        </div>
        <div>
          <dt>Key that the server shows</dt>
          <dd className="bytes">{contact.key.slice(0, 16)}</dd>
        </div>
      </dl>
      {attempt !== undefined && (
        <p className="log-attempt">
          <strong>What the server tries:</strong> {attempt}
        </p>
      )}
      <div className="log-pictures">
        {pictures.map((one) => (
          <Picture key={one.title} picture={one} />
        ))}
      </div>
      {marks.size > 1 && (
        <ul className="log-legend" aria-label="Colours in the tree">
          {(Object.keys(LEGEND) as Mark[])
            .filter((mark) => marks.has(mark))
            .map((mark) => (
              <li key={mark}>
                <span className={`log-swatch is-${mark}`} />
                {LEGEND[mark]}
              </li>
            ))}
        </ul>
      )}
      {checks && (
        <section className="log-checks" aria-labelledby={`${id}-checks`}>
          <h4 id={`${id}-checks`}>What {checks.who}’s app checks</h4>
          <ul>
            {checks.items.map(({ label, state, text }) => (
              <li key={label} className={`is-${state}`}>
                <strong>
                  {label}: <span className="state">{STATES[state]}</span>
                </strong>
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <button
        type="button"
        className="button is-quiet"
        aria-expanded={hasDetails}
        aria-controls={`${id}-details`}
        onClick={() => {
          setHasDetails(!hasDetails);
        }}
      >
        {hasDetails ? 'Hide proof details' : 'Show proof details'}
      </button>
      <div id={`${id}-details`} hidden={!hasDetails}>
        {details.length === 0 ? (
          <p className="hint">Nothing was signed or proven in this step.</p>
        ) : (
          <dl className="log-details">
            {details.map(({ label, value }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className="bytes">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}

/** Every box stands on what it was calculated from. The entries are below. */
function Picture({ picture: { title, entries, nodes } }: { picture: LogPicture }) {
  const id = useId();
  const root = nodes[0]?.hash.slice(0, 8) ?? '';
  const levelOf = (from: number, to: number) => Math.ceil(Math.log2(to - from));
  const levels = levelOf(0, entries.length) + 1;
  /** The row of the box below which this one stands, or it would hang in the air. */
  const topOf = (from: number, to: number) =>
    1 +
    Math.max(
      0,
      ...nodes
        .filter((one) => one.from <= from && to <= one.to && one.to - one.from > to - from)
        .map((one) => levels - levelOf(one.from, one.to)),
    );
  const marked = nodes.flatMap(({ from, to, hash, mark }) =>
    mark
      ? [
          `${LEGEND[mark]}: ${hash.slice(0, 8)}, over ${to - from === 1 ? `entry ${String(from)}` : `entries ${String(from)} to ${String(to - 1)}`}`,
        ]
      : [],
  );
  return (
    <section className="log-picture" aria-labelledby={id}>
      <h4 id={id}>{title}</h4>
      <div
        className="log-tree"
        role="img"
        aria-label={[
          `Tree over ${String(entries.length)} entries with the root ${root}`,
          ...marked,
        ].join('. ')}
        style={{ '--entries': entries.length } as CSSProperties}
      >
        {nodes.map(({ from, to, hash, mark }) => (
          <span
            key={`${String(from)}-${String(to)}`}
            className={`log-node ${mark ? `is-${mark}` : ''}`}
            style={{
              gridColumn: `${String(from + 1)} / ${String(to + 1)}`,
              gridRow: `${String(topOf(from, to))} / ${String(levels - levelOf(from, to) + 1)}`,
            }}
          >
            {to - from === entries.length && 'Root '}
            {hash.slice(0, to - from === 1 ? 4 : 8)}
          </span>
        ))}
      </div>
      <ol className="log-entries" style={{ '--entries': entries.length } as CSSProperties}>
        {entries.map(({ number, user, key, isChanged }) => (
          <li key={number} className={isChanged ? 'is-changed' : undefined}>
            <span className="hint">
              <span className="visually-hidden">Entry </span>
              {number}
            </span>
            <span>{user}</span>
            <span className="bytes">
              <span className="visually-hidden">key </span>
              {key.slice(0, 4)}
            </span>
            {isChanged && <span className="visually-hidden">changed by the server</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
