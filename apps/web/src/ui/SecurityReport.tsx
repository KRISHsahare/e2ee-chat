import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icon.tsx';
import { formatMoment } from './format.ts';
import { type SecurityFacts, makeReport, reportAsText } from './security-report.ts';

/** The same facts as on the other pages, as one text to read, keep or show someone. */
export function SecurityReport({ facts }: { facts: SecurityFacts }) {
  // Off at first, because whom you write to is private too.
  const [hasNames, setHasNames] = useState(false);
  const report = useMemo(() => makeReport(facts, { hasNames }), [facts, hasNames]);
  const url = useMemo(
    () => URL.createObjectURL(new Blob([reportAsText(report)], { type: 'text/plain' })),
    [report],
  );
  useEffect(
    () => () => {
      URL.revokeObjectURL(url);
    },
    [url],
  );

  return (
    <section className="panel report" aria-labelledby="report-title">
      <h3 id="report-title">Security report</h3>
      <p className="hint">
        Made in this browser on {formatMoment(report.createdAt)}. It contains no messages and no
        keys, and is not sent anywhere.
      </p>
      <div className="button-row">
        <a
          className="button"
          href={url}
          download={`aegis-security-report-${new Date(report.createdAt).toISOString().slice(0, 10)}.txt`}
        >
          <Icon name="download" />
          Download the report
        </a>
        <label className="toggle">
          <input
            type="checkbox"
            checked={hasNames}
            onChange={({ target }) => {
              setHasNames(target.checked);
            }}
          />
          <span>
            Include the names of contacts
            <span className="hint">The downloaded file is not encrypted.</span>
          </span>
        </label>
      </div>
      {report.sections.map(({ title, lines }) => (
        <div key={title} className="report-part">
          <h4>{title}</h4>
          <ul>
            {lines.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
