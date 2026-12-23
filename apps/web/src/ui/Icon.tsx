const SHIELD = 'M12 3l7 2.8v5.6c0 4.5-2.9 7.9-7 9.6-4.1-1.7-7-5.1-7-9.6V5.8z';

/** Drawn as strokes on a 24 by 24 grid. */
const PATHS = {
  alert: 'M12 4l9 15.5H3zM12 10v4M12 16.8v.01',
  back: 'M15 5l-7 7 7 7',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  checks: 'M2.5 12.5L7 17l8.5-9M11.5 16l1 1L21.5 8',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M12 7.5V12l3 2',
  copy: 'M10 9h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM4.5 15V6a2 2 0 0 1 2-2H15',
  details: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M12 11v5M12 8v.01',
  retry: 'M19 12a7 7 0 1 1-2.2-5.1L19 9M19 4.5V9h-4.5',
  send: 'M20.5 3.5L3.5 10.5l7 3 3 7zM20.5 3.5l-10 10',
  settings:
    'M4 7h8.5M16.5 7H20M4 17h3.5M11.5 17H20M14.5 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4M9.5 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
  shield: SHIELD,
  shieldAlert: `${SHIELD}M12 8v4.5M12 15.5v.01`,
  shieldCheck: `${SHIELD}M8.8 12l2.2 2.2 4.2-4.4`,
  trash: 'M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7',
};

export type IconName = keyof typeof PATHS;

/** Always beside a text or inside something with a name, so screen readers skip it. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
