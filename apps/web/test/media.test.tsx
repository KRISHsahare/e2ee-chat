/** Which files are shown, and how. What a file really is decides, never what the sender says. */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FILE_KINDS, type FileReference, WAVEFORM_MAX } from '../src/client/content.ts';
import { detectType, typeToShow } from '../src/media/detect.ts';
import { toWaveform } from '../src/media/waveform.ts';
import { Message } from '../src/ui/Message.tsx';
import { formatDuration } from '../src/ui/format.ts';
import { describeForSystem, describeNotice, describeSize, describeTime } from '../src/ui/texts.ts';

const bytes = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const PNG = bytes('\x89PNG\r\n\x1a\n and more');
const WEBM = bytes('\x1a\x45\xdf\xa3 and more');

it('never shows a file that can contain scripts, whatever it claims to be', () => {
  const dangerous = [
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
    '<?xml version="1.0"?><svg/>',
    '<!doctype html><script>alert(1)</script>',
    '%PDF-1.7',
    'MZ\x90\x00',
    'PK\x03\x04',
    'RIFF1234NOPE',
    'xxxxxxxxWEBP',
    '',
  ];
  for (const content of dangerous) {
    expect(detectType(bytes(content))).toBeUndefined();
    for (const kind of FILE_KINDS) expect(typeToShow(bytes(content), kind)).toBeUndefined();
  }
});

it('shows a file only as what it is', () => {
  expect(typeToShow(PNG, 'image')).toBe('image/png');
  expect(typeToShow(PNG, 'video')).toBeUndefined();
  expect(typeToShow(PNG, 'voice')).toBeUndefined();
  expect(typeToShow(PNG, 'document')).toBeUndefined();
  expect(typeToShow(WEBM, 'image')).toBeUndefined();
  expect(typeToShow(WEBM, 'video')).toBe('video/webm');
  expect(typeToShow(WEBM, 'voice')).toBe('audio/webm');
  expect(typeToShow(bytes('RIFF1234WEBPVP8 '), 'image')).toBe('image/webp');
  expect(typeToShow(bytes('\0\0\0\x20ftypheic'), 'image')).toBeUndefined();
});

it('turns any recording into bars that fit into a message', () => {
  expect(toWaveform([])).toEqual([]);
  expect(toWaveform([0, 0, 0])).toEqual([0, 0, 0]);
  const bars = toWaveform(Array.from({ length: 6000 }, (_, index) => (index % 100) / 400));
  expect(bars).toHaveLength(48);
  expect(Math.max(...bars)).toBe(WAVEFORM_MAX);
  expect(bars.every((bar) => Number.isInteger(bar) && bar >= 0)).toBe(true);
});

const file: FileReference = {
  token: 't',
  secret: 's',
  hash: 'h',
  size: 2_400_000,
  name: '<img src=x onerror=alert(1)>.pdf',
  kind: 'document',
};
const render = (reference: FileReference) =>
  renderToStaticMarkup(
    <Message
      startsGroup
      hidesPreviews
      onOpenFile={() => Promise.reject(new Error())}
      message={{
        seq: 1,
        peer: 'bob',
        id: '00',
        status: 'received',
        text: '',
        sentAt: 0,
        problem: null,
        file: reference,
        expiresIn: 60,
      }}
    />,
  );

it('shows names as plain text, and hides pictures of people who are not contacts', () => {
  const html = render(file);
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;.pdf');
  expect(html).toContain('2.4 MB');
  expect(html).toContain('Disappears 1 minute after it is read');
  const picture = render({ ...file, kind: 'image', preview: '/9j/AAAA' });
  expect(picture).not.toContain('<img');
  expect(picture).toContain('Photo from someone who is not a contact');
});

it('describes sizes and times', () => {
  expect([999, 1000, 999_499, 999_500, 25_000_000].map(describeSize)).toEqual([
    '999 bytes',
    '1 KB',
    '999 KB',
    '1.0 MB',
    '25 MB',
  ]);
  expect([5, 60, 90, 5400, 86_400, 604_800, 2_592_000].map(describeTime)).toEqual([
    '5 seconds',
    '1 minute',
    '90 seconds',
    '90 minutes',
    '1 day',
    '1 week',
    '30 days',
  ]);
  expect([0, 999, 65_000, 600_000].map(formatDuration)).toEqual(['0:00', '0:00', '1:05', '10:00']);
});

it('says in a notification only what the user allows', () => {
  const notice = { kind: 'message', chat: 'bob', from: 'bob', text: 'the plan' } as const;
  const show = (showsName: boolean, showsText: boolean) =>
    JSON.stringify(describeNotice(notice, { showsName, showsText }));
  expect(show(true, true)).toContain('the plan');
  expect(show(true, false)).toContain('bob');
  expect(show(true, false)).not.toContain('the plan');
  // Without a name, the text is not shown either.
  expect(show(false, true)).not.toMatch(/bob|the plan/);
});

it('names nobody outside the app if the user does not want it, not even about security', () => {
  const event = { kind: 'keys-changed', user: 'bob', at: 0, seq: 1, isSeen: false } as const;
  const notice = { kind: 'security', chat: '', from: '', text: '', event } as const;
  const show = (showsName: boolean) =>
    JSON.stringify(describeForSystem(notice, { showsName, showsText: true }));
  expect(show(true)).toContain('bob');
  expect(show(false)).not.toContain('bob');
  expect(show(false)).toContain('security warning');
  // Inside the app the name stays, because it is what matters.
  expect(JSON.stringify(describeNotice(notice, { showsName: false, showsText: true }))).toContain(
    'bob',
  );
});
