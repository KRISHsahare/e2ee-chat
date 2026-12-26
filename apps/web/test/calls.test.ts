/** Every step of a call, with a pretend connection and clock. e2e/calls.e2e.ts has real ones. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CallContent,
  CallIdentity,
  CallRecord,
  CallSignal,
} from '../src/client/call-content.ts';
import { Calls } from '../src/calls/calls.ts';
import type { LinkEvents, LinkStatus } from '../src/calls/link.ts';
import { MediaError, type MediaProblem, nextCamera } from '../src/calls/media.ts';

const NOW = Date.UTC(2026, 11, 25);
const id = (digit: string) => digit.repeat(32);
const person = (username: string) => ({
  username,
  identityKey: `${username} identity`,
  signingKey: `${username} signing`,
});
const identityWith = (peer: string): CallIdentity => ({
  us: person('alice'),
  them: person(peer),
  isCompared: false,
});

class FakeTrack extends EventTarget {
  enabled = true;
  readyState = 'live';
  readonly kind: string;
  constructor(kind: string) {
    super();
    this.kind = kind;
  }
  stop() {
    this.readyState = 'ended';
  }
}

/** Alice's side. The tests play Bob, the server, the browser and the network. */
function setUp() {
  const sent: { peer: string; content: CallContent }[] = [];
  const records: (CallRecord & { peer: string })[] = [];
  const refused: string[] = [];
  const tracks: FakeTrack[] = [];
  const problems: Partial<Record<'microphone' | 'camera', MediaProblem>> = {};
  const links: FakeLink[] = [];
  const listeners = new Set<() => void>();
  let hear: (signal: CallSignal) => void = () => undefined;
  const line = {
    status: 'online',
    identities: new Map([
      ['bob', identityWith('bob')],
      ['carol', identityWith('carol')],
    ]),
    serverNow: () => Date.now(),
    onCall: (listener: typeof hear) => {
      hear = listener;
      return () => (hear = () => undefined);
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    callIdentity: (peer: string) => Promise.resolve(line.identities.get(peer)),
    sendCall: (peer: string, content: CallContent) => {
      sent.push({ peer, content });
      return Promise.resolve();
    },
    relayLogin: vi.fn(() => Promise.resolve({ urls: ['turn:x'], username: 'u', credential: 'c' })),
    recordCall: (peer: string, record: CallRecord) => {
      records.push({ peer, ...record });
      return Promise.resolve();
    },
    recordRefusedCall: (peer: string) => {
      refused.push(peer);
      return Promise.resolve();
    },
  };
  class FakeLink {
    readonly events: LinkEvents;
    readonly sending: Record<string, unknown> = {};
    readonly statuses: LinkStatus[] = [];
    accepted: string[] = [];
    isClosed = false;
    weak = false;
    offers = 0;
    constructor(events: LinkEvents) {
      this.events = events;
    }
    renew() {
      return undefined;
    }
    offer() {
      this.offers += 1;
      return Promise.resolve(`offer ${String(this.offers)}`);
    }
    answer(offer: string) {
      return Promise.resolve(`answer to ${offer}`);
    }
    accept(answer: string) {
      this.accepted.push(answer);
      return Promise.resolve();
    }
    send(kind: string, track: unknown) {
      this.sending[kind] = track;
      return Promise.resolve();
    }
    tell(status: LinkStatus) {
      this.statuses.push(status);
    }
    isWeak() {
      return Promise.resolve(this.weak);
    }
    close() {
      this.isClosed = true;
    }
  }
  const calls = new Calls(line, {
    canCall: true,
    openLink: (_relay, _expected, events) => {
      const link = new FakeLink(events);
      links.push(link);
      return Promise.resolve(link);
    },
    openDevice: (kind) => {
      const problem = problems[kind];
      if (problem) return Promise.reject(new MediaError(problem));
      const track = new FakeTrack(kind);
      tracks.push(track);
      return Promise.resolve(track as unknown as MediaStreamTrack);
    },
  });
  const receive = async (content: object, peer = 'bob', signedBy?: CallIdentity) => {
    const identity = signedBy ?? line.identities.get(peer) ?? identityWith(peer);
    hear({ peer, content: { type: 'call', ...content } as CallContent, identity });
    await pass();
  };
  return {
    calls,
    line,
    sent,
    records,
    refused,
    tracks,
    problems,
    links,
    receive,
    changed: () => {
      for (const listener of listeners) listener();
      return pass();
    },
    view: () => {
      const call = calls.state();
      if (!call) throw new Error('No call');
      return call;
    },
    link: () => {
      const link = links.at(-1);
      if (!link) throw new Error('No connection');
      return link;
    },
    said: () => sent.map(({ content }) => content.do),
    live: () => tracks.filter(({ readyState }) => readyState === 'live').map(({ kind }) => kind),
  };
}

const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
let bed: ReturnType<typeof setUp>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  bed = setUp();
});
afterEach(() => {
  bed.calls.close();
  // Whatever happened, nothing may keep listening or watching.
  expect(bed.live()).toEqual([]);
  expect(bed.links.every(({ isClosed }) => isClosed)).toBe(true);
  vi.useRealTimers();
});

