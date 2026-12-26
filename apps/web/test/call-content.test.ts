/** Call messages come from an app that may have been changed, and go to the browser's own parser. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type CallContent,
  cleanDescription,
  fingerprintOf,
  hasRelay,
  sharedWays,
  withoutWays,
} from '../src/client/call-content.ts';
import { decodeContent, encodeContent } from '../src/client/content.ts';

const sample = (name: string) =>
  readFileSync(new URL(`samples/chrome-${name}.sdp`, import.meta.url), 'utf8');
const [OFFER, ANSWER] = [sample('offer'), sample('answer')];
const clean = (sdp: string) => {
  const result = cleanDescription(sdp);
  if (result === undefined) throw new Error('Refused');
  return result;
};
/** The offer with something changed in it. */
const changed = (from: string | RegExp, to: string) => {
  const result = OFFER.replace(from, to);
  if (result === OFFER) throw new Error(`${String(from)} is not in the sample`);
  return result;
};
const CALL = 'ab'.repeat(16);

describe('a description', () => {
  it('keeps what a call needs, and stays the same when it is cleaned again', () => {
    for (const sdp of [OFFER, ANSWER]) {
      const result = clean(sdp);
      expect(cleanDescription(result)).toBe(result);
      expect(result.match(/^m=.*$/gm)).toHaveLength(3);
      expect(result).toContain('a=rtpmap:111 opus/48000/2');
      expect(result).toContain('a=rtpmap:96 VP8/90000');
      expect(hasRelay(result)).toBe(true);
      // The next step of the padding begins at 4 KiB.
      expect(result.length).toBeLessThan(3000);
    }
  });

  it('never tells how loud it is, and asks for sound that always has the same size', () => {
    const result = clean(OFFER);
    expect(result).not.toContain('audio-level');
    expect(result.match(/a=fmtp:111 .*/g)).toEqual([
      'a=fmtp:111 minptime=10;useinbandfec=1;usedtx=0;cbr=1',
    ]);
    // Whatever the other app wishes, what we send does not follow the speech.
    expect(
      clean(changed('useinbandfec=1', 'useinbandfec=1;usedtx=1;cbr=0;maxaveragebitrate=510000')),
    ).toBe(result);
  });

  it('has no address except those of the relay', () => {
    const local = (type: string, more = '') =>
      changed(
        'a=ice-ufrag',
        `a=candidate:1 1 udp 2122260223 192.0.2.7 51472 typ ${type}${more}\na=ice-ufrag`,
      );
    for (const type of ['host', 'srflx', 'prflx']) {
      expect(clean(local(type))).toBe(clean(OFFER));
    }
    const leak = changed('raddr 0.0.0.0 rport 0', 'raddr 192.0.2.7 rport 4711');
    expect(clean(leak)).toBe(clean(OFFER));
    const origin = changed(
      'o=- 1295885425256331289 2 IN IP4 127.0.0.1',
      'o=me 1 2 IN IP4 192.0.2.7',
    );
    expect(clean(origin)).not.toContain('192.0.2.7');
    expect(clean(OFFER)).not.toContain('c=IN IP4 127.0.0.1');
    expect(clean(changed('udp 50339839 127.0.0.1', 'udp 50339839 someone.example'))).not.toContain(
      'candidate',
    );
  });

  it('is refused if the encryption is not exactly what we expect', () => {
    const fingerprint = /a=fingerprint:sha-256 (.*)/;
    const other = `a=fingerprint:sha-256 ${'AA:'.repeat(31)}AA`;
    for (const sdp of [
      changed(fingerprint, other), // Two different ones
      changed(fingerprint, `a=fingerprint:sha-1 ${'AA:'.repeat(19)}AA`),
      changed(fingerprint, `$&\n${other}`),
      OFFER.replaceAll(/a=fingerprint.*\n/g, ''),
      changed('a=mid:0', 'a=mid:0\na=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:abc'),
      changed('UDP/TLS/RTP/SAVPF', 'RTP/AVP'),
      changed('UDP/TLS/RTP/SAVPF', 'RTP/SAVPF'),
      changed('UDP/DTLS/SCTP', 'SCTP'),
      // Everything has to use the one connection whose other end is checked.
      changed('a=group:BUNDLE 0 1 2', 'a=group:BUNDLE 0 2'),
      changed('a=group:BUNDLE 0 1 2', 'a=group:BUNDLE 0 1\na=group:BUNDLE 2'),
      changed('a=group:BUNDLE 0 1 2\n', ''),
    ]) {
      expect(cleanDescription(sdp)).toBeUndefined();
    }
  });

  it('is refused if it has other parts, no usable codec, or is too long', () => {
    for (const sdp of [
      '',
      'v=0',
      OFFER.slice(0, OFFER.indexOf('m=application')),
      `${OFFER}m=audio 9 UDP/TLS/RTP/SAVPF 111\n`,
      changed('opus/48000/2', 'PCMU/8000'),
      changed('VP8/90000', 'H264/90000'),
      `${OFFER}a=x:${'y'.repeat(8192)}`,
      changed('a=ice-pwd', 'a=x'),
      changed('a=mid:1', 'a=mid:0'),
    ]) {
      expect(cleanDescription(sdp)).toBeUndefined();
    }
  });

  it('has nothing in it that we do not know', () => {
    const extra = changed(
      'a=mid:0',
      'a=mid:0\na=simulcast:send 1\na=x-evil:1\nb=AS:99999\ni=hello\na=ice-lite\na=identity:abc',
    );
    expect(clean(extra)).toBe(clean(OFFER));
  });

  it('is never read wrongly, however it is damaged', () => {
    const lines = OFFER.split('\n');
    // Every line is left out, doubled, cut and filled with nonsense once.
    for (const [index, line] of lines.entries()) {
      for (const next of [
        [],
        [line, line],
        [line.slice(0, line.length / 2)],
        [`${line}\u0000 x`],
      ]) {
        const result = cleanDescription(lines.toSpliced(index, 1, ...next).join('\n'));
        if (result === undefined) continue;
        expect(cleanDescription(result)).toBe(result);
        expect(fingerprintOf(result)).toBe(fingerprintOf(clean(OFFER)));
      }
    }
  });
});

