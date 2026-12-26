/**
 * A small TURN relay (RFC 8656) for the tests, so that they need no other program. It shows what a
 * relay gets to see, and can lose the network at any moment.
 *
 * Never use it for anything else: it has no limits, and passes packets on only within this computer.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { type Socket as UdpSocket, createSocket } from 'node:dgram';
import { type Server, type Socket, createServer } from 'node:net';

const COOKIE = 0x2112a442;
const REALM = 'aegis.test';
const HOST = '127.0.0.1';
const [ALLOCATE, REFRESH, SEND, DATA, PERMISSION, CHANNEL] = [3, 4, 6, 7, 8, 9];
const [MAPPED, USERNAME, INTEGRITY, ERROR, CHANNEL_NUMBER, LIFETIME, PEER, DATA_ATTRIBUTE] = [
  0x20, 0x06, 0x08, 0x09, 0x0c, 0x0d, 0x12, 0x13,
];
const [REALM_ATTRIBUTE, NONCE, RELAYED] = [0x14, 0x15, 0x16];

interface Address {
  address: string;
  port: number;
}

/** One browser that uses the relay, over UDP or TCP. */
interface Client extends Address {
  reply: (packet: Buffer) => void;
  relay?: UdpSocket;
  channels: Map<number, string>;
}

const text = ({ address, port }: Address) => `${address}:${String(port)}`;

function attribute(type: number, value: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(value.length, 2);
  return Buffer.concat([header, value, Buffer.alloc((4 - (value.length % 4)) % 4)]);
}

function addressAttribute(type: number, { address, port }: Address): Buffer {
  const value = Buffer.alloc(8);
  value.writeUInt8(1, 1);
  value.writeUInt16BE(port ^ (COOKIE >>> 16), 2);
  const bytes = Buffer.from(address.split('.').map(Number));
  value.writeUInt32BE((bytes.readUInt32BE() ^ COOKIE) >>> 0, 4);
  return attribute(type, value);
}

function readAddress(value: Buffer): Address {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE((value.readUInt32BE(4) ^ COOKIE) >>> 0);
  return { address: [...bytes].join('.'), port: value.readUInt16BE(2) ^ (COOKIE >>> 16) };
}

function readAttributes(packet: Buffer): Map<number, Buffer> {
  const found = new Map<number, Buffer>();
  for (let at = 20; at + 4 <= packet.length;) {
    const length = packet.readUInt16BE(at + 2);
    found.set(packet.readUInt16BE(at), packet.subarray(at + 4, at + 4 + length));
    at += 4 + length + ((4 - (length % 4)) % 4);
  }
  return found;
}

export class TestRelay {
  /** Everything that it passed on, as it saw it. */
  readonly packets: Buffer[] = [];
  /** The names that were used to log in. */
  readonly usernames = new Set<string>();
  /** The addresses that it was asked to send to. */
  readonly peers = new Set<string>();
  /** Nothing goes through any more, as if the network were gone. */
  isDown = false;
  readonly #secret: string;
  readonly #nonce = randomBytes(8).toString('hex');
  readonly #clients = new Map<string, Client>();
  readonly #udp = createSocket('udp4');
  readonly #tcp: Server;