const invite = (call = id('b'), media = 'voice', at = NOW) => ({
  call,
  do: 'invite',
  media,
  at,
  offer: 'their offer',
});

/** An outgoing call that Bob has taken. */
async function talk(media: 'voice' | 'video' = 'voice') {
  bed.calls.start('bob', media);
  await pass();
  const { id: call } = bed.view();
  await bed.receive({ call, do: 'ringing' });
  await bed.receive({ call, do: 'answer', answer: 'their answer' });
  bed.link().events.connection('connected');
  bed.link().events.verified();
  await pass();
  return call;
}

describe('an outgoing call', () => {
  it('goes from the button to the conversation, and is heard only after the check', async () => {
    bed.calls.start('bob', 'voice');
    expect(bed.view().phase).toBe('starting');
    await pass();
    expect(bed.view()).toMatchObject({ peer: 'bob', phase: 'calling', isCompared: false });
    const { id: call } = bed.view();
    expect(call).toMatch(/^[0-9a-f]{32}$/);
    expect(bed.sent).toEqual([
      {
        peer: 'bob',
        content: { type: 'call', call, do: 'invite', media: 'voice', at: NOW, offer: 'offer 1' },
      },
    ]);
    await bed.receive({ call, do: 'ringing' });
    expect(bed.view().phase).toBe('ringing');
    await bed.receive({ call, do: 'answer', answer: 'their answer' });
    expect(bed.view().phase).toBe('connecting');
    expect(bed.link().accepted).toEqual(['their answer']);
    bed.link().events.connection('connected');
    await pass();
    // Connected to someone, but it is not known yet to whom.
    expect(bed.view().phase).toBe('connecting');
    expect(bed.link().sending).toEqual({});
    bed.link().events.verified();
    await pass();
    expect(bed.view()).toMatchObject({ phase: 'active', connectedAt: NOW });
    expect(bed.link().sending).toEqual({ audio: bed.tracks[0] });
    await pass(61_000);
    bed.calls.hangUp();
    await pass();
    expect(bed.view()).toMatchObject({ phase: 'ended', end: 'ended' });
    expect(bed.sent.at(-1)?.content).toEqual({ type: 'call', call, do: 'end', reason: 'hangup' });
    expect(bed.records).toEqual([
      { peer: 'bob', isOutgoing: true, media: 'voice', result: 'answered', seconds: 61, at: NOW },
    ]);
    await pass(5000);
    expect(bed.calls.state()).toBeUndefined();
  });

  it('gives up after 45 seconds, or when the user does', async () => {
    bed.calls.start('bob', 'voice');
    await pass(44_900);
    expect(bed.view().phase).toBe('calling');
    await pass(200);
    expect(bed.view().end).toBe('unanswered');
    bed.calls.start('bob', 'voice');
    await pass();
    bed.calls.hangUp();
    expect(bed.view().end).toBe('cancelled');
    await pass();
    expect(bed.said()).toEqual(['invite', 'end', 'invite', 'end']);
    expect(bed.sent.at(-1)?.content).toMatchObject({ reason: 'cancelled' });
    expect(bed.records.map(({ result }) => result)).toEqual(['unanswered', 'unanswered']);
  });

  it('that was not taken says so, and nothing about why', async () => {
    bed.calls.start('bob', 'voice');
    await pass();
    await bed.receive({ call: bed.view().id, do: 'end', reason: 'declined' });
    expect(bed.view().end).toBe('declined');
    // Nobody has to be told what they said themselves.
    expect(bed.said()).toEqual(['invite']);
    expect(bed.records[0]?.result).toBe('declined');
  });

  it('calls nobody without a microphone, a camera for video, a network or a relay', async () => {
    for (const [prepare, media, end] of [
      [() => (bed.problems.microphone = 'microphone-denied'), 'voice', 'microphone-denied'],
      [() => (bed.problems.camera = 'camera-missing'), 'video', 'camera-missing'],
      [() => (bed.line.status = 'offline'), 'voice', 'offline'],
      [() => bed.line.identities.delete('bob'), 'voice', 'unavailable'],
      [() => bed.line.relayLogin.mockRejectedValueOnce(new Error()), 'voice', 'no-relay'],
    ] as const) {
      bed = setUp();
      prepare();
      bed.calls.start('bob', media);
      await pass();
      expect(bed.view()).toMatchObject({ phase: 'ended', end });
      expect(bed.sent).toEqual([]);
      expect(bed.records).toEqual([]);
      expect(bed.live()).toEqual([]);
      // It stays until it was read.
      await pass(60_000);
      expect(bed.view().end).toBe(end);
      bed.calls.dismiss();
      expect(bed.calls.state()).toBeUndefined();
    }
  });

  it('can be cancelled while the browser still asks for the microphone', async () => {
    let allow: (track: MediaStreamTrack) => void = () => undefined;
    const track = new FakeTrack('microphone');
    const calls = new Calls(bed.line, {
      canCall: true,
      openLink: () => Promise.reject(new Error('Not wanted any more')),
      openDevice: () => new Promise((resolve) => (allow = resolve)),
    });
    calls.start('bob', 'voice');
    await pass();
    calls.hangUp();
    allow(track as unknown as MediaStreamTrack);
    await pass();
    expect(track.readyState).toBe('ended');
    expect(bed.sent).toEqual([]);
    calls.close();
  });

  it('ends if it cannot be connected', async () => {
    bed.calls.start('bob', 'voice');
    await pass();
    await bed.receive({ call: bed.view().id, do: 'answer', answer: 'x' });
    bed.link().events.connection('failed');
    await pass();
    expect(bed.view().end).toBe('failed');
    bed.calls.start('bob', 'voice');
    await pass();
    await bed.receive({ call: bed.view().id, do: 'answer', answer: 'x' });
    await pass(30_100);
    expect(bed.view().end).toBe('failed');
    expect(bed.records.map(({ result }) => result)).toEqual(['failed', 'failed']);
  });
});

