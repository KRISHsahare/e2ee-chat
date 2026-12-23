const SHIELD = 'M12 3l7 2.8v5.6c0 4.5-2.9 7.9-7 9.6-4.1-1.7-7-5.1-7-9.6V5.8z';

/** Drawn as strokes on a 24 by 24 grid. */
const PATHS = {
  archive: 'M4 5h16v4H4zM5.5 9v10h13V9M10 13h4',
  alert: 'M12 4l9 15.5H3zM12 10v4M12 16.8v.01',
  bellOff:
    'M6.5 10a5.5 5.5 0 0 1 9-4.2M17.4 9.5c.2 5 1.6 6.5 1.6 6.5H9M5 16s1-1.1 1.3-4M10 19.5h4M4 4l16 16',
  block: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M6 6l12 12',
  attach:
    'M19 11.5l-7.2 7.2a4.5 4.5 0 0 1-6.4-6.4l7.8-7.8a3 3 0 0 1 4.3 4.3l-7.7 7.7a1.5 1.5 0 0 1-2.2-2.2l7-6.9',
  back: 'M15 5l-7 7 7 7',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  checks: 'M2.5 12.5L7 17l8.5-9M11.5 16l1 1L21.5 8',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M12 7.5V12l3 2',
  close: 'M6 6l12 12M18 6L6 18',
  copy: 'M10 9h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM4.5 15V6a2 2 0 0 1 2-2H15',
  details: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M12 11v5M12 8v.01',
  download: 'M12 4v11M7 10.5l5 5 5-5M5 19.5h14',
  edit: 'M4.5 19.5l1-4.5L16 4.5l3.5 3.5L9 18.5zM13.5 7l3.5 3.5',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5',
  file: 'M6 3.5h8l4 4v13H6zM14 3.5v4h4',
  forward: 'M14 6l6 6-6 6M20 12H9a5 5 0 0 0-5 5v1',
  group:
    'M9 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M15.5 5.3a3 3 0 0 1 0 5.4M17.5 13.8c2.1.7 3.5 2.6 3.5 5.2',
  lock: 'M6 10.5h12v9.5H6zM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14v2.5',
  mic: 'M12 3.5a2.8 2.8 0 0 1 2.8 2.8v5a2.8 2.8 0 0 1-5.6 0v-5A2.8 2.8 0 0 1 12 3.5zM6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6',
  more: 'M5 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2M12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2M19 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2',
  pause: 'M8.5 6v12M15.5 6v12',
  people:
    'M6 3.5h13v17H6zM3.5 8H6M3.5 12H6M3.5 16H6M12.5 7.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4M9 16.5c0-1.9 1.5-3 3.5-3s3.5 1.1 3.5 3',
  pin: 'M9 4h6l-.5 6 3 3.5h-11l3-3.5zM12 13.5V20',
  play: 'M8 5.5l10 6.5-10 6.5z',
  reply: 'M10 6l-6 6 6 6M4 12h11a5 5 0 0 1 5 5v1',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L20 20',
  send: 'M20.5 3.5L3.5 10.5l7 3 3 7zM20.5 3.5l-10 10',
  settings:
    'M4 7h8.5M16.5 7H20M4 17h3.5M11.5 17H20M14.5 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4M9.5 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
  shield: SHIELD,
  shieldAlert: `${SHIELD}M12 8v4.5M12 15.5v.01`,
  shieldCheck: `${SHIELD}M8.8 12l2.2 2.2 4.2-4.4`,
  timer: 'M12 6a7.25 7.25 0 1 0 0 14.5a7.25 7.25 0 1 0 0-14.5M12 9.5v4l2.3 1.5M9.5 3h5M12 3v3',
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
