/**
 * One encrypted connection to the other browser, through the relay. The browser agrees on the keys
 * (DTLS-SRTP), and only accepts the certificate that was named in an encrypted message. Nothing in
 * between has a key, so there is no second encryption. See docs/CALLING_ARCHITECTURE.md.
 */
import {
  type CallIdentity,
  type RelayLogin,
  cleanDescription,
  fingerprintOf,
  hasRelay,
  sharedWays,
  withoutWays,
} from '../client/call-content.ts';

/** How long the ways through the relay may take, and how long we wait for more after the first. */
const GATHER_MS = 10_000;
const MORE_WAYS_MS = 500;
/** The other side has to say who it is by then. */
const CHECK_MS = 5000;
const MAX_CHANNEL_TEXT = 4096;
const MAX_VIDEO_BITS = 1_200_000;
const WEAK_ROUND_TRIP_S = 0.6;
const WEAK_LOSS = 0.08;

export interface LinkStatus {
  isMuted: boolean;
  hasCamera: boolean;
}

export interface LinkEvents {
  connection: (state: RTCPeerConnectionState) => void;
  /** The other side has the keys of the contact, and means this call. */
  verified: () => void;
  /** It does not. */
  refused: () => void;
  status: (status: LinkStatus) => void;
  bye: () => void;
  track: (kind: 'audio' | 'video', track: MediaStreamTrack) => void;
}

/** A description has another certificate than the ones before it. */
export class CertificateError extends Error {}

export class Link {
  readonly #connection: RTCPeerConnection;
  readonly #channel: RTCDataChannel;
  readonly #events: LinkEvents;
  /** What we say about this call, and what the other side has to say. */
  readonly #ours: string;
  readonly #theirs: string;
  #isVerified = false;
  #isClosed = false;
  #checkTimer: ReturnType<typeof setTimeout> | undefined;
  /** Of the certificate in the first description. It never changes within a call. */
  #fingerprint: string | undefined;
  #lost = { packets: 0, received: 0 };
  #lastAnswer: Promise<unknown> = Promise.resolve();

  static async open(
    relay: RelayLogin,
    { call, identity: { us, them } }: { call: string; identity: CallIdentity },
    events: LinkEvents,
  ): Promise<Link> {
    // New for every call and only in memory, so that nobody can open a recorded call later.
    const kind: EcKeyGenParams = { name: 'ECDSA', namedCurve: 'P-256' };
    const certificate = await RTCPeerConnection.generateCertificate(kind);
    const connection = new RTCPeerConnection({
      ...waysThrough(relay),
      bundlePolicy: 'max-bundle',
      certificates: [certificate],
    });
    // Binds the connection to both people and this call. Otherwise a contact of both could connect
    // two people who each believe that they talk to that contact (RFC 8844).
    const check = (from: typeof us, to: typeof us) =>
      JSON.stringify(
        [call, from, to].map((part) => (typeof part === 'string' ? part : keysOf(part))),
      );
    return new Link(connection, events, check(us, them), check(them, us));
  }