describe('an incoming call', () => {
  it('rings, and nothing is opened or connected before it is accepted', async () => {
    await bed.receive(invite());
    expect(bed.view()).toMatchObject({ peer: 'bob', phase: 'incoming', isOutgoing: false });
    expect(bed.said()).toEqual(['ringing']);
    expect(bed.links).toEqual([]);
    expect(bed.tracks).toEqual([]);
    expect(bed.line.relayLogin).not.toHaveBeenCalled();
    bed.calls.accept(false);
    await pass();
    expect(bed.sent.at(-1)?.content).toMatchObject({
      do: 'answer',
      answer: 'answer to their offer',
    });
    expect(bed.view().phase).toBe('connecting');
    bed.link().events.connection('connected');
    bed.link().events.verified();
    await pass(3000);
    expect(bed.view().phase).toBe('active');
    await bed.receive({ call: id('b'), do: 'end', reason: 'hangup' });
    expect(bed.view().end).toBe('ended');
    expect(bed.records).toEqual([
      { peer: 'bob', isOutgoing: false, media: 'voice', result: 'answered', seconds: 3, at: NOW },
    ]);
  });

  it('can be declined, cancelled by the caller, or missed', async () => {
    await bed.receive(invite());
    bed.calls.decline();
    await pass();
    expect(bed.sent.at(-1)?.content).toMatchObject({ do: 'end', reason: 'declined' });
    await bed.receive(invite(id('c')));
    await bed.receive({ call: id('c'), do: 'end', reason: 'cancelled' });
    expect(bed.view().end).toBe('missed');
    await bed.receive(invite(id('d')));
    await pass(45_100);
    expect(bed.view().end).toBe('missed');
    expect(bed.records.map(({ result }) => result)).toEqual(['declined', 'missed', 'missed']);
  });

  it('that arrives too late does not ring', async () => {
    await bed.receive(invite(id('b'), 'video', NOW - 46_000));
    expect(bed.calls.state()).toBeUndefined();
    expect(bed.said()).toEqual([]);
    expect(bed.records).toEqual([
      { peer: 'bob', isOutgoing: false, media: 'video', result: 'missed', at: NOW - 46_000 },
    ]);
  });

  it('in a browser that cannot call is a missed one', async () => {
    const other = setUp();
    const calls = new Calls(other.line, {
      canCall: false,
      openLink: () => Promise.reject(new Error()),
      openDevice: () => Promise.reject(new Error()),
    });
    await other.receive(invite());
    expect(calls.state()).toBeUndefined();
    expect(other.records).toMatchObject([{ peer: 'bob', result: 'missed' }]);
    calls.close();
  });

  it('while we are talking looks like a declined one, and is in the history', async () => {
    await talk();
    await bed.receive(invite(id('c')), 'carol');
    expect(bed.view()).toMatchObject({ peer: 'bob', phase: 'active' });
    expect(bed.sent.at(-1)).toEqual({
      peer: 'carol',
      content: { type: 'call', call: id('c'), do: 'end', reason: 'declined' },
    });
    expect(bed.records).toMatchObject([{ peer: 'carol', result: 'missed' }]);
  });

  it('is dropped if the same contact calls again and again', async () => {
    for (const digit of ['1', '2', '3', '4', '5', '6', '7', '8']) {
      await bed.receive(invite(id(digit)));
      await bed.receive({ call: id(digit), do: 'end', reason: 'cancelled' });
    }
    expect(bed.records).toHaveLength(6);
    await bed.receive(invite(id('9')), 'carol');
    expect(bed.view()).toMatchObject({ peer: 'carol', phase: 'incoming' });
    bed.calls.decline();
    await pass(60_000);
    await bed.receive(invite(id('a'), 'voice', Date.now()));
    expect(bed.view()).toMatchObject({ peer: 'bob', phase: 'incoming' });
  });

  it('can be taken without a camera, but not without a microphone', async () => {
    bed.problems.camera = 'camera-denied';
    await bed.receive(invite(id('b'), 'video'));
    bed.calls.accept(true);
    await pass();
    expect(bed.view()).toMatchObject({ phase: 'connecting', problem: 'camera-denied' });
    bed.calls.hangUp();
    bed.problems.microphone = 'microphone-busy';
    await bed.receive(invite(id('c')));
    bed.calls.accept(false);
    await pass();
    expect(bed.view().end).toBe('microphone-busy');
    // They do not learn what is wrong here.
    expect(bed.sent.at(-1)?.content).toMatchObject({ do: 'end', reason: 'declined' });
  });

  it('from someone we are calling at the same moment becomes one call', async () => {
    bed.calls.start('bob', 'voice');
    await pass();
    // The lower number counts, and both apps know which one that is.
    await bed.receive(invite(id('0')));
    expect(bed.view()).toMatchObject({ id: id('0'), phase: 'connecting', isOutgoing: false });
    expect(bed.said()).toEqual(['invite', 'answer']);
    expect(bed.links[0]?.isClosed).toBe(true);
    expect(bed.tracks).toHaveLength(1);
    expect(bed.records).toEqual([]);
    bed.calls.hangUp();
    await pass(5000);

    bed.calls.start('bob', 'voice');
    await pass();
    const { id: ours } = bed.view();
    await bed.receive(invite(id('f')));
    expect(bed.view()).toMatchObject({ id: ours, phase: 'calling' });
  });
});

