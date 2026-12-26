/**
 * What two apps say to each other about a call, always inside an encrypted message. docs/
 * CALLING_ARCHITECTURE.md explains the call itself.
 */

export type CallMedia = 'voice' | 'video';

export type CallContent = { type: 'call'; /** Hex. */ call: string } & (
  | {
      do: 'invite';
      media: CallMedia;
      /** By the clock of the server, as far as the caller knows it. */
      at: number;
      offer: string;
    }
  | { do: 'ringing' }
  | { do: 'answer'; answer: string }
  /** Another way for the same call, after the network changed. */
  | { do: 'update'; number: number; kind: 'offer' | 'answer'; description: string }
  /** Asks the caller for an update. Only the caller starts one, so two never cross. */
  | { do: 'restart' }
  | { do: 'end'; reason: (typeof REASONS)[number] }
);

/** Whose keys a call is bound to. In base64. */
export interface CallPerson {
  username: string;
  identityKey: string;
  signingKey: string;
}

export interface CallIdentity {
  us: CallPerson;
  them: CallPerson;
  /** The user has compared the safety number with them. */
  isCompared: boolean;
}

/** A call message that arrived, with the keys that it was checked with. */
export interface CallSignal {
  peer: string;
  content: CallContent;
  identity: CallIdentity;
}

/** Lets this browser use the relay for some hours. */
export interface RelayLogin {
  urls: string[];
  username: string;
  credential: string;
}

/** What stays of a call, on this device only. */
export interface CallRecord {
  isOutgoing: boolean;
  media: CallMedia;
  result: CallResult;
  /** How long both talked. */
  seconds?: number;
  at: number;
}

/** "missed": they called. "unanswered": we did, and gave up or waited in vain. */
export type CallResult = 'answered' | 'missed' | 'declined' | 'unanswered' | 'failed';

const REASONS = ['hangup', 'declined', 'cancelled', 'failed'] as const;
const CALL_ID = /^[0-9a-f]{32}$/;

export function decodeCall(value: Record<string, unknown>): CallContent | undefined {
  const { call, media, at, number, kind } = value;
  if (typeof call !== 'string' || !CALL_ID.test(call) || value['in'] !== undefined)
    return undefined;
  const start = { type: 'call', call } as const;
  const description = (name: string) => {
    const sdp = value[name];
    return typeof sdp === 'string' ? cleanDescription(sdp) : undefined;
  };
  switch (value['do']) {
    case 'invite': {
      const offer = description('offer');
      if (!offer || (media !== 'voice' && media !== 'video')) return undefined;
      return isPositive(at) ? { ...start, do: 'invite', media, at, offer } : undefined;
    }
    case 'answer': {
      const answer = description('answer');
      return answer ? { ...start, do: 'answer', answer } : undefined;
    }
    case 'update': {
      const sdp = description('description');
      if (!sdp || (kind !== 'offer' && kind !== 'answer') || !isPositive(number)) return undefined;
      return { ...start, do: 'update', number, kind, description: sdp };
    }
    case 'ringing':
    case 'restart':
      return { ...start, do: value['do'] };
    case 'end': {
      const reason = REASONS.find((one) => one === value['reason']);
      return reason && { ...start, do: 'end', reason };
    }
    default:
      return undefined;
  }
}

const isPositive = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

