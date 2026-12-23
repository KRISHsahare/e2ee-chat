import { describe, expect, it } from 'vitest';
import { decrypt } from './aes-gcm.ts';
import { type Bytes, concatBytes, fromUtf8, utf8 } from './bytes.ts';
import { DecryptionError, InvalidPublicKeyError } from './errors.ts';
import { acceptHandshake, startHandshake } from './handshake.ts';
import { advanceChain, deriveSharedSecret } from './key-derivation.ts';
import { importEcdhPublicKey } from './keys.ts';
import {
  type MessageContext,
  type SessionReference,
  openMessage,
  parseMessage,
  sealMessage,
} from './message.ts';
import {
  MAX_SKIPPED_KEYS,
  type RatchetHeader,
  type RatchetState,
  acceptRatchet,
  expireSkippedKeys,
  nextSendingKey,
  receivingKeyFor,
  startRatchet,
} from './ratchet.ts';
import { createUser, hex, importAesKey, isSameKey, seededRandom } from './test-helpers.ts';

/** One side of a conversation, which saves its state only when an operation succeeds. */
class Person {
  state: RatchetState;
  readonly sending: MessageContext;
  readonly receiving: MessageContext;
  readonly session: SessionReference;

  constructor(state: RatchetState, sending: MessageContext, session: SessionReference) {
    this.state = state;
    this.sending = sending;
    this.receiving = {
      senderId: sending.recipientId,
      recipientId: sending.senderId,
      sender: sending.recipient,
      recipient: sending.sender,
    };
    this.session = session;
  }

  async seal(text: string): Promise<Bytes> {
    const { message, state } = await sealMessage(this.state, this.sending, this.session, text);
    this.state = state;
    return message;
  }

  async open(message: Bytes): Promise<string> {
    const { text, state } = await openMessage(this.state, this.receiving, message);
    this.state = state;
    return text;
  }

  /** A thief's copy, which changes independently of the original. */
  stolenCopy(): Person {
    return new Person(structuredClone(this.state), this.sending, this.session);
  }
}

/** Alice and Bob after the handshake. Only Alice can send. */
async function startChat() {
  const [alice, bob] = await Promise.all([createUser(), createUser()]);
  const started = await startHandshake(alice.own, bob.bundle);
  const accepted = await acceptHandshake(bob.own, bob.prekeys, started.handshake);
  const { publicKey } = bob.bundle.signedPrekey;
  const session = { type: 'session', sessionId: started.sessionId } as const;
  const toBob = {
    senderId: 'alice',
    recipientId: 'bob',
    sender: alice.own.identity,
    recipient: bob.own.identity,
  };
  const aliceState = await startRatchet(started.secret, publicKey);
  const bobKeyPair = { publicKey, privateKey: bob.prekeys.signedPrekey };
  const bobState = await acceptRatchet(accepted.secret, bobKeyPair);
  const alicePerson = new Person(aliceState, toBob, session);
  return { alice: alicePerson, bob: new Person(bobState, alicePerson.receiving, session) };
}

/** Alice and Bob after each has sent one message. */
async function startedChat() {
  const chat = await startChat();
  await chat.bob.open(await chat.alice.seal('Hi Bob'));
  await chat.alice.open(await chat.bob.seal('Hi Alice'));
  return chat;
}

const ratchetOf = (message: Bytes): RatchetHeader => parseMessage(message).header.ratchet;

describe('chain step', () => {
  it('gives the HMAC-SHA-256 results that the specification asks for', async () => {
    // The key of RFC 4231 test case 1 is shorter, so the expected values come from a second,
    // direct use of HMAC, whose own correctness that test case confirms.
    const hmac = async (key: Bytes, data: Bytes) =>
      new Uint8Array(
        await crypto.subtle.sign(
          'HMAC',
          await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
            'sign',
          ]),
          data,
        ),
      );
    expect(await hmac(hex('0b'.repeat(20)), utf8('Hi There'))).toEqual(
      hex('b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7'),
    );

    const chain = crypto.getRandomValues(new Uint8Array(32));
    const chainKey = await crypto.subtle.importKey(
      'raw',
      chain,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const first = await advanceChain(chainKey);
    const second = await advanceChain(first.chainKey);
    const nextChain = await hmac(chain, new Uint8Array([2]));
    const expected = [
      await hmac(chain, new Uint8Array([1])),
      await hmac(nextChain, new Uint8Array([1])),
    ];
    expect(await isSameKey(first.messageKey, await importAesKey(expected[0] ?? chain))).toBe(true);
    expect(await isSameKey(second.messageKey, await importAesKey(expected[1] ?? chain))).toBe(true);
    for (const key of [first.messageKey, first.chainKey]) expect(key.extractable).toBe(false);
  });
});