describe('messages that do not fit', () => {
  it('change nothing', async () => {
    const call = await talk();
    const before = bed.view();
    const count = bed.sent.length;
    await bed.receive({ call, do: 'answer', answer: 'another' }); // Counts only once.
    await bed.receive({ call, do: 'ringing' });
    await bed.receive({ call, do: 'end', reason: 'hangup' }, 'carol'); // Not her call.
    await bed.receive({ call: id('e'), do: 'end', reason: 'hangup' });
    await bed.receive({ call, do: 'update', number: 1, kind: 'answer', description: 'x' });
    await bed.receive({ ...invite(call) });
    expect(bed.view()).toEqual(before);
    expect(bed.link().accepted).toEqual(['their answer']);
    expect(bed.sent.length).toBe(count + 0);
  });

  it('about a call that is over get an end, so that nobody rings in vain', async () => {
    await bed.receive({ call: id('e'), do: 'ringing' });
    await bed.receive({ call: id('e'), do: 'answer', answer: 'x' });
    await bed.receive({ call: id('e'), do: 'update', number: 1, kind: 'offer', description: 'x' });
    expect(bed.said()).toEqual(['end', 'end']);
    expect(bed.calls.state()).toBeUndefined();
  });
});

describe('the identity check', () => {
  it('ends the call before anything is heard, and leaves a warning', async () => {
    bed.calls.start('bob', 'video');
    await pass();
    await bed.receive({ call: bed.view().id, do: 'answer', answer: 'x' });
    bed.link().events.connection('connected');
    bed.link().events.track('audio', new FakeTrack('audio') as unknown as MediaStreamTrack);
    expect(bed.view().theirs.audio).toBeNull();
    bed.link().events.refused();
    await pass();
    expect(bed.view().end).toBe('refused');
    expect(bed.link().sending).toEqual({});
    expect(bed.refused).toEqual(['bob']);
    expect(bed.live()).toEqual([]);
  });

  it('counts for the whole call: other keys, a block or a removed contact end it', async () => {
    await talk();
    await bed.changed();
    expect(bed.view().phase).toBe('active');
    const them = { ...person('bob'), identityKey: 'another' };
    bed.line.identities.set('bob', { ...identityWith('bob'), them });
    await bed.changed();
    expect(bed.view().end).toBe('unavailable');
    bed.line.identities.set('bob', identityWith('bob'));
    await talk();
    bed.line.identities.delete('bob');
    await bed.changed();
    expect(bed.view().end).toBe('unavailable');
  });
});