  private constructor(secret: string) {
    this.#secret = secret;
    this.#udp.on('message', (packet, from) => {
      const client = this.#client(from, 'udp', (reply) => {
        this.#udp.send(reply, from.port, from.address);
      });
      this.#receive(client, packet);
    });
    this.#tcp = createServer((socket) => {
      this.#serve(socket);
    });
  }

  static async start(port: number, secret: string): Promise<TestRelay> {
    const relay = new TestRelay(secret);
    await new Promise<void>((resolve) => relay.#udp.bind(port, HOST, resolve));
    await new Promise<void>((resolve) => relay.#tcp.listen(port, HOST, resolve));
    return relay;
  }

  stop(): void {
    this.forget();
    this.#udp.close();
    this.#tcp.close();
  }

  /** Drops every open connection, as when somebody changes from Wi-Fi to mobile data. */
  forget(): void {
    for (const { relay } of this.#clients.values()) relay?.close();
    this.#clients.clear();
  }

  /** How many connections through it are open. */
  get open(): number {
    return [...this.#clients.values()].filter(({ relay }) => relay).length;
  }

  #client(from: Address, kind: string, reply: Client['reply']): Client {
    const key = `${kind}:${text(from)}`;
    const client = this.#clients.get(key) ?? { ...from, reply, channels: new Map() };
    this.#clients.set(key, client);
    return client;
  }

  #serve(socket: Socket): void {
    const { remoteAddress: address = '', remotePort: port = 0 } = socket;
    let rest = Buffer.alloc(0);
    socket.on('error', () => socket.destroy());
    socket.on('data', (data) => {
      const client = this.#client({ address, port }, 'tcp', (reply) => {
        // Over TCP, every message ends at a multiple of four.
        socket.write(Buffer.concat([reply, Buffer.alloc((4 - (reply.length % 4)) % 4)]));
      });
      rest = Buffer.concat([rest, data]);
      while (rest.length >= 4) {
        const isChannel = rest.readUInt8(0) >= 0x40;
        const length = rest.readUInt16BE(2) + (isChannel ? 4 : 20);
        const padded = Math.ceil(length / 4) * 4;
        if (rest.length < padded) return;
        this.#receive(client, rest.subarray(0, length));
        rest = rest.subarray(padded);
      }
    });
  }

  #receive(client: Client, packet: Buffer): void {
    if (this.isDown || packet.length < 4) return;
    if (packet.readUInt8(0) >= 0x40) {
      const peer = client.channels.get(packet.readUInt16BE(0));
      this.#passOn(client, peer, packet.subarray(4, 4 + packet.readUInt16BE(2)));
      return;
    }
    if (packet.length < 20) return;
    const type = packet.readUInt16BE(0);
    const attributes = readAttributes(packet);
    if (type === (SEND | 0x10)) {
      const [peer, data] = [attributes.get(PEER), attributes.get(DATA_ATTRIBUTE)];
      if (peer && data) this.#passOn(client, text(readAddress(peer)), data);
      return;
    }
    const id = packet.subarray(4, 20);
    if (type === 1) {
      this.#answer(client, 0x101, id, [addressAttribute(MAPPED, client)]);
      return;
    }
    const key = this.#logIn(packet, attributes);
    if (!key) {
      const error = Buffer.concat([Buffer.from([0, 0, 4, 1]), Buffer.from('Unauthorized')]);
      this.#answer(client, type | 0x110, id, [
        attribute(ERROR, error),
        attribute(REALM_ATTRIBUTE, Buffer.from(REALM)),
        attribute(NONCE, Buffer.from(this.#nonce)),
      ]);
      return;
    }
    const lifetime = Buffer.alloc(4);
    lifetime.writeUInt32BE(attributes.get(LIFETIME)?.readUInt32BE() ?? 600);
    const succeed = (...values: Buffer[]) => {
      this.#answer(client, type | 0x100, id, values, key);
    };
    if (type === ALLOCATE) {
      const relay = createSocket('udp4');
      client.relay?.close();
      client.relay = relay;
      relay.on('message', (data, from) => {
        this.#deliver(client, from, data);
      });
      relay.bind(0, HOST, () => {
        succeed(
          addressAttribute(RELAYED, relay.address()),
          addressAttribute(MAPPED, client),
          attribute(LIFETIME, lifetime),
        );
      });
    } else if (type === REFRESH) {
      if (lifetime.readUInt32BE() === 0) {
        client.relay?.close();
        delete client.relay;
      }
      succeed(attribute(LIFETIME, lifetime));
    } else if (type === CHANNEL) {
      this.#note(attributes);
      const [number, peer] = [attributes.get(CHANNEL_NUMBER), attributes.get(PEER)];
      if (number && peer) client.channels.set(number.readUInt16BE(), text(readAddress(peer)));
      succeed();
    } else if (type === PERMISSION) {
      this.#note(attributes);
      succeed();
    }
  }

  #note(attributes: Map<number, Buffer>): void {
    const peer = attributes.get(PEER);
    if (peer) this.peers.add(peer.readUInt8(1) === 1 ? readAddress(peer).address : 'IPv6');
  }

  /** The key of a valid login. The password is an HMAC of the name, as in coturn. */
  #logIn(packet: Buffer, attributes: Map<number, Buffer>): Buffer | undefined {
    const [name, given] = [attributes.get(USERNAME)?.toString(), attributes.get(INTEGRITY)];
    if (name === undefined || !given) return undefined;
    if (attributes.get(NONCE)?.toString() !== this.#nonce) return undefined;
    if (Number(name.split(':')[0]) * 1000 < Date.now()) return undefined;
    const password = createHmac('sha1', this.#secret).update(name).digest('base64');
    const key = createHash('md5').update(`${name}:${REALM}:${password}`).digest();
    // Over everything before it, with the length as if nothing came after.
    const at = given.byteOffset - packet.byteOffset - 4;
    const signed = Buffer.from(packet.subarray(0, at));
    signed.writeUInt16BE(at + 24 - 20, 2);
    if (!createHmac('sha1', key).update(signed).digest().equals(given)) return undefined;
    this.usernames.add(name);
    return key;
  }

  #answer(client: Client, type: number, id: Buffer, values: Buffer[], key?: Buffer): void {
    const body = Buffer.concat(values);
    const header = Buffer.alloc(4);
    header.writeUInt16BE(type, 0);
    header.writeUInt16BE(body.length + (key ? 24 : 0), 2);
    const packet = Buffer.concat([header, id, body]);
    const proof = key ? createHmac('sha1', key).update(packet).digest() : undefined;
    client.reply(proof ? Buffer.concat([packet, attribute(INTEGRITY, proof)]) : packet);
  }

  #passOn(client: Client, peer: string | undefined, data: Buffer): void {
    const [address, port] = peer?.split(':') ?? [];
    if (address !== HOST || !client.relay) return;
    this.packets.push(Buffer.from(data));
    client.relay.send(data, Number(port), address);
  }

  #deliver(client: Client, from: Address, data: Buffer): void {
    if (this.isDown) return;
    const channel = [...client.channels].find(([, peer]) => peer === text(from))?.[0];
    if (channel !== undefined) {
      const header = Buffer.alloc(4);
      header.writeUInt16BE(channel, 0);
      header.writeUInt16BE(data.length, 2);
      client.reply(Buffer.concat([header, data]));
      return;
    }
    const cookie = Buffer.alloc(4);
    cookie.writeUInt32BE(COOKIE);
    this.#answer(client, DATA | 0x10, Buffer.concat([cookie, randomBytes(12)]), [
      addressAttribute(PEER, from),
      attribute(DATA_ATTRIBUTE, data),
    ]);
  }
}