describe('the ways in a description', () => {
  const ways = (...places: string[]) =>
    clean(
      changed(
        /a=candidate:.*/,
        places.map((place) => `a=candidate:1 1 udp 41 ${place} typ relay`).join('\n'),
      ),
    );
  /** What is left of their ways, if our relay has this address. */
  const taken = (theirs: string, ours = '198.51.100.7') =>
    sharedWays(ways(theirs), ways(`${ours} 49170`));

  it('are taken if they lead to the relay that we use too', () => {
    expect(taken('198.51.100.7 49200')).toEqual([
      'candidate:1 1 udp 41 198.51.100.7 49200 typ relay raddr 0.0.0.0 rport 0',
    ]);
    expect(taken('2001:db8::7 49200', '2001:db8::7')).toHaveLength(1);
    // A relay at home or on this computer, as in the tests, is no exception that has to be known.
    expect(taken('127.0.0.1 49200', '127.0.0.1')).toHaveLength(1);
    // One of several relays is enough.
    const ours = ways('198.51.100.7 49170', '203.0.113.9 49170');
    expect(sharedWays(ways('203.0.113.9 49200', '192.0.2.1 49200'), ours)).toHaveLength(1);
  });

  it('are left out if a contact made them up', () => {
    for (const address of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
      '8.8.8.8',
      '198.51.100.8',
      '198.51.100.07', // Another way to write the right one, which some read as octal.
      '999.1.1.1',
      '::1',
      '::',
      'fe80::1',
      'fc00::1',
      'fd12:3456::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:c633:6407', // The relay itself, written as IPv6
      '64:ff9b::7f00:1',
      '2606:4700::1111',
      ':::::::',
      '1::2::3',
      'relay.example',
    ]) {
      expect(taken(`${address} 49200`), address).toEqual([]);
      if (address.includes('::')) expect(taken(`${address} 49200`, '2001:db8::7')).toEqual([]);
    }
  });

  it('are left out with a port that no relay gives', () => {
    for (const port of ['0', '22', '53', '1023', '65536', '99999', '-1', '123456'])
      expect(taken(`198.51.100.7 ${port}`), port).toEqual([]);
  });

  it('are not in what the browser reads first', () => {
    const rest = withoutWays(changedOffer());
    expect(hasRelay(rest)).toBe(false);
    expect(rest).not.toContain('candidate');
    expect(fingerprintOf(rest)).toBe(fingerprintOf(clean(OFFER)));
    expect(cleanDescription(rest)).toBe(rest);
  });
  const changedOffer = () => clean(changed('a=mid:0', 'a=mid:0\na=end-of-candidates'));
});

describe('call messages', () => {
  const all: CallContent[] = [
    { type: 'call', call: CALL, do: 'invite', media: 'video', at: 1, offer: clean(OFFER) },
    { type: 'call', call: CALL, do: 'ringing' },
    { type: 'call', call: CALL, do: 'answer', answer: clean(ANSWER) },
    { type: 'call', call: CALL, do: 'update', number: 1, kind: 'offer', description: clean(OFFER) },
    { type: 'call', call: CALL, do: 'restart' },
    { type: 'call', call: CALL, do: 'end', reason: 'declined' },
  ];

  it('arrive as they were sent', () => {
    for (const content of all) expect(decodeContent(encodeContent(content))).toEqual(content);
  });

  it('say the same to the server for voice and video', () => {
    const size = (media: 'voice' | 'video') =>
      encodeContent({ ...(all[0] as CallContent & { do: 'invite' }), media }).length;
    expect(size('voice')).toBe(size('video'));
  });

  it('are not accepted with anything wrong in them', () => {
    const wrong = [
      { type: 'call' },
      { type: 'call', call: 'x', do: 'ringing' },
      { type: 'call', call: CALL, do: 'record' },
      { ...all[0], media: 'screen' },
      { ...all[0], at: -1 },
      { ...all[0], offer: 'v=0' },
      { ...all[0], offer: { sdp: OFFER } },
      { ...all[2], answer: 1 },
      { ...all[3], number: 0 },
      { ...all[3], kind: 'rollback' },
      { ...all[5], reason: 'because' },
      // There are no calls in groups.
      { ...all[1], in: { group: CALL, head: 'ab'.repeat(32) } },
    ];
    for (const content of wrong) {
      expect(decodeContent(JSON.stringify(content))).toEqual({ type: 'unsupported' });
    }
  });
});