describe('keys that change in the middle', () => {
  // The user accepted new keys a moment ago, and #look has not heard of it yet.
  const renewed: CallIdentity = {
    ...identityWith('bob'),
    them: { ...person('bob'), signingKey: 'another' },
  };

  it('end the call when an answer is signed with others than it began with', async () => {
    bed.calls.start('bob', 'voice');
    await pass();
    const { id: call } = bed.view();
    await bed.receive({ call, do: 'answer', answer: 'x' }, 'bob', renewed);
    expect(bed.view().end).toBe('unavailable');
    expect(bed.link().accepted).toEqual([]);
  });

  it('end the call when a new way is signed with others', async () => {
    const call = await talk();
    await bed.receive({ call, do: 'restart' }, 'bob', renewed);
    expect(bed.view().end).toBe('unavailable');
    expect(bed.said()).not.toContain('update');
  });
});

describe('invitations out of order', () => {
  it('never ring twice, and a repeated end changes nothing', async () => {
    for (let i = 0; i < 3; i++) await bed.receive(invite());
    expect(bed.said()).toEqual(['ringing']);
    for (let i = 0; i < 3; i++) {
      await bed.receive({ call: id('b'), do: 'end', reason: 'cancelled' });
    }
    expect(bed.view().end).toBe('missed');
    expect(bed.records).toHaveLength(1);
    expect(bed.said()).toEqual(['ringing']);
  });

  it('count for the limit also with a number that was used before', async () => {
    for (let i = 0; i < 9; i++) {
      await bed.receive(invite());
      bed.calls.decline();
    }
    await pass();
    expect(bed.said().filter((what) => what === 'ringing')).toHaveLength(6);
  });

  it('do not disturb a call that has the same number with someone else', async () => {
    const call = await talk();
    await bed.receive(invite(call), 'carol');
    await bed.receive({ call, do: 'answer', answer: 'x' }, 'carol');
    expect(bed.view()).toMatchObject({ peer: 'bob', phase: 'active' });
    expect(bed.link().accepted).toEqual(['their answer']);
  });

  it('do not bring a call back: an answer after the end only gets an end', async () => {
    bed.calls.start('bob', 'voice');
    await pass();
    const { id: call } = bed.view();
    bed.calls.hangUp();
    await pass();
    await bed.receive({ call, do: 'answer', answer: 'late' });
    expect(bed.view().end).toBe('cancelled');
    expect(bed.link().accepted).toEqual([]);
    expect(bed.sent.at(-1)?.content).toMatchObject({ do: 'end', reason: 'cancelled' });
    expect(bed.live()).toEqual([]);
  });
});