  private constructor(
    connection: RTCPeerConnection,
    events: LinkEvents,
    ours: string,
    theirs: string,
  ) {
    this.#connection = connection;
    this.#events = events;
    this.#ours = ours;
    this.#theirs = theirs;
    this.#channel = connection.createDataChannel('call', { negotiated: true, id: 0 });
    this.#channel.onopen = () => {
      this.#say({ check: ours });
      this.#checkTimer = setTimeout(() => {
        if (!this.#isVerified) this.#events.connection('failed');
      }, CHECK_MS);
    };
    this.#channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      this.#hear(data);
    };
    // Also when the other page was closed or reloaded. Firefox closes it after a lost connection too,
    // which is not a goodbye.
    this.#channel.onclose = () => {
      if (!this.#isClosed && connection.connectionState !== 'failed') this.#events.bye();
    };
    connection.onconnectionstatechange = () => {
      if (!this.#isClosed) this.#events.connection(connection.connectionState);
    };
    connection.ontrack = ({ track }) => {
      this.#events.track(track.kind === 'video' ? 'video' : 'audio', track);
    };
  }

  // shortcut: Firefox cannot repair a connection that it reported as failed, so the call ends as lost.
  // A new connection within the call would need a design for its new certificate.
  /** Uses another login for the relay from now on. */
  renew(relay: RelayLogin): void {
    this.#connection.setConfiguration({
      ...this.#connection.getConfiguration(),
      ...waysThrough(relay),
    });
  }

  /** The first one, or later one with new ways for the same connection. */
  async offer(): Promise<string> {
    const connection = this.#connection;
    if (connection.getTransceivers().length === 0) {
      // Both have a place from the start, so that a camera can be turned on without a new offer, and
      // the server cannot tell a voice call from a video call. Nothing is sent yet.
      for (const kind of ['audio', 'video'] as const) {
        prefer(connection.addTransceiver(kind, { direction: 'sendrecv' }), kind);
      }
    }
    await connection.setLocalDescription(await connection.createOffer({ iceRestart: true }));
    return this.#describe();
  }

  /** One after the other. Between two offers, the browser would answer the second with an offer. */
  async answer(offer: string): Promise<string> {
    const answered = this.#lastAnswer.then(() => this.#answer(offer));
    this.#lastAnswer = answered.catch(() => undefined);
    await answered;
    const ours = await this.#describe();
    await this.#addWays(offer);
    return ours;
  }

  async #answer(offer: string): Promise<void> {
    await this.#setTheirs('offer', offer);
    for (const transceiver of this.#connection.getTransceivers()) {
      prefer(transceiver, transceiver.receiver.track.kind === 'video' ? 'video' : 'audio');
      transceiver.direction = 'sendrecv';
    }
    await this.#connection.setLocalDescription();
  }

  async accept(answer: string): Promise<void> {
    await this.#setTheirs('answer', answer);
    await this.#addWays(answer);
  }

  async #setTheirs(type: 'offer' | 'answer', sdp: string): Promise<void> {
    const fingerprint = fingerprintOf(sdp);
    this.#fingerprint ??= fingerprint;
    if (fingerprint === '' || fingerprint !== this.#fingerprint) {
      throw new CertificateError('The other side has another certificate than before');
    }
    await this.#connection.setRemoteDescription({ type, sdp: withoutWays(sdp) });
  }

  /** Only those to our own relay, which we know once it gave us a place. */
  async #addWays(theirs: string): Promise<void> {
    const ours = cleanDescription(this.#connection.localDescription?.sdp ?? '') ?? '';
    for (const candidate of sharedWays(theirs, ours)) {
      // The first part, whose connection all others use.
      await this.#connection.addIceCandidate({ candidate, sdpMLineIndex: 0 });
    }
  }

  /** Our description once it has a way through the relay. */
  async #describe(): Promise<string> {
    const connection = this.#connection;
    const current = () => cleanDescription(connection.localDescription?.sdp ?? '');
    const isReady = () => hasRelay(current() ?? '');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, GATHER_MS);
      const lookAgain = () => {
        if (isReady()) setTimeout(resolve, MORE_WAYS_MS);
      };
      // An earlier round can still say "complete", even after this one began. So it has to stay so.
      connection.addEventListener('icegatheringstatechange', () => {
        setTimeout(() => {
          if (connection.iceGatheringState !== 'complete') return;
          clearTimeout(timer);
          resolve();
        }, MORE_WAYS_MS);
      });
      connection.addEventListener('icecandidate', lookAgain);
      lookAgain();
    });
    const description = current();
    if (!description || !hasRelay(description)) throw new Error('The relay does not answer');
    return description;
  }

  /** Sends sound or picture, or nothing any more. Only used once the other side is verified. */
  async send(kind: 'audio' | 'video', track: MediaStreamTrack | null): Promise<void> {
    if (!this.#isVerified || this.#isClosed) return;
    const sender = this.#connection
      .getTransceivers()
      .find(({ receiver }) => receiver.track.kind === kind)?.sender;
    if (!sender) return;
    await sender.replaceTrack(track);
    if (kind === 'audio' || !track) return;
    const parameters = sender.getParameters();
    const [encoding] = parameters.encodings;
    if (!encoding) return;
    encoding.maxBitrate = MAX_VIDEO_BITS;
    await sender.setParameters(parameters);
  }

  tell(status: LinkStatus): void {
    this.#say({ status });
  }

  /** Whether the other side hears us late or with gaps, or we them. */
  async isWeak(): Promise<boolean> {
    let roundTrip = 0;
    let lossThere = 0;
    const now = { packets: 0, received: 0 };
    for (const report of (await this.#connection.getStats()).values() as Iterable<
      Record<string, unknown>
    >) {
      if (report['type'] === 'remote-inbound-rtp') {
        roundTrip = Math.max(roundTrip, Number(report['roundTripTime'] ?? 0));
        lossThere = Math.max(lossThere, Number(report['fractionLost'] ?? 0));
      }
      if (report['type'] === 'inbound-rtp') {
        now.packets += Math.max(0, Number(report['packetsLost'] ?? 0));
        now.received += Number(report['packetsReceived'] ?? 0);
      }
    }
    const [lost, received] = [now.packets - this.#lost.packets, now.received - this.#lost.received];
    this.#lost = now;
    const lossHere = lost + received > 0 ? lost / (lost + received) : 0;
    return roundTrip > WEAK_ROUND_TRIP_S || lossThere > WEAK_LOSS || lossHere > WEAK_LOSS;
  }

  close(): void {
    if (this.#isClosed) return;
    if (this.#isVerified) this.#say({ bye: true });
    this.#isClosed = true;
    clearTimeout(this.#checkTimer);
    this.#connection.close();
  }

  #say(message: object): void {
    if (this.#channel.readyState === 'open') this.#channel.send(JSON.stringify(message));
  }

  /** Until it has said who it is, the other side can say nothing else. */
  #hear(data: unknown): void {
    if (this.#isClosed) return;
    const message = parse(data);
    if (!this.#isVerified) {
      if (message['check'] === this.#theirs && this.#ours !== this.#theirs) {
        this.#isVerified = true;
        this.#events.verified();
      } else this.#events.refused();
      return;
    }
    if (message['bye'] === true) this.#events.bye();
    const { isMuted, hasCamera } = (message['status'] ?? {}) as Record<string, unknown>;
    if (typeof isMuted === 'boolean' && typeof hasCamera === 'boolean') {
      this.#events.status({ isMuted, hasCamera });
    }
  }
}

const keysOf = ({ username, identityKey, signingKey }: CallIdentity['us']) => [
  username,
  identityKey,
  signingKey,
];

function parse(data: unknown): Record<string, unknown> {
  if (typeof data !== 'string' || data.length > MAX_CHANNEL_TEXT) return {};
  try {
    const value: unknown = JSON.parse(data);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Never a direct way, which would show each of the two the address of the other. */
const waysThrough = ({ urls, username, credential }: RelayLogin): RTCConfiguration => ({
  iceServers: [{ urls, username, credential }],
  iceTransportPolicy: 'relay',
});

/** Only the codecs that the other side accepts, see cleanDescription. */
function prefer(transceiver: RTCRtpTransceiver, kind: 'audio' | 'video'): void {
  const wanted = kind === 'audio' ? ['audio/opus'] : ['video/VP8', 'video/rtx'];
  const codecs = RTCRtpReceiver.getCapabilities(kind)?.codecs ?? [];
  transceiver.setCodecPreferences(codecs.filter(({ mimeType }) => wanted.includes(mimeType)));
}
