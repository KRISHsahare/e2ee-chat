/**
 * Voice and video calls between two people. There is never more than one. This decides what happens
 * when, and is the only place that ends a call, which stops the microphone and the camera first.
 *
 * It has no access to keys: the chat client encrypts what it sends, and says who the contact is.
 */
import type {
  CallContent,
  CallIdentity,
  CallMedia,
  CallPerson,
  CallRecord,
  CallSignal,
  RelayLogin,
} from '../client/call-content.ts';
import { CertificateError, type Link, type LinkEvents, type LinkStatus } from './link.ts';
import { type DeviceKind, MediaError, type MediaProblem } from './media.ts';

const RING_MS = 45_000;
const CONNECT_MS = 30_000;
/** Many short gaps repair themselves. */
const PATIENCE_MS = 4000;
const RETRY_MS = 8000;
const GIVE_UP_MS = 30_000;
/** Long enough for an offer and its answer, or a new attempt makes the answer worthless. */
const BETWEEN_RESTARTS_MS = 7000;
const QUALITY_MS = 3000;
const SHOW_END_MS = 4000;
const MAX_INVITES = { count: 6, perMs: 60_000 };

export type Phase =
  /** We called, and the browser may be asking for the microphone. */
  | 'starting'
  | 'calling'
  /** It rings at the other side. */
  | 'ringing'
  /** It rings here. */
  | 'incoming'
  /** Taken, but not yet known who is at the other end. */
  | 'connecting'
  | 'active'
  /** The connection broke, and is being repaired. */
  | 'recovering'
  | 'ended';

/** Why a call is over. */
export type End =
  | 'ended'
  /** They did not take it. We do not learn whether they were busy. */
  | 'declined'
  | 'unanswered'
  | 'cancelled'
  | 'missed'
  | 'lost'
  | 'failed'
  /** The other end does not have the keys of the contact. */
  | 'refused'
  | 'offline'
  | 'no-relay'
  /** They are no longer a contact, are blocked, or have new keys. */
  | 'unavailable'
  | MediaProblem;

/** These need no answer, so they disappear by themselves. */
const PLAIN_ENDS: End[] = ['ended', 'declined', 'unanswered', 'cancelled', 'missed'];

/** What the page shows. A new object after every change. */
export interface Call {
  id: string;
  peer: string;
  isOutgoing: boolean;
  media: CallMedia;
  /** The user has compared the safety number. */
  isCompared: boolean;
  phase: Phase;
  end: End | null;
  connectedAt: number | null;
  isMuted: boolean;
  microphone: MediaStreamTrack | null;
  /** Null while it is off. */
  camera: MediaStreamTrack | null;
  /** Of the other side, once we know who it is. */
  theirs: LinkStatus & { audio: MediaStreamTrack | null; video: MediaStreamTrack | null };
  isWeak: boolean;
  /** Something about our own devices that does not end the call. */
  problem: MediaProblem | null;
}

/** What calls need from the chat client. */
export interface Line {
  readonly status: string;
  serverNow: () => number;
  onCall: (listener: (signal: CallSignal) => void) => () => void;
  subscribe: (listener: () => void) => () => void;
  callIdentity: (peer: string) => Promise<CallIdentity | undefined>;
  sendCall: (peer: string, content: CallContent) => Promise<void>;
  relayLogin: () => Promise<RelayLogin>;
  recordCall: (peer: string, record: CallRecord) => Promise<void>;
  recordRefusedCall: (peer: string) => Promise<void>;
}

/** What calls need from the browser. */
export interface Browser {
  /** Without it, every call here is a missed one. */
  readonly canCall: boolean;
  openLink: (
    relay: RelayLogin,
    about: { call: string; identity: CallIdentity },
    events: LinkEvents,
  ) => Promise<
    Pick<Link, 'renew' | 'offer' | 'answer' | 'accept' | 'send' | 'tell' | 'isWeak' | 'close'>
  >;
  openDevice: (kind: DeviceKind, choice?: MediaTrackConstraints) => Promise<MediaStreamTrack>;
}

type Timer = 'ring' | 'connect' | 'retry' | 'giveUp' | 'quality';

/** One call, with what the page does not need to know. */
interface Run {
  view: Call;
  startedAt: number;
  identity?: CallIdentity;
  link?: Awaited<ReturnType<Browser['openLink']>>;
  /** Their first description, until the user accepts. */
  offer?: string;
  /** They know about this call. */
  isShared: boolean;
  isAnswered: boolean;
  /** Of the newest update. */
  number: number;
  restartedAt: number;
  heard: Pick<Call['theirs'], 'audio' | 'video'>;
  timers: Map<Timer, ReturnType<typeof setTimeout>>;
  isOpeningCamera: boolean;
}