describe('a connection that breaks', () => {
  it('is repaired by the caller with a new way, while the call goes on', async () => {
    const call = await talk();
    bed.link().events.connection('disconnected');
    expect(bed.view().phase).toBe('recovering');
    await pass(3000);
    expect(bed.said()).not.toContain('update');
    await pass(1100);
    expect(bed.sent.at(-1)?.content).toEqual({
      type: 'call',
      call,
      do: 'update',
      number: 1,
      kind: 'offer',
      description: 'offer 2',
    });
    expect(bed.line.relayLogin).toHaveBeenCalledTimes(2);
    await bed.receive({ call, do: 'update', number: 1, kind: 'answer', description: 'new way' });
    expect(bed.link().accepted).toEqual(['their answer', 'new way']);
    bed.link().events.connection('connected');
    expect(bed.view().phase).toBe('active');
    await pass(60_000);
    expect(bed.view().phase).toBe('active');
  });

  it('is tried again, and answers to older tries are ignored', async () => {
    const call = await talk();
    bed.link().events.connection('failed');
    await pass(8100);
    expect(bed.sent.at(-1)?.content).toMatchObject({ do: 'update', number: 2 });
    await bed.receive({ call, do: 'update', number: 1, kind: 'answer', description: 'old' });
    expect(bed.link().accepted).toEqual(['their answer']);
    await bed.receive({ call, do: 'update', number: 2, kind: 'answer', description: 'new' });
    expect(bed.link().accepted).toEqual(['their answer', 'new']);
  });

  it('is repaired at once when the network is back', async () => {
    await talk();
    bed.line.status = 'offline';
    bed.link().events.connection('failed');
    await pass(9000);
    expect(bed.said()).not.toContain('update'); // It could not be sent.
    bed.line.status = 'online';
    await bed.changed();
    expect(bed.said()).toContain('update');
  });

  it('ends the call after 30 seconds', async () => {
    await talk();
    bed.link().events.connection('disconnected');
    await pass(30_100);
    expect(bed.view().end).toBe('lost');
    expect(bed.records[0]).toMatchObject({ result: 'answered', seconds: 30 });
  });

  it('is named as the cause when the other side gives up first', async () => {
    const call = await talk();
    bed.link().events.connection('disconnected');
    await bed.receive({ call, do: 'end', reason: 'hangup' });
    expect(bed.view().end).toBe('lost');
  });

  it('is repaired by the caller when the other side asks, but not too often', async () => {
    const call = await talk();
    const updates = () => bed.said().filter((what) => what === 'update').length;
    await bed.receive({ call, do: 'restart' });
    // An answer may take seconds, and a new offer would make it worthless.
    await pass(5000);
    await bed.receive({ call, do: 'restart' });
    expect(updates()).toBe(1);
    await pass(3000);
    await bed.receive({ call, do: 'restart' });
    expect(updates()).toBe(2);
  });

  it('on the called side asks the caller, and takes only newer ways', async () => {
    await bed.receive(invite());
    bed.calls.accept(false);
    await pass();
    bed.link().events.connection('connected');
    bed.link().events.verified();
    await pass();
    bed.link().events.connection('failed');
    await pass();
    expect(bed.said().at(-1)).toBe('restart');
    const update = { call: id('b'), do: 'update', kind: 'offer' };
    await bed.receive({ ...update, number: 2, description: 'second' });
    expect(bed.sent.at(-1)?.content).toMatchObject({
      do: 'update',
      number: 2,
      kind: 'answer',
      description: 'answer to second',
    });
    const count = bed.sent.length;
    await bed.receive({ ...update, number: 2, description: 'again' });
    await bed.receive({ ...update, number: 1, description: 'first' });
    expect(bed.sent).toHaveLength(count);
  });

  it('on the called side takes only the newest of two ways that arrive together', async () => {
    await bed.receive(invite());
    bed.calls.accept(false);
    await pass();
    bed.link().events.verified();
    await pass();
    const used: string[] = [];
    vi.spyOn(bed.link(), 'answer').mockImplementation((offer) => {
      used.push(offer);
      return Promise.resolve(`answer to ${offer}`);
    });
    // The login for the older one takes longer.
    const login = await bed.line.relayLogin();
    bed.line.relayLogin.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 100, login)),
    );
    const update = { call: id('b'), do: 'update', kind: 'offer' };
    await bed.receive({ ...update, number: 1, description: 'older' });
    await bed.receive({ ...update, number: 2, description: 'newer' });
    await pass(200);
    expect(used).toEqual(['newer']);
  });

  it('is tried again after the browser refused an answer', async () => {
    const call = await talk();
    vi.spyOn(bed.link(), 'accept').mockRejectedValueOnce(new Error('Interrupted'));
    bed.link().events.connection('failed');
    await pass();
    await bed.receive({ call, do: 'update', number: 1, kind: 'answer', description: 'broken' });
    expect(bed.view().phase).toBe('recovering');
    await pass(8100);
    expect(bed.sent.at(-1)?.content).toMatchObject({ do: 'update', kind: 'offer' });
    const { number } = bed.sent.at(-1)?.content as { number: number };
    await bed.receive({ call, do: 'update', number, kind: 'answer', description: 'good' });
    expect(bed.link().accepted).toEqual(['their answer', 'good']);
  });

  it('takes no answer to an older offer while a newer one is made', async () => {
    const call = await talk();
    bed.link().events.connection('failed');
    await pass();
    const login = await bed.line.relayLogin();
    bed.line.relayLogin.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 500, login)),
    );
    await pass(8000);
    await bed.receive({ call, do: 'update', number: 1, kind: 'answer', description: 'old' });
    await pass(600);
    expect(bed.sent.at(-1)?.content).toMatchObject({ do: 'update', number: 2 });
    expect(bed.link().accepted).toEqual(['their answer']);
  });

  it('says nothing more when the call ends while a new way is made', async () => {
    await bed.receive(invite());
    bed.calls.accept(false);
    await pass();
    bed.link().events.verified();
    await pass();
    vi.spyOn(bed.link(), 'answer').mockImplementation(
      () => new Promise((resolve) => setTimeout(resolve, 500, 'too late')),
    );
    const update = { call: id('b'), do: 'update', kind: 'offer', number: 1, description: 'x' };
    await bed.receive(update);
    bed.calls.hangUp();
    await pass(600);
    expect(bed.said()).toEqual(['ringing', 'answer', 'end']);
  });

  it('is shown as weak while it is slow', async () => {
    await talk();
    bed.link().weak = true;
    await pass(3100);
    expect(bed.view().isWeak).toBe(true);
    bed.link().weak = false;
    await pass(3100);
    expect(bed.view().isWeak).toBe(false);
  });
});