describe('Diffie-Hellman step', () => {
  it('derives the keys with HKDF, with the root key as salt', async () => {
    const { alice, bob } = await startChat();
    const before = bob.state;
    const message = await alice.seal('hi');
    const { ratchetKey } = ratchetOf(message);

    // Calculated here from the specification, using Bob's private key.
    const secret = await deriveSharedSecret(
      before.ownKeyPair.privateKey,
      await importEcdhPublicKey(ratchetKey),
    );
    const hkdf = { name: 'HKDF', hash: 'SHA-256', salt: before.rootKey };
    const chainKey = await crypto.subtle.deriveKey(
      { ...hkdf, info: utf8('e2ee-chat/v3/ratchet/chain-key') },
      secret,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign'],
    );
    const messageKey = await crypto.subtle.sign('HMAC', chainKey, new Uint8Array([1]));
    const parsed = parseMessage(message);
    const { sender, recipient } = alice.sending;
    const aad = concatBytes(
      parsed.headerBytes,
      sender.identityKey,
      sender.signingKey,
      recipient.identityKey,
      recipient.signingKey,
    );
    const plaintext = await decrypt(await importAesKey(new Uint8Array(messageKey)), parsed, aad);
    expect(fromUtf8(plaintext)).toBe('hi');
  });

  it('uses a new key pair whenever the conversation changes direction, and only then', async () => {
    const { alice, bob } = await startChat();
    const keys: string[] = [];
    const deliver = async (from: Person, to: Person) => {
      const message = await from.seal('x');
      await to.open(message);
      keys.push(String(ratchetOf(message).ratchetKey));
    };
    for (let round = 0; round < 3; round++) {
      await deliver(alice, bob);
      await deliver(alice, bob);
      await deliver(bob, alice);
      await deliver(bob, alice);
    }
    expect(new Set(keys).size).toBe(6);
    for (let index = 0; index < keys.length; index += 2) expect(keys[index]).toBe(keys[index + 1]);
  });

  it('creates private keys that cannot be exported', async () => {
    const { alice, bob } = await startedChat();
    for (const { state } of [alice, bob]) {
      const { ownKeyPair, sending, receiving } = state;
      for (const key of [ownKeyPair.privateKey, sending?.key, receiving?.key]) {
        expect(key?.extractable).toBe(false);
      }
    }
  });
});

describe('conversations', () => {
  it('work for a long two-way chat, with a different key for every message', async () => {
    const { alice, bob } = await startChat();
    const random = seededRandom(1);
    const positions = new Set<string>();
    for (let count = 0; count < 500; count++) {
      // Alice has to write first. After that, anyone may write at any moment.
      const [from, to] = count === 0 || random() < 0.5 ? [alice, bob] : [bob, alice];
      const message = await from.seal(`Message ${String(count)}`);
      const { ratchetKey, counter } = ratchetOf(message);
      positions.add(`${String(ratchetKey)}/${String(counter)}`);
      expect(await to.open(message)).toBe(`Message ${String(count)}`);
    }
    expect(positions.size).toBe(500);
    expect(alice.state.skippedKeys).toEqual([]);
    expect(bob.state.skippedKeys).toEqual([]);
  });

  it.each([1, 2, 3, 4, 5])(
    'survive random reordering and dropped messages (seed %i)',
    async (seed) => {
      const { alice, bob } = await startedChat();
      const random = seededRandom(seed);
      /** Messages on their way to each person. */
      const inFlight = new Map<Person, { text: string; message: Bytes }[]>([
        [alice, []],
        [bob, []],
      ]);
      const opened: Bytes[] = [];
      let dropped = 0;
      let sent = 0;

      const deliverOne = async (to: Person) => {
        const queue = inFlight.get(to) ?? [];
        const [next] = queue.splice(Math.floor(random() * queue.length), 1);
        if (!next) return;
        if (random() < 0.15) {
          dropped += 1;
          return;
        }
        expect(await to.open(next.message)).toBe(next.text);
        if (to === bob) opened.push(next.message);
      };
      for (let step = 0; step < 300; step++) {
        const [from, to] = random() < 0.5 ? [alice, bob] : [bob, alice];
        if (random() < 0.5) {
          const text = `Message ${String(sent++)}`;
          inFlight.get(to)?.push({ text, message: await from.seal(text) });
        } else {
          await deliverOne(to);
        }
      }
      for (const [to, queue] of inFlight) while (queue.length > 0) await deliverOne(to);

      expect(dropped).toBeGreaterThan(5);
      // Whatever still has a stored key was dropped. Nothing else is left behind.
      const stored = alice.state.skippedKeys.length + bob.state.skippedKeys.length;
      expect(stored).toBeGreaterThan(0);
      expect(stored).toBeLessThanOrEqual(dropped);
      for (const message of opened) {
        await expect(bob.open(message)).rejects.toThrow(DecryptionError);
      }
    },
  );
});