export class Calls {
  readonly #line: Line;
  readonly #browser: Browser;
  readonly #listeners = new Set<() => void>();
  readonly #stops: (() => void)[];
  /** When each contact called lately. */
  readonly #invites = new Map<string, number[]>();
  #run: Run | undefined;
  #dismissTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(line: Line, browser: Browser) {
    this.#line = line;
    this.#browser = browser;
    this.#stops = [
      line.onCall((signal) => {
        this.#hear(signal);
      }),
      line.subscribe(() => {
        this.#look();
      }),
    ];
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  get canCall(): boolean {
    return this.#browser.canCall;
  }

  readonly state = (): Call | undefined => this.#run?.view;

  /** Does nothing during another call. */
  start(peer: string, media: CallMedia): void {
    if (this.#run && !isOver(this.#run)) return;
    const run = this.#begin({ id: newId(), peer, isOutgoing: true, media, phase: 'starting' });
    void this.#place(run);
  }

  accept(withCamera: boolean): void {
    const run = this.#run;
    if (run?.view.phase !== 'incoming') return;
    void this.#take(run, withCamera);
  }

  decline(): void {
    if (this.#run?.view.phase === 'incoming') this.#end(this.#run, 'declined');
  }

  hangUp(): void {
    const run = this.#run;
    if (!run || isOver(run)) return;
    if (run.view.phase === 'incoming') this.decline();
    else this.#end(run, run.view.connectedAt === null ? 'cancelled' : 'ended');
  }

  /** Puts away what is shown about a call that is over. */
  dismiss(): void {
    if (!this.#run || !isOver(this.#run)) return;
    clearTimeout(this.#dismissTimer);
    this.#run = undefined;
    this.#notify();
  }

  setMuted(isMuted: boolean): void {
    const run = this.#run;
    if (!run || isOver(run)) return;
    if (run.view.microphone) run.view.microphone.enabled = !isMuted;
    this.#show(run, { isMuted });
    this.#tell(run);
  }

  /** Turning it off stops the device, so its light goes off. */
  async setCamera(isOn: boolean, choice?: MediaTrackConstraints): Promise<void> {
    const run = this.#run;
    if (!run || isOver(run) || run.isOpeningCamera) return;
    run.view.camera?.stop();
    if (!isOn) {
      this.#show(run, { camera: null, problem: withoutCamera(run.view.problem) });
      this.#tell(run);
      await run.link?.send('video', null);
      return;
    }
    run.isOpeningCamera = true;
    const camera = await this.#open(run, 'camera', choice);
    run.isOpeningCamera = false;
    if (isOver(run)) return;
    this.#show(run, camera ? { problem: withoutCamera(run.view.problem) } : { camera });
    this.#tell(run);
    await run.link?.send('video', camera);
  }

  async setMicrophone(choice?: MediaTrackConstraints): Promise<void> {
    const run = this.#run;
    if (!run || isOver(run)) return;
    const microphone = await this.#open(run, 'microphone', choice);
    if (!microphone || isOver(run)) return; // The old one goes on, if there is one.
    this.#show(run, { problem: null });
    await run.link?.send('audio', microphone);
  }

  /** Ends the call, for example because the app is locked or the page closes. */
  close(): void {
    this.hangUp();
    this.dismiss();
    clearTimeout(this.#dismissTimer);
    for (const stop of this.#stops) stop();
  }

  #begin(
    view: Pick<Call, 'id' | 'peer' | 'isOutgoing' | 'media' | 'phase'>,
    more: Partial<Run> = {},
  ): Run {
    clearTimeout(this.#dismissTimer);
    const run: Run = {
      startedAt: this.#line.serverNow(),
      isShared: false,
      isAnswered: false,
      number: 0,
      restartedAt: 0,
      heard: { audio: null, video: null },
      timers: new Map(),
      isOpeningCamera: false,
      ...more,
      view: {
        ...view,
        isCompared: more.identity?.isCompared ?? false,
        end: null,
        connectedAt: null,
        isMuted: false,
        microphone: null,
        camera: null,
        theirs: { audio: null, video: null, isMuted: false, hasCamera: false },
        isWeak: false,
        problem: null,
      },
    };
    this.#run = run;
    this.#notify();
    return run;
  }

  #show(run: Run, change: Partial<Call>): void {
    run.view = { ...run.view, ...change };
    if (run === this.#run) this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #after(run: Run, timer: Timer, delay: number, action: () => void): void {
    clearTimeout(run.timers.get(timer));
    run.timers.set(timer, setTimeout(action, delay));
  }

  #stop(run: Run, ...timers: Timer[]): void {
    for (const timer of timers) clearTimeout(run.timers.get(timer));
  }

  /** It is encrypted and sent like a message, so a short break of the network does not lose it. */
  #send(run: Pick<Run, 'view'>, content: DistributiveOmit<CallContent, 'type' | 'call'>): void {
    const { peer, id } = run.view;
    void this.#line.sendCall(peer, { type: 'call', call: id, ...content }).catch(() => undefined); // They are no contact any more. Our own side ends by itself.
  }

  // ---- We call

  async #place(run: Run): Promise<void> {
    const { peer, media } = run.view;
    const identity = await this.#line.callIdentity(peer);
    if (isOver(run)) return;
    if (!identity) {
      this.#end(run, 'unavailable');
      return;
    }
    run.identity = identity;
    this.#show(run, { isCompared: identity.isCompared });
    if (this.#line.status !== 'online') {
      this.#end(run, 'offline');
      return;
    }
    // Both before anybody is called.
    if (!(await this.#openMicrophone(run))) return;
    if (media === 'video' && !(await this.#openCamera(run))) {
      if (!isOver(run)) this.#end(run, run.view.problem ?? 'camera-unknown');
      return;
    }
    const offer = await this.#connect(run, identity, (link) => link.offer());
    if (offer === undefined) return;
    run.isShared = true;
    run.startedAt = this.#line.serverNow();
    this.#send(run, { do: 'invite', media, at: run.startedAt, offer });
    this.#show(run, { phase: 'calling' });
    this.#after(run, 'ring', RING_MS, () => {
      this.#end(run, 'unanswered');
    });
  }

  /** The first description of a new connection. Without one the call is over. */
  async #connect(
    run: Run,
    identity: CallIdentity,
    describe: (link: NonNullable<Run['link']>) => Promise<string>,
  ): Promise<string | undefined> {
    try {
      const relay = await this.#line.relayLogin();
      if (isOver(run)) return undefined;
      const about = { call: run.view.id, identity };
      const link = await this.#browser.openLink(relay, about, this.#eventsOf(run));
      if (isOver(run)) {
        link.close();
        return undefined;
      }
      run.link = link;
      const description = await describe(link);
      return isOver(run) ? undefined : description;
    } catch {
      this.#end(run, 'no-relay');
      return undefined;
    }
  }

  // ---- They call

  #invited({ peer, content, identity }: CallSignal & { content: CallContent & { do: 'invite' } }) {
    const { call: id, media, at, offer } = content;
    const now = this.#line.serverNow();
    const recent = (this.#invites.get(peer) ?? []).filter((time) => now - time < MAX_INVITES.perMs);
    if (recent.length >= MAX_INVITES.count) return;
    this.#invites.set(peer, [...recent, now]);

    const missed = () => {
      const record = { isOutgoing: false, media, result: 'missed', at: Math.min(at, now) } as const;
      void this.#line.recordCall(peer, record).catch(() => undefined);
    };
    if (now - at > RING_MS || !this.#browser.canCall) {
      missed();
      return;
    }
    const next = () =>
      this.#begin(
        { id, peer, isOutgoing: false, media, phase: 'incoming' },
        { identity, offer, isShared: true, startedAt: Math.min(at, now) },
      );
    const run = this.#run;
    if (run && !isOver(run)) {
      if (run.view.id === id) return;
      if (run.view.peer === peer && run.view.isOutgoing && !run.isAnswered) {
        // Both called at the same moment. The lower number counts, and both apps know both.
        if (run.view.phase !== 'starting' && run.view.id < id) return;
        const wasSent = run.view.phase !== 'starting';
        const { microphone, camera } = run.view;
        run.view = { ...run.view, ...(wasSent ? { microphone: null, camera: null } : {}) };
        this.#release(run);
        const taken = next();
        // Our user wanted to talk to them anyway.
        if (wasSent) {
          taken.view = { ...taken.view, microphone, camera };
          void this.#take(taken, camera !== null);
        } else this.#ring(taken, now - at);
        return;
      }
      // Looks to them as if we had declined it.
      this.#send({ view: { ...run.view, peer, id } }, { do: 'end', reason: 'declined' });
      missed();
      return;
    }
    this.#ring(next(), now - at);
  }

  #ring(run: Run, age: number): void {
    this.#send(run, { do: 'ringing' });
    this.#after(run, 'ring', RING_MS - Math.max(age, 0), () => {
      this.#end(run, 'missed');
    });
  }

  async #take(run: Run, withCamera: boolean): Promise<void> {
    this.#stop(run, 'ring');
    this.#show(run, { phase: 'connecting' });
    if (!run.view.microphone && !(await this.#openMicrophone(run))) return;
    // Without a camera, it is a call without our picture.
    if (withCamera && !run.view.camera) await this.#openCamera(run);
    const { identity, offer = '' } = run;
    if (isOver(run) || !identity) return;
    const answer = await this.#connect(run, identity, (link) => link.answer(offer));
    if (answer === undefined) return;
    this.#send(run, { do: 'answer', answer });
    this.#waitForConnection(run);
  }

  #waitForConnection(run: Run): void {
    this.#after(run, 'connect', CONNECT_MS, () => {
      this.#end(run, 'failed');
    });
  }

  // ---- During the call

  #hear(signal: CallSignal): void {
    const { peer, content } = signal;
    if (content.do === 'invite') {
      this.#invited({ ...signal, content });
      return;
    }
    const run = this.#run;
    if (!run || isOver(run) || run.view.id !== content.call || run.view.peer !== peer) {
      // They think that this call goes on, for example because we reloaded the page.
      if (content.do === 'ringing' || content.do === 'answer') {
        const view = { peer, id: content.call } as Call;
        this.#send({ view }, { do: 'end', reason: 'cancelled' });
      }
      return;
    }
    // Signed with other keys than the call began with. #look would notice too, but maybe too late.
    if (run.identity && !hasSameKeys(signal.identity.them, run.identity.them)) {
      this.#end(run, 'unavailable');
      return;
    }
    const { isOutgoing, phase } = run.view;
    switch (content.do) {
      case 'ringing':
        if (phase === 'calling') this.#show(run, { phase: 'ringing' });
        break;
      case 'answer':
        if (phase !== 'calling' && phase !== 'ringing') return;
        run.isAnswered = true;
        this.#stop(run, 'ring');
        this.#show(run, { phase: 'connecting' });
        this.#waitForConnection(run);
        void this.#use(run, (link) => link.accept(content.answer));
        break;
      case 'restart':
        if (isOutgoing) void this.#restart(run);
        break;
      case 'update':
        void this.#update(run, content);
        break;
      case 'end':
        this.#endedByThem(run, content.reason);
    }
  }

  #endedByThem(run: Run, reason: 'hangup' | 'declined' | 'cancelled' | 'failed'): void {
    const { isOutgoing, phase, connectedAt } = run.view;
    // They gave up on the same lost connection a moment earlier.
    if (phase === 'recovering') this.#end(run, 'lost', false);
    else if (connectedAt !== null) this.#end(run, 'ended', false);
    else if (phase === 'incoming') this.#end(run, 'missed', false);
    else if (isOutgoing && reason === 'declined') this.#end(run, 'declined', false);
    else this.#end(run, 'failed', false);
  }

  #eventsOf(run: Run): LinkEvents {
    const live =
      <Values extends unknown[]>(action: (...values: Values) => void) =>
      (...values: Values) => {
        if (!isOver(run)) action(...values);
      };
    return {
      connection: live((state) => {
        this.#connectionIs(run, state);
      }),
      verified: live(() => {
        this.#talk(run);
      }),
      refused: live(() => {
        void this.#line.recordRefusedCall(run.view.peer).catch(() => undefined);
        this.#end(run, 'refused');
      }),
      status: live((status) => {
        this.#show(run, { theirs: { ...run.view.theirs, ...status } });
      }),
      bye: live(() => {
        this.#end(run, run.view.connectedAt === null ? 'failed' : 'ended', false);
      }),
      track: live((kind, track) => {
        run.heard = { ...run.heard, [kind]: track };
      }),
    };
  }

  /** We know who it is. Only now is anything sent, heard or seen. */
  #talk(run: Run): void {
    this.#stop(run, 'connect');
    this.#show(run, {
      phase: 'active',
      connectedAt: Date.now(),
      theirs: { ...run.view.theirs, ...run.heard },
    });
    this.#tell(run);
    const { microphone, camera } = run.view;
    void this.#use(run, async (link) => {
      await link.send('audio', microphone);
      if (camera) await link.send('video', camera);
    });
    this.#measure(run);
  }

  #measure(run: Run): void {
    this.#after(run, 'quality', QUALITY_MS, () => {
      void run.link
        ?.isWeak()
        .then((isWeak) => {
          if (isOver(run)) return;
          if (isWeak !== run.view.isWeak) this.#show(run, { isWeak });
          this.#measure(run);
        })
        .catch(() => undefined);
    });
  }

  #tell(run: Run): void {
    const { isMuted, microphone, camera } = run.view;
    run.link?.tell({ isMuted: isMuted || !microphone, hasCamera: camera !== null });
  }

  #connectionIs(run: Run, state: RTCPeerConnectionState): void {
    const { phase } = run.view;
    if (state === 'connected' && phase === 'recovering') {
      this.#stop(run, 'retry', 'giveUp');
      this.#show(run, { phase: 'active' });
    }
    if (state !== 'disconnected' && state !== 'failed') return;
    if (phase === 'connecting') {
      if (state === 'failed') this.#end(run, 'failed');
      return;
    }
    if (phase === 'active') {
      this.#show(run, { phase: 'recovering' });
      this.#after(run, 'giveUp', GIVE_UP_MS, () => {
        this.#end(run, 'lost');
      });
    }
    this.#repair(run, state === 'failed' ? 0 : PATIENCE_MS);
  }

  /** Looks for another way after a while, and again until there is one. */
  #repair(run: Run, delay: number): void {
    const act = () => {
      if (run.view.phase !== 'recovering') return;
      this.#repair(run, RETRY_MS);
      if (this.#line.status !== 'online') return; // Tried as soon as it is, see #look.
      if (run.view.isOutgoing) void this.#restart(run);
      else this.#send(run, { do: 'restart' });
    };
    if (delay === 0) act();
    else this.#after(run, 'retry', delay, act);
  }

  async #restart(run: Run): Promise<void> {
    if (run.view.connectedAt === null) return;
    if (Date.now() - run.restartedAt < BETWEEN_RESTARTS_MS) return;
    run.restartedAt = Date.now();
    run.number += 1;
    const { number } = run;
    await this.#use(run, async (link) => {
      link.renew(await this.#line.relayLogin());
      const description = await link.offer();
      if (!isOver(run) && number === run.number) {
        this.#send(run, { do: 'update', number, kind: 'offer', description });
      }
    });
  }

  async #update(run: Run, { number, kind, description }: CallContent & { do: 'update' }) {
    if (run.view.connectedAt === null || (kind === 'answer') !== run.view.isOutgoing) return;
    if (kind === 'answer') {
      if (number !== run.number) return;
      run.number += 1; // Counts once.
      await this.#use(run, (link) => link.accept(description));
      return;
    }
    if (number <= run.number) return;
    run.number = number;
    await this.#use(run, async (link) => {
      link.renew(await this.#line.relayLogin());
      if (number !== run.number) return; // A newer one came in the meantime.
      const answer = await link.answer(description);
      if (!isOver(run) && number === run.number) {
        this.#send(run, { do: 'update', number, kind: 'answer', description: answer });
      }
    });
  }

  /** Without a working connection, the timers decide when the call is over. */
  async #use(
    run: Run,
    action: (link: NonNullable<Run['link']>) => Promise<unknown>,
  ): Promise<void> {
    if (!run.link || isOver(run)) return;
    try {
      await action(run.link);
    } catch (error) {
      // Another certificate in the middle of a call is never an accident.
      if (isOver(run) || !(error instanceof CertificateError)) return;
      void this.#line.recordRefusedCall(run.view.peer).catch(() => undefined);
      this.#end(run, 'refused');
    }
  }

  /** Something changed in the chat client: the network, a block, or the keys of the contact. */
  #look(): void {
    const run = this.#run;
    if (!run?.identity || isOver(run)) return;
    if (run.view.phase === 'recovering' && this.#line.status === 'online') {
      if (Date.now() - run.restartedAt >= BETWEEN_RESTARTS_MS) this.#repair(run, 0);
    }
    const { them } = run.identity;
    void this.#line
      .callIdentity(run.view.peer)
      .then((now) => {
        if (isOver(run)) return;
        if (!now || !hasSameKeys(now.them, them)) this.#end(run, 'unavailable');
        else if (now.isCompared !== run.view.isCompared) {
          this.#show(run, { isCompared: now.isCompared });
        }
      })
      .catch(() => undefined); // The storage was closed, and so is this call in a moment.
  }

  // ---- Devices

  async #openMicrophone(run: Run): Promise<boolean> {
    const microphone = await this.#open(run, 'microphone');
    if (!microphone && !isOver(run)) this.#end(run, run.view.problem ?? 'microphone-unknown');
    return microphone !== null;
  }

  async #openCamera(run: Run): Promise<boolean> {
    return (await this.#open(run, 'camera')) !== null;
  }

  /**
   * Null if it cannot be used, or the call ended in the meantime. The call gets the device at once,
   * because it can end before whoever asked for it goes on, and then nobody would stop it.
   */
  async #open(
    run: Run,
    kind: DeviceKind,
    choice?: MediaTrackConstraints,
  ): Promise<MediaStreamTrack | null> {
    if (isOver(run)) return null;
    try {
      const track = await this.#browser.openDevice(kind, choice);
      if (isOver(run)) {
        track.stop();
        return null;
      }
      this.#watch(run, kind, track);
      run.view[kind]?.stop();
      if (kind === 'microphone') track.enabled = !run.view.isMuted;
      this.#show(run, { [kind]: track });
      return track;
    } catch (error) {
      const problem = error instanceof MediaError ? error.problem : (`${kind}-unknown` as const);
      if (!isOver(run)) this.#show(run, { problem });
      return null;
    }
  }

  /** A device can be unplugged or taken away by the system. */
  #watch(run: Run, kind: DeviceKind, track: MediaStreamTrack): void {
    const isUsed = () => !isOver(run) && run.view[kind] === track;
    track.addEventListener('ended', () => {
      if (!isUsed()) return;
      this.#show(run, { [kind]: null });
      this.#tell(run);
      if (kind === 'microphone') void this.setMicrophone();
      else if (!run.view.problem) this.#show(run, { problem: 'camera-missing' });
    });
    if (kind === 'camera') return;
    track.addEventListener('mute', () => {
      if (isUsed()) this.#show(run, { problem: 'microphone-paused' });
    });
    track.addEventListener('unmute', () => {
      if (isUsed() && run.view.problem === 'microphone-paused') this.#show(run, { problem: null });
    });
  }

  // ---- The end

  /** The one way out of every call. */
  #end(run: Run, end: End, tellThem = true): void {
    if (isOver(run)) return;
    const { isOutgoing, media, connectedAt, phase, peer } = run.view;
    this.#release(run);
    if (run.isShared && tellThem) {
      const wasTaken = isOutgoing || connectedAt !== null || end === 'failed' || end === 'refused';
      const reason =
        connectedAt !== null
          ? 'hangup'
          : !wasTaken
            ? 'declined'
            : end === 'cancelled' || end === 'unanswered'
              ? 'cancelled'
              : 'failed';
      this.#send(run, { do: 'end', reason });
    }
    if (run.isShared) {
      const result =
        connectedAt !== null
          ? 'answered'
          : end === 'declined' || end === 'missed'
            ? end
            : end === 'cancelled' || end === 'unanswered'
              ? isOutgoing
                ? 'unanswered'
                : 'declined'
              : phase === 'incoming'
                ? 'missed'
                : 'failed';
      const seconds =
        connectedAt === null ? {} : { seconds: Math.round((Date.now() - connectedAt) / 1000) };
      const record = { isOutgoing, media, result, ...seconds, at: run.startedAt } as const;
      void this.#line.recordCall(peer, record).catch(() => undefined);
    }
    this.#show(run, { phase: 'ended', end });
    if (PLAIN_ENDS.includes(end)) {
      this.#dismissTimer = setTimeout(() => {
        if (run === this.#run) this.dismiss();
      }, SHOW_END_MS);
    }
  }

  /** Nothing is heard, seen or sent any more. */
  #release(run: Run): void {
    run.view.microphone?.stop();
    run.view.camera?.stop();
    run.link?.close();
    this.#stop(run, ...run.timers.keys());
    run.view = {
      ...run.view,
      phase: 'ended',
      microphone: null,
      camera: null,
      theirs: { ...run.view.theirs, audio: null, video: null },
    };
  }
}

type DistributiveOmit<Type, Keys extends PropertyKey> = Type extends unknown
  ? Omit<Type, Keys>
  : never;

const hasSameKeys = (one: CallPerson, other: CallPerson): boolean =>
  one.identityKey === other.identityKey && one.signingKey === other.signingKey;

const isOver = (run: Run): boolean => run.view.phase === 'ended';

const withoutCamera = (problem: MediaProblem | null): MediaProblem | null =>
  problem?.startsWith('camera') ? null : problem;

const newId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