describe('microphone and camera', () => {
  it('are turned on and off only here', async () => {
    await talk();
    expect(bed.view()).toMatchObject({ isMuted: false, camera: null });
    bed.calls.setMuted(true);
    expect(bed.tracks[0]?.enabled).toBe(false);
    expect(bed.link().statuses.at(-1)).toEqual({ isMuted: true, hasCamera: false });
    await bed.calls.setCamera(true);
    expect(bed.link().sending['video']).toBe(bed.tracks[1]);
    expect(bed.link().statuses.at(-1)).toEqual({ isMuted: true, hasCamera: true });
    await bed.calls.setCamera(false);
    // The light goes off, too.
    expect(bed.tracks[1]?.readyState).toBe('ended');
    expect(bed.link().sending['video']).toBeNull();
    // What the other side says is only about itself.
    bed.link().events.status({ isMuted: false, hasCamera: true });
    expect(bed.view()).toMatchObject({ isMuted: true, camera: null });
    expect(bed.view().theirs).toMatchObject({ isMuted: false, hasCamera: true });
  });

  it('never stay on when the call ended while they were opened', async () => {
    await talk();
    const opening = bed.calls.setCamera(true);
    bed.calls.hangUp();
    await opening;
    expect(bed.live()).toEqual([]);
  });

  it('never stay on, in whatever moment the call ends while they are opened', async () => {
    const left: string[] = [];
    for (const what of ['call', 'video call', 'accept', 'camera', 'microphone'] as const) {
      // Each step is one turn of the promises after the browser gave the device.
      for (let steps = 0; steps < 12; steps++) {
        const { line, receive } = setUp();
        const tracks: FakeTrack[] = [];
        let endsNow = false;
        const calls = new Calls(line, {
          canCall: true,
          openLink: () => Promise.reject(new Error('Not needed')),
          openDevice: (kind) => {
            const track = new FakeTrack(kind);
            tracks.push(track);
            const opened = Promise.resolve(track as unknown as MediaStreamTrack);
            if (endsNow) {
              let turns = opened.then(() => undefined);
              for (let i = 0; i < steps; i++) turns = turns.then(() => undefined);
              void turns.then(() => {
                calls.hangUp();
              });
            }
            return opened;
          },
        });
        // Without an answer from the relay, the call waits after its devices are open.
        line.relayLogin.mockImplementation(() => new Promise(() => undefined));
        endsNow = what === 'call' || what === 'video call' || what === 'accept';
        if (what === 'accept') {
          await receive(invite());
          calls.accept(true);
        } else {
          calls.start('bob', what === 'video call' ? 'video' : 'voice');
          await pass();
          endsNow = true;
          if (what === 'camera') void calls.setCamera(true);
          if (what === 'microphone') void calls.setMicrophone();
        }
        await pass(10);
        if (tracks.some(({ readyState }) => readyState === 'live')) {
          left.push(`${what}, ${String(steps)}`);
        }
        calls.close();
      }
    }
    expect(left).toEqual([]);
  });

  it('are off when the call ends in any way', async () => {
    for (const end of [
      () => {
        bed.calls.hangUp();
      },
      () => {
        bed.link().events.bye();
      },
      () => {
        bed.link().events.refused();
      },
      () => {
        bed.calls.close();
      },
      () => {
        void bed.receive({ call: bed.view().id, do: 'end', reason: 'failed' });
      },
    ]) {
      bed = setUp();
      await talk('video');
      expect(bed.live()).toEqual(['microphone', 'camera']);
      end();
      await pass();
      expect(bed.live()).toEqual([]);
      expect(bed.link().isClosed).toBe(true);
      expect(bed.records).toHaveLength(1);
    }
  });

  it('that disappear are replaced or reported', async () => {
    await talk('video');
    const [microphone, camera] = bed.tracks;
    microphone?.stop();
    microphone?.dispatchEvent(new Event('ended'));
    await pass();
    expect(bed.link().sending['audio']).toBe(bed.tracks[2]);
    expect(bed.view().problem).toBeNull();
    bed.problems.microphone = 'microphone-missing';
    bed.tracks[2]?.stop();
    bed.tracks[2]?.dispatchEvent(new Event('ended'));
    camera?.stop();
    camera?.dispatchEvent(new Event('ended'));
    await pass();
    expect(bed.view()).toMatchObject({ camera: null, phase: 'active' });
    expect(bed.view().problem).toBe('microphone-missing');
  });

  it('say so when the system has stopped the microphone', async () => {
    await talk();
    bed.tracks[0]?.dispatchEvent(new Event('mute'));
    expect(bed.view().problem).toBe('microphone-paused');
    bed.tracks[0]?.dispatchEvent(new Event('unmute'));
    expect(bed.view().problem).toBeNull();
  });
});