describe('skipped keys', () => {
  it('are deleted once used', async () => {
    const { alice, bob } = await startedChat();
    const [first, second, third] = [
      await alice.seal('1'),
      await alice.seal('2'),
      await alice.seal('3'),
    ];
    expect(await bob.open(third)).toBe('3');
    expect(bob.state.skippedKeys).toHaveLength(2);
    expect(await bob.open(first)).toBe('1');
    expect(await bob.open(second)).toBe('2');
    expect(bob.state.skippedKeys).toEqual([]);
  });

  it('expire, and then the message cannot be read any more', async () => {
    const { alice, bob } = await startedChat();
    const [old, late] = [await alice.seal('old'), await alice.seal('late')];
    await bob.open(await alice.seal('newest'));
    const now = Date.now();
    const [oldKey, lateKey] = bob.state.skippedKeys;
    if (!oldKey || !lateKey) throw new Error('No keys were skipped');
    // A key from before there were dates gets its time from now on.
    const { skippedAt: _, ...undated } = lateKey;
    bob.state = { ...bob.state, skippedKeys: [{ ...oldKey, skippedAt: now - 1000 }, undated] };
    bob.state = expireSkippedKeys(bob.state, now - 500);
    expect(bob.state.skippedKeys).toHaveLength(1);
    await expect(bob.open(old)).rejects.toThrow(DecryptionError);
    expect(await bob.open(late)).toBe('late');
  });

  it('cover an old chain after the conversation has changed direction', async () => {
    const { alice, bob } = await startedChat();
    const late = await alice.seal('late');
    await alice.open(await bob.seal('meanwhile'));
    expect(await bob.open(await alice.seal('new chain'))).toBe('new chain');
    expect(await bob.open(late)).toBe('late');
    expect(bob.state.skippedKeys).toEqual([]);
  });

  it('are limited for a single message', async () => {
    const { alice, bob } = await startedChat();
    for (let count = 0; count < MAX_SKIPPED_KEYS; count++) {
      alice.state = (await nextSendingKey(alice.state)).state;
    }
    const atLimit = alice.stolenCopy();
    alice.state = (await nextSendingKey(alice.state)).state;
    const before = bob.state;
    await expect(bob.open(await alice.seal('too far'))).rejects.toThrow('skips too many');
    expect(bob.state).toBe(before);
    expect(await bob.open(await atLimit.seal('just allowed'))).toBe('just allowed');
    expect(bob.state.skippedKeys).toHaveLength(MAX_SKIPPED_KEYS);

    // The total is limited too, and the oldest key goes first.
    await atLimit.seal('skipped');
    await bob.open(await atLimit.seal('one more'));
    expect(bob.state.skippedKeys).toHaveLength(MAX_SKIPPED_KEYS);
    expect(bob.state.skippedKeys[0]?.counter).toBe(1);
  });

  it('are limited for both chains together, without doing the work first', async () => {
    const { alice, bob } = await startedChat();
    const { publicKey: ratchetKey } = (await startedChat()).alice.state.ownKeyPair;
    const half = MAX_SKIPPED_KEYS / 2 + 1;
    for (const [counter, previousCount] of [
      [half, half + 1],
      [2 ** 32 - 1, 0],
      [0, 2 ** 32 - 1],
    ] as const) {
      const header = { ratchetKey, counter, previousCount };
      await expect(receivingKeyFor(bob.state, header)).rejects.toThrow('skips too many');
    }
    expect(await bob.open(await alice.seal('fine'))).toBe('fine');
  });
});