const MAX_DESCRIPTION = 8192;
const MAX_CANDIDATES = 8;
/** What we ask for and what we send. Otherwise the size of the packets would follow the speech. */
const OPUS = 'minptime=10;useinbandfec=1;usedtx=0;cbr=1';
const KEPT_EXTENSIONS = [
  'urn:ietf:params:rtp-hdrext:sdes:mid',
  'urn:3gpp:video-orientation',
  'http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time',
  'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01',
];
/** Lines that are kept as they are. All others are left out. */
const KEPT_LINES = [
  /^a=ice-ufrag:[A-Za-z0-9+/]{4,256}$/,
  /^a=ice-pwd:[A-Za-z0-9+/]{22,256}$/,
  /^a=ice-options:trickle$/,
  /^a=setup:(actpass|active|passive)$/,
  /^a=(sendrecv|sendonly|recvonly|inactive|rtcp-mux|rtcp-rsize|bundle-only|end-of-candidates)$/,
  /^a=ssrc:\d{1,10} cname:[\w+/=.{}-]{1,64}$/,
  /^a=ssrc-group:FID \d{1,10} \d{1,10}$/,
  /^a=sctp-port:\d{1,5}$/,
  /^a=max-message-size:\d{1,10}$/,
];
const FINGERPRINT = /^a=fingerprint:sha-256 ([0-9A-F]{2}(?::[0-9A-F]{2}){31})$/;
const CANDIDATE =
  /^a=(candidate:[\w+/]{1,32} 1 udp \d{1,10} (?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}) \d{1,5} typ relay)(?: |$)/i;
const KINDS = ['audio', 'video', 'application'] as const;

/**
 * A description with only what a call between two people needs, or undefined if it is not one. Ours
 * goes through it before it is sent, and theirs before the browser sees it.
 *
 * It is written anew: sound, picture and one data channel over a single encrypted connection, with
 * Opus and VP8. Addresses are left out unless they belong to a relay.
 */
export function cleanDescription(sdp: string): string | undefined {
  if (sdp.length > MAX_DESCRIPTION) return undefined;
  const lines = sdp.split(/\r?\n/).filter((line) => line !== '');
  const starts = lines.flatMap((line, index) => (line.startsWith('m=') ? [index] : []));
  if (starts.length !== KINDS.length) return undefined;
  const session = lines.slice(0, starts[0]);
  const sections = starts.map((start, index) => lines.slice(start, starts[index + 1]));

  const prints = lines.filter((line) => line.startsWith('a=fingerprint:'));
  const [print = ''] = prints;
  if (!FINGERPRINT.test(print) || prints.some((line) => line !== print)) return undefined;
  if (lines.some((line) => line.startsWith('a=crypto'))) return undefined;

  const mids = sections.map((section) => {
    const found = section.filter((line) => /^a=mid:[A-Za-z0-9]{1,16}$/.test(line));
    return found.length === 1 ? found[0]?.slice('a=mid:'.length) : undefined;
  });
  if (mids.includes(undefined) || new Set(mids).size !== mids.length) return undefined;
  const group = `a=group:BUNDLE ${mids.join(' ')}`;
  const groups = lines.filter((line) => line.startsWith('a=group:'));
  if (groups.length !== 1 || groups[0] !== group || !session.includes(group)) return undefined;

  const cleaned = sections.map((section, index) => cleanSection(section, KINDS[index]));
  if (cleaned.includes(undefined)) return undefined;
  const origin = session
    .map((line) => /^o=\S+ (\d{1,20} \d{1,20}) IN /.exec(line)?.[1])
    .find(Boolean);
  const start = ['v=0', `o=- ${origin ?? '1 1'} IN IP4 0.0.0.0`, 's=-', 't=0 0', group, print];
  return [...start, ...cleaned.flat(), ''].join('\r\n');
}