describe('the other camera', () => {
  /** `sides` is what the browser tells about a camera. Firefox tells nothing. */
  const camera = (deviceId: string, ...sides: string[][]) =>
    ({
      deviceId,
      ...(sides[0] ? { getCapabilities: () => ({ facingMode: sides[0] }) } : {}),
    }) as unknown as MediaDeviceInfo;
  const after = (settings: MediaTrackSettings, cameras: MediaDeviceInfo[]) =>
    nextCamera({ getSettings: () => settings } as MediaStreamTrack, cameras);

  it('is the one on the other side of a phone, which may have several there', () => {
    const phone = [
      camera('a', ['user']),
      camera('b', ['environment']),
      camera('c', ['environment']),
    ];
    expect(after({ deviceId: 'a', facingMode: 'user' }, phone)).toEqual({
      facingMode: 'environment',
    });
    expect(after({ deviceId: 'c', facingMode: 'environment' }, phone)).toEqual({
      facingMode: 'user',
    });
    expect(after({ deviceId: 'a', facingMode: 'user' }, [camera('a'), camera('b')])).toEqual({
      facingMode: 'environment',
    });
  });

  it('is the next one of a computer, also if only the built-in one has a side', () => {
    const laptop = [camera('built-in', ['user']), camera('plugged-in', [])];
    expect(after({ deviceId: 'built-in', facingMode: 'user' }, laptop)).toEqual({
      deviceId: { exact: 'plugged-in' },
    });
    expect(after({ deviceId: 'plugged-in' }, laptop)).toEqual({
      deviceId: { exact: 'built-in' },
    });
  });
});