describe('attacks', () => {
  it('a replayed message is rejected, also from an old chain or a skipped key', async () => {
    const { alice, bob } = await startedChat();
    const [first, second] = [await alice.seal('first'), await alice.seal('second')];
    await bob.open(second);
    await bob.open(first);
    const expectRejected = async () => {
      const before = bob.state;
      for (const message of [first, second]) {
        await expect(bob.open(message)).rejects.toThrow(DecryptionError);
      }
      expect(bob.state).toBe(before);
    };
    await expectRejected();
    await alice.open(await bob.seal('reply'));
    await bob.open(await alice.seal('new chain'));
    await expectRejected();
  });

  it('a forged message leaves the state unchanged, and the real one still opens', async () => {
    const { alice, bob } = await startedChat();
    await alice.open(await bob.seal('x'));
    const skipped = await alice.seal('skipped');
    await bob.open(await alice.seal('makes a skipped key'));
    const sameChain = await alice.seal('same chain');
    await alice.open(await bob.seal('y'));
    const newChain = await alice.seal('new chain');

    for (const genuine of [skipped, sameChain, newChain]) {
      const { headerBytes } = parseMessage(genuine);
      const ratchetStart = headerBytes.length - 73;
      const before = bob.state;
      const snapshot = structuredClone(before);
      const forgeries = [
        genuine.length - 1, // The tag.
        headerBytes.length, // The IV.
        ratchetStart + 65 + 3, // The counter, so that keys are skipped.
        ratchetStart + 69 + 3, // The length of the previous chain.
        5, // The message ID.
      ].map((position) => genuine.map((byte, index) => (index === position ? byte ^ 4 : byte)));
      // A valid key pair that is not Alice's, as if a new chain had started.
      const foreign = genuine.slice();
      foreign.set((await createUser()).bundle.signedPrekey.publicKey, ratchetStart);
      for (const forged of [...forgeries, foreign]) {
        await expect(bob.open(forged)).rejects.toThrow(DecryptionError);
      }
      const offCurve = genuine.slice();
      offCurve[ratchetStart + 64] = (offCurve[ratchetStart + 64] ?? 0) ^ 1;
      await expect(bob.open(offCurve)).rejects.toThrow(InvalidPublicKeyError);

      expect(bob.state).toBe(before);
      expect(bob.state).toEqual(snapshot);
      expect(await bob.open(genuine)).toMatch(/skipped|chain/);
    }
    expect(await alice.open(await bob.seal('still works'))).toBe('still works');
  });

  it('a stolen state cannot decrypt earlier messages, in either direction', async () => {
    const { alice, bob } = await startedChat();
    const earlier: { to: 'alice' | 'bob'; message: Bytes }[] = [];
    for (let round = 0; round < 4; round++) {
      for (const [from, to, name] of [
        [alice, bob, 'bob'],
        [bob, alice, 'alice'],
      ] as const) {
        for (let count = 0; count < 3; count++) {
          const message = await from.seal('secret');
          await to.open(message);
          earlier.push({ to: name, message });
        }
      }
    }

    // The thief has everything both of them have now.
    for (const { to, message } of earlier) {
      const thief = (to === 'bob' ? bob : alice).stolenCopy();
      await expect(thief.open(message)).rejects.toThrow(DecryptionError);
    }
    // The thief also tries every key that the states can still produce, without the ratchet's rules.
    const keys: CryptoKey[] = [];
    for (const { state } of [alice, bob]) {
      keys.push(...state.skippedKeys.map(({ messageKey }) => messageKey));
      for (const chain of [state.sending, state.receiving]) {
        let chainKey = chain?.key;
        for (let count = 0; chainKey && count < 20; count++) {
          const next = await advanceChain(chainKey);
          keys.push(next.messageKey);
          chainKey = next.chainKey;
        }
      }
    }
    expect(keys.length).toBeGreaterThanOrEqual(80);
    for (const { to, message } of earlier) {
      const parsed = parseMessage(message);
      const { sender, recipient } = (to === 'bob' ? bob : alice).receiving;
      const aad = concatBytes(
        parsed.headerBytes,
        sender.identityKey,
        sender.signingKey,
        recipient.identityKey,
        recipient.signingKey,
      );
      for (const key of keys) {
        await expect(decrypt(key, parsed, aad)).rejects.toThrow(DecryptionError);
      }
    }
  });

  it('a stolen state stops working once the owner has used a new key pair', async () => {
    const { alice, bob } = await startedChat();
    const thief = bob.stolenCopy();

    // Until Bob receives something and answers, the thief can follow along.
    const next = await alice.seal('the thief can read this');
    expect(await thief.open(next)).toBe('the thief can read this');
    await bob.open(next);

    // Bob's answer comes from a key pair made after the theft, so Alice's following message is safe.
    await alice.open(await bob.seal('answer'));
    const healed = await alice.seal('the thief cannot read this');
    await expect(thief.open(healed)).rejects.toThrow(DecryptionError);
    expect(await bob.open(healed)).toBe('the thief cannot read this');
  });
});