function cleanSection(
  [first = '', ...lines]: string[],
  kind: (typeof KINDS)[number] | undefined,
): string[] | undefined {
  const isMedia = kind !== 'application';
  const [, port, formats = ''] =
    (isMedia
      ? new RegExp(`^m=${String(kind)} (\\d{1,5}) UDP/TLS/RTP/SAVPF ([\\d ]+)$`)
      : /^m=application (\d{1,5}) UDP\/DTLS\/SCTP webrtc-datachannel$/
    ).exec(first) ?? [];
  if (port === undefined) return undefined;
  const mid = lines.filter((line) => line.startsWith('a=mid:'));
  const kept = lines.filter((line) => KEPT_LINES.some((pattern) => pattern.test(line)));
  const has = (start: string) => kept.some((line) => line.startsWith(start));
  if (!has('a=ice-ufrag:') || !has('a=ice-pwd:') || !has('a=setup:')) return undefined;
  const candidates = lines.flatMap((line) => {
    const start = CANDIDATE.exec(line)?.[1];
    return start === undefined ? [] : [`a=${start} raddr 0.0.0.0 rport 0`];
  });
  const common = [
    'c=IN IP4 0.0.0.0',
    ...mid,
    ...new Set(kept),
    ...[...new Set(candidates)].slice(0, MAX_CANDIDATES),
  ];
  // 9 means that the addresses are in the candidates, and 0 that another part has them.
  const place = port === '0' ? '0' : '9';
  if (!isMedia) return [`m=application ${place} UDP/DTLS/SCTP webrtc-datachannel`, ...common];

  const codecs = codecsOf(lines, kind === 'audio');
  const used = formats.split(' ').filter((format) => codecs.has(format));
  if (used.length !== codecs.size || codecs.size === 0) return undefined;
  const extensions = lines.filter((line) => {
    const uri = /^a=extmap:\d{1,3} (\S+)$/.exec(line)?.[1];
    return uri !== undefined && KEPT_EXTENSIONS.includes(uri);
  });
  return [
    `m=${String(kind)} ${place} UDP/TLS/RTP/SAVPF ${used.join(' ')}`,
    ...common,
    ...new Set(extensions),
    ...used.flatMap((format) => codecs.get(format) ?? []),
  ];
}

/** Opus, or VP8 with its way of sending lost packets again. The lines for each, by their number. */
function codecsOf(lines: string[], isAudio: boolean): Map<string, string[]> {
  const codecs = new Map<string, string[]>();
  const find = (name: string) =>
    lines
      .filter((line) => line.startsWith('a=rtpmap:') && line.endsWith(` ${name}`))
      .map((line) => line.slice('a=rtpmap:'.length, line.indexOf(' ')))
      .filter((format) => /^\d{1,3}$/.test(format));
  const [main] = find(isAudio ? 'opus/48000/2' : 'VP8/90000');
  if (main === undefined) return codecs;
  const feedback = lines.filter((line) =>
    new RegExp(`^a=rtcp-fb:${main} (goog-remb|transport-cc|ccm fir|nack|nack pli)$`).test(line),
  );
  codecs.set(main, [
    `a=rtpmap:${main} ${isAudio ? 'opus/48000/2' : 'VP8/90000'}`,
    ...new Set(feedback),
    ...(isAudio ? [`a=fmtp:${main} ${OPUS}`] : []),
  ]);
  const again = isAudio
    ? undefined
    : find('rtx/90000').find((format) => lines.includes(`a=fmtp:${format} apt=${main}`));
  if (again !== undefined) {
    codecs.set(again, [`a=rtpmap:${again} rtx/90000`, `a=fmtp:${again} apt=${main}`]);
  }
  return codecs;
}

/** The certificate of the other side, for a description that was cleaned. */
export const fingerprintOf = (description: string): string =>
  /^a=fingerprint:(.*)\r$/m.exec(description)?.[1] ?? '';

export const hasRelay = (description: string): boolean => description.includes('\r\na=candidate:');

const waysIn = (description: string) =>
  [...description.matchAll(/^a=(candidate:\S+ \d+ \S+ \d+ (\S+) (\d+) .*)\r$/gm)].map(
    ([, way = '', address = '', port]) => ({ way, address, port: Number(port) }),
  );

/**
 * The ways in their description that lead to our own relay. Both sides always use the same one, so a
 * contact made up any other address. The addresses are compared as text, so one that is written in
 * another form is left out too. Relays give no ports below 1024.
 *
 * shortcut: with several relays, both sides need a place at one in common. If that is ever not so,
 * the server has to name their addresses.
 */
export function sharedWays(theirs: string, ours: string): string[] {
  const known = new Set(waysIn(ours).map(({ address }) => address));
  const shared = waysIn(theirs).filter(
    ({ address, port }) => known.has(address) && port >= 1024 && port <= 65_535,
  );
  return [...new Set(shared.map(({ way }) => way))];
}

export const withoutWays = (description: string): string =>
  description.replaceAll(/^a=(candidate:.*|end-of-candidates)\r\n/gm, '');
