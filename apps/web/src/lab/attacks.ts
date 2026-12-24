/**
 * Eight attacks on sample users, with the crypto code of the real chat. Each can also run without
 * the protection, to show what it is for. The results are computed, never written down here.
 */
import {
  type Bytes,
  DecryptionError,
  InvalidSignatureError,
  acceptHandshake,
  acceptRatchet,
  decrypt,
  deriveEncryptionKey,
  deriveSharedSecret,
  encrypt,
  exportPublicKey,
  generateEcdhKeyPair,
  importEcdhPublicKey,
  openMessage,
  readUnverifiedHeader,
  signGroupChange,
  startHandshake,
} from '@e2ee-chat/crypto';
import { decodeContent } from '../client/content.ts';
import { toBase64 } from '../client/encoding.ts';
import {
  type Change,
  type GroupAction,
  type GroupState,
  makeChange,
  mergeChanges,
  openChanges,
  viewGroup,
} from '../client/groups.ts';
import { attackThisApp } from './man-in-the-middle.ts';
import { SampleChat, type SampleUser, createSampleUser } from './sample-chat.ts';
import { type Item, type Step, type Walkthrough, item } from './walkthrough.ts';

const NO_AAD = new Uint8Array();
const utf8 = (text: string): Bytes => new TextEncoder().encode(text);
const fromUtf8 = (bytes: Bytes) => new TextDecoder().decode(bytes);

const people = (attacker: string): Walkthrough['people'] => ({
  left: { name: 'Alice', role: 'Sender' },
  middle: { name: attacker, role: 'Attacker' },
  right: { name: 'Bob', role: 'Receiver' },
});

const newUsers = (first: string, second: string, third = 'nobody') =>
  Promise.all([createSampleUser(first), createSampleUser(second), createSampleUser(third)]);

/** The result of trying to decrypt. Null if it was refused. */
async function attempt<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof DecryptionError || error instanceof InvalidSignatureError) return null;
    throw error;
  }
}

/** Says what an attempt really gave, so that the page can never claim something else. */
const readOr = (label: string, text: string | null, isBad: boolean): Item =>
  text === null
    ? item(label, 'Refused', 'good')
    : item(label, `“${text}”`, isBad ? 'bad' : undefined);

/** A key that both have, as in an app without a ratchet. */
async function fixedKey(): Promise<CryptoKey> {
  const [own, peer] = await Promise.all([generateEcdhKeyPair(), generateEcdhKeyPair()]);
  return deriveEncryptionKey(
    await deriveSharedSecret(own.privateKey, peer.publicKey),
    'messageEncryption',
  );
}

async function manInTheMiddle(isProtected: boolean): Promise<Step[]> {
  const { serverRead, bobRead, aliceNumber, bobNumber } = await attackThisApp(true);
  const start = (number: string) => `${number.slice(0, 5)} ${number.slice(5, 10)} …`;
  const read = [item('Reads', `“${serverRead ?? ''}”`, 'bad')];
  const steps: Step[] = [
    {
      title: 'Alice asks for Bob’s keys',
      text: 'She has never met his device, so the server has to tell her which keys are his.',
      move: { from: 'left', to: 'middle', label: 'Which keys does Bob have?' },
      left: [item('Keys for Bob', 'None yet')],
      middle: [item('Has', 'Bob’s real keys, and a pair of its own')],
      right: [item('Has', 'His own keys')],
    },
    {
      title: 'The server answers with its own keys',
      text: 'It signed them correctly with its own signing key, so every check that Alice’s app can do passes.',
      move: { from: 'middle', to: 'left', label: 'Its own keys, named Bob' },
      left: [item('Keys for Bob', 'The server’s', 'bad')],
      middle: [item('Pretends to be', 'Bob for Alice, and Alice for Bob')],
      right: [item('Keys for Alice', 'The server’s', 'bad')],
    },
    {
      title: 'Alice writes, and the server reads',
      text: 'The encryption works. It just ends at the wrong person.',
      move: { from: 'left', to: 'middle', label: 'Encrypted for the server' },
      left: [item('Wrote', `“${bobRead}”`)],
      middle: read,
      right: [],
    },
    {
      title: 'The server passes the message on',
      text: 'It encrypts the message again, this time for Bob. Both chats look normal.',
      move: { from: 'middle', to: 'right', label: 'Encrypted again for Bob' },
      left: [item('Sees', 'Arrived')],
      middle: read,
      right: [item('Reads', `“${bobRead}”`)],
    },
  ];
  const numbers = {
    left: [item('Safety number', start(aliceNumber), isProtected ? 'bad' : undefined)],
    middle: read,
    right: [item('Safety number', start(bobNumber), isProtected ? 'bad' : undefined)],
  };
  steps.push(
    isProtected && aliceNumber !== bobNumber
      ? {
          title: 'They compare safety numbers on a call',
          text: 'Each number is made from both identity keys. Alice’s contains a key of the server, and Bob’s another one.',
          ...numbers,
          outcome: {
            attack: 'blocked',
            title: 'The numbers differ, so the attack is exposed',
            text: 'The first message was already read. Compare before you write anything private.',
          },
        }
      : {
          title: 'Nobody compares',
          text: 'The numbers are on both screens, and they differ. Nobody looks.',
          ...numbers,
          outcome: {
            attack: 'succeeded',
            title: 'The attack works, and stays unnoticed',
            text: 'The server can read and change everything, for as long as it keeps passing messages on.',
          },
        },
  );
  return steps;
}

async function replay(isProtected: boolean): Promise<Step[]> {
  const [alice, bob] = await newUsers('alice', 'bob');
  const chat = await SampleChat.start(alice, bob);
  const text = 'Please pay Carol 20 euros';
  const { message } = await chat.send('alice', text);
  // Reading alone keeps the key, as an app without a ratchet would.
  const open = () => attempt(isProtected ? chat.receive(message) : chat.read(message));
  const first = await open();
  const second = await open();
  const wrote = [item('Wrote once', `“${text}”`)];
  const copy = item('Kept', `A copy, ${String(message.length)} bytes`);
  return [
    {
      title: 'Alice sends a message',
      text: 'The server stores the encrypted bytes until Bob’s device has them. It also keeps a copy.',
      move: { from: 'left', to: 'middle', label: 'Encrypted message' },
      left: wrote,
      middle: [item('Can read', 'Nothing in it'), { ...copy, state: 'new' }],
      right: [],
    },
    {
      title: 'Bob gets it',
      text: isProtected
        ? 'His app opens it with the key for this message, and deletes the key.'
        : 'This app opens it with a key that it keeps.',
      move: { from: 'middle', to: 'right', label: 'Encrypted message' },
      left: wrote,
      middle: [copy],
      right: [
        readOr('Reads', first, false),
        isProtected
          ? item('Key for this message', 'Deleted', 'gone')
          : item('Key for this message', 'Still there', 'bad'),
      ],
    },
    {
      title: 'The server delivers the copy',
      text: 'Not one bit was changed, so the seal on the message is still valid.',
      move: { from: 'middle', to: 'right', label: 'The same message again' },
      left: wrote,
      middle: [copy],
      right: [readOr('Reads', first, false), readOr('Second time', second, true)],
      outcome:
        second === null
          ? {
              attack: 'blocked',
              title: 'Bob’s app refuses the copy',
              text: 'There is no key for it any more. Bob still has the message once.',
            }
          : {
              attack: 'succeeded',
              title: 'Bob gets the message twice',
              text: 'He may pay twice, although Alice wrote only once.',
            },
    },
  ];
}

async function tampering(isProtected: boolean): Promise<Step[]> {
  const text = 'Please pay Carol 20 euros';
  const target = text.indexOf('2');
  // XOR turns the digit 2 into a 9, if nothing checks the ciphertext.
  const change = '2'.charCodeAt(0) ^ '9'.charCodeAt(0);
  let read: string | null;
  let size: number;
  if (isProtected) {
    const [alice, bob] = await newUsers('alice', 'bob');
    const chat = await SampleChat.start(alice, bob);
    const { message } = await chat.send('alice', text);
    const changed = message.slice();
    // The tag is the last 16 bytes, and after the text come two characters of its wrapping.
    const at = message.length - 16 - 2 - text.length + target;
    changed[at] = (changed[at] ?? 0) ^ change;
    read = await attempt(chat.receive(changed));
    size = message.length;
  } else {
    const key = await crypto.subtle.generateKey({ name: 'AES-CTR', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const counter = crypto.getRandomValues(new Uint8Array(16));
    const algorithm = { name: 'AES-CTR', counter, length: 64 };
    const changed = new Uint8Array(await crypto.subtle.encrypt(algorithm, key, utf8(text)));
    changed[target] = (changed[target] ?? 0) ^ change;
    read = fromUtf8(new Uint8Array(await crypto.subtle.decrypt(algorithm, key, changed)));
    size = changed.length;
  }
  const wrote = [item('Wrote', `“${text}”`)];
  return [
    {
      title: 'Alice sends a message',
      text: isProtected
        ? 'It is encrypted with AES-256-GCM, which also makes a seal over every byte.'
        : 'It is encrypted with AES-256-CTR, which hides the text but has no seal.',
      move: { from: 'left', to: 'middle', label: 'Encrypted message' },
      left: wrote,
      middle: [item('Has', `${String(size)} bytes that it cannot read`)],
      right: [],
    },
    {
      title: 'The server flips bits in one byte',
      text: 'It cannot read the text, but it guesses that there is an amount, and where.',
      left: wrote,
      middle: [item('Changed', '1 byte', 'bad')],
      right: [],
    },
    {
      title: 'Bob’s app opens it',
      text: isProtected
        ? 'The seal does not fit the bytes, so nothing is decrypted at all.'
        : 'Without a seal, the app cannot see that anything was changed.',
      move: { from: 'middle', to: 'right', label: 'Changed message' },
      left: wrote,
      middle: [item('Changed', '1 byte', 'bad')],
      right: [readOr('Reads', read, true)],
      outcome:
        read === null
          ? {
              attack: 'blocked',
              title: 'The changed message is refused',
              text: 'Bob sees that a message could not be decrypted, and none of its text.',
            }
          : {
              attack: 'succeeded',
              title: 'The amount changed, and nobody noticed',
              text: 'The attacker never knew the key. Encryption alone does not protect against changes.',
            },
    },
  ];
}

async function suppression(isProtected: boolean): Promise<Step[]> {
  const [alice, bob] = await newUsers('alice', 'bob');
  const chat = await SampleChat.start(alice, bob);
  const texts = ['The meeting is at six', 'No, wait: at five', 'Bring the papers', 'See you there'];
  const messages: Bytes[] = [];
  for (const text of texts) messages.push((await chat.send('alice', text)).message);
  const [first, , third] = messages as [Bytes, Bytes, Bytes, Bytes];
  const read = [await chat.receive(first), await chat.receive(third)];
  const { missing } = await chat.stateOf('bob');
  const shown = read.map((text, index) => item(`Message ${String(index * 2 + 1)}`, `“${text}”`));
  const wrote = (count: number) =>
    texts.slice(0, count).map((text, index) => item(`Message ${String(index + 1)}`, `“${text}”`));
  const steps: Step[] = [
    {
      title: 'Alice sends three messages',
      text: 'The server cannot read them, but it sees that there are three, and when they came.',
      move: { from: 'left', to: 'middle', label: '3 encrypted messages' },
      left: wrote(3),
      middle: [item('Holds', '3 messages')],
      right: [],
    },
    {
      title: 'The server deletes the second',
      text: 'It delivers the other two as if nothing had happened.',
      move: { from: 'middle', to: 'right', label: 'Messages 1 and 3' },
      left: wrote(3),
      middle: [item('Deleted', 'Message 2', 'bad')],
      right: shown,
    },
  ];
  if (!isProtected || missing === 0) {
    steps.push({
      title: 'Bob’s app does not count',
      text: 'Both messages are genuine, so an app that checks only the seal has nothing to report.',
      left: wrote(3),
      middle: [item('Deleted', 'Message 2', 'bad')],
      right: shown,
      outcome: {
        attack: 'succeeded',
        title: 'Bob comes at six, and nobody noticed',
        text: 'A single missing message can turn the meaning around.',
      },
    });
    return steps;
  }
  steps.push(
    {
      title: 'Bob’s app counts',
      text: 'The seal of message 3 also covers its number. So Bob’s app knows that one before it was sent.',
      left: wrote(3),
      middle: [item('Deleted', 'Message 2', 'bad')],
      right: [...shown, item('Gap noticed', `${String(missing)} message`, 'good')],
      outcome: {
        attack: 'blocked',
        title: 'Bob sees that a message is missing',
        text: 'It is not back, but he can ask Alice. Her app also shows that it never arrived.',
      },
    },
    {
      title: 'The server deletes the newest one',
      text: 'Nothing comes after message 4, so Bob’s app cannot know about it.',
      left: [...wrote(4), item('Sees', 'Message 4 has not arrived')],
      middle: [item('Deleted', 'Messages 2 and 4', 'bad')],
      right: [...shown, item('Gap noticed', `${String(missing)} message, not 2`)],
      outcome: {
        attack: 'succeeded',
        title: 'This gap stays invisible for Bob',
        text: 'Until the next message arrives, only Alice sees that hers was not confirmed. No app can force a server to deliver.',
      },
    },
  );
  return steps;
}

const KEYS_IN_STOCK = 12;
const KEYS_PER_HOUR = 10;

async function prekeyExhaustion(isProtected: boolean): Promise<Step[]> {
  const [alice, bob] = await newUsers('alice', 'bob');
  const taken = isProtected ? KEYS_PER_HOUR : KEYS_IN_STOCK;
  const left = KEYS_IN_STOCK - taken;
  const pair = await generateEcdhKeyPair();
  const oneTimePrekey =
    left > 0
      ? { publicKey: await exportPublicKey(pair.publicKey), privateKey: pair.privateKey }
      : null;
  const chat = await SampleChat.start(alice, bob, oneTimePrekey);
  const text = 'I found a new job';
  const { message } = await chat.send('alice', text);
  const bobRead = await chat.receive(message);
  const stolen = await attempt(openWithStolenKeys(alice, bob, message));
  const stock = (count: number) => item('One-time keys of Bob', String(count));
  return [
    {
      title: 'Bob’s keys wait on the server',
      text: 'Each one-time key is for one new chat, and then deleted. The numbers are a small sample.',
      left: [],
      middle: [item('Account', 'An ordinary one, called Mallory')],
      right: [stock(KEYS_IN_STOCK)],
    },
    {
      title: 'Mallory asks for them again and again',
      text: isProtected
        ? `The AEGIS server gives one user at most ${String(KEYS_PER_HOUR)} one-time keys of another in an hour.`
        : 'This server gives out a key for every request.',
      move: { from: 'middle', to: 'right', label: `${String(KEYS_IN_STOCK)} requests for keys` },
      isSenderLast: true,
      left: [],
      middle: [item('Got', `${String(taken)} one-time keys`)],
      right: [{ ...stock(left), state: left > 0 ? 'good' : 'bad' }],
    },
    {
      title: 'Alice starts a chat with Bob',
      text: oneTimePrekey
        ? 'There is a one-time key left. Bob’s app deletes its private half when the first message arrives.'
        : 'There is no one-time key left. The chat still starts, with the key that Bob uses for about a week.',
      move: { from: 'left', to: 'right', label: 'First message' },
      left: [
        item('Wrote', `“${text}”`),
        item('One-time key', oneTimePrekey ? 'Used' : 'None', oneTimePrekey ? 'good' : 'bad'),
      ],
      middle: [item('Kept', 'A copy of the encrypted message')],
      right: [
        item('Reads', `“${bobRead}”`),
        ...(oneTimePrekey ? [item('One-time key', 'Deleted', 'gone')] : []),
      ],
    },
    {
      title: 'A week later, Mallory steals Bob’s keys',
      text: 'Now the copy matters. Mallory tries to open it with everything that is still on Bob’s device.',
      move: { from: 'right', to: 'middle', label: 'Stolen keys' },
      left: [item('Wrote', `“${text}”`)],
      middle: [readOr('Old message', stolen, true)],
      right: [item('Keys', 'Stolen', 'bad')],
      outcome:
        stolen === null
          ? {
              attack: 'blocked',
              title: 'The old message stays closed',
              text: 'The one-time key was part of its secret, and it no longer exists anywhere.',
            }
          : {
              attack: 'succeeded',
              title: 'The old message is open',
              text: 'Without a one-time key, first messages are only as safe as the key of the week.',
            },
    },
  ];
}

/** Opens a first message with the keys that stay on a device, but without its one-time key. */
async function openWithStolenKeys(
  alice: SampleUser,
  bob: SampleUser,
  message: Bytes,
): Promise<string> {
  const { session } = readUnverifiedHeader(message);
  if (session.type !== 'handshake') throw new Error('This is not a first message');
  const { secret } = await acceptHandshake(
    bob,
    { signedPrekey: bob.signedPrekey.privateKey, oneTimePrekey: null },
    session.handshake,
  );
  const { text } = await openMessage(
    await acceptRatchet(secret, bob.signedPrekey),
    { senderId: 'alice', recipientId: 'bob', sender: alice.identity, recipient: bob.identity },
    message,
  );
  const content = decodeContent(text);
  return content.type === 'text' ? content.text : '';
}

async function deviceCompromise(isProtected: boolean): Promise<Step[]> {
  const texts = ['Old: my address', 'Next: see you at six', 'Then: bring cake', 'Later: a secret'];
  let stolen: (string | null)[];
  if (isProtected) {
    const [alice, bob] = await newUsers('alice', 'bob');
    const chat = await SampleChat.start(alice, bob);
    const send = async (text: string) => (await chat.send('alice', text)).message;
    const answer = async () => chat.receive((await chat.send('bob', 'Ok')).message);
    const old = await send(texts[0] ?? '');
    await chat.receive(old);
    const thief = chat.copy();
    stolen = [await attempt(thief.receive(old))];
    for (const text of texts.slice(1)) {
      const message = await send(text);
      stolen.push(await attempt(thief.receive(message)));
      await chat.receive(message);
      await answer();
    }
  } else {
    const key = await fixedKey();
    stolen = await Promise.all(
      texts.map(async (text) =>
        attempt(encrypt(key, utf8(text), NO_AAD).then((sent) => decrypt(key, sent, NO_AAD))).then(
          (bytes) => bytes && fromUtf8(bytes),
        ),
      ),
    );
  }
  const names = ['Old message', 'Next message', 'After an answer', 'After two answers'];
  const seen = (count: number) =>
    stolen.slice(0, count).map((text, index) => readOr(names[index] ?? '', text, true));
  const last = stolen.at(-1) ?? null;
  const wrote = (index: number) => [item('Wrote', `“${texts[index] ?? ''}”`)];
  return [
    {
      title: 'The thief copies Bob’s keys',
      text: 'For one moment, someone has everything that Bob’s app needs to decrypt. They also have old encrypted messages.',
      move: { from: 'right', to: 'middle', label: 'All keys of this chat' },
      left: wrote(0),
      middle: seen(1),
      right: [item('Keys', 'Copied', 'bad')],
      outcome:
        stolen[0] === null
          ? {
              attack: 'blocked',
              title: 'Old messages cannot be decrypted',
              text: 'Their keys were deleted after use. But whoever can open Bob’s app can read the history there.',
            }
          : {
              attack: 'succeeded',
              title: 'All old messages are open',
              text: 'This app uses one key for everything, so whoever has it can read the past.',
            },
    },
    {
      title: 'Alice writes the next message',
      text: 'The stolen keys are still the newest ones.',
      move: { from: 'left', to: 'right', label: 'Encrypted message' },
      left: wrote(1),
      middle: seen(2),
      right: [item('Reads', `“${texts[1] ?? ''}”`)],
      outcome: {
        attack: 'succeeded',
        title: 'The thief can read it',
        text: 'No app can prevent this. A stolen key works until it is replaced.',
      },
    },
    {
      title: 'Bob answers, and they go on',
      text: isProtected
        ? 'Every answer mixes in new random keys. Alice’s next message still uses one that was already on Bob’s device when it was copied.'
        : 'The key stays the same, whatever they write.',
      move: { from: 'left', to: 'right', label: 'Encrypted message' },
      left: wrote(2),
      middle: seen(3),
      right: [item('Reads', `“${texts[2] ?? ''}”`)],
    },
    {
      title: 'Bob answers again',
      text: isProtected
        ? 'Now the secret is made from keys that were created after the theft.'
        : 'Still the same key.',
      move: { from: 'left', to: 'right', label: 'Encrypted message' },
      left: wrote(3),
      middle: seen(4),
      right: [item('Reads', `“${texts[3] ?? ''}”`)],
      outcome:
        last === null
          ? {
              attack: 'blocked',
              title: 'The thief is locked out',
              text: 'The chat has healed by itself. This works only if the thief just copied the keys, and did not write or change anything.',
            }
          : {
              attack: 'succeeded',
              title: 'The thief reads everything, for ever',
              text: 'With one fixed key, a theft is never over.',
            },
    },
  ];
}

const keysOf = ({ identity }: SampleUser) => ({
  identityKey: toBase64(identity.identityKey),
  signingKey: toBase64(identity.signingKey),
});
const authorOf = (user: SampleUser) => ({
  username: user.name,
  signingKey: toBase64(user.identity.signingKey),
  signingPrivateKey: user.signingPrivateKey,
});

/** Signs one change after the other, by the rules of the real app. */
export async function writeChanges(
  entries: [SampleUser, GroupAction][],
): Promise<{ changes: Change[]; states: GroupState[] }> {
  const changes: Change[] = [];
  const states: GroupState[] = [];
  for (const [author, action] of entries) {
    const made = await makeChange(states.at(-1) ?? null, authorOf(author), action);
    if (!made) throw new Error(`The rules do not allow "${action.do}"`);
    changes.push(made.change);
    states.push(made.state);
  }
  return { changes, states };
}

export const createGroup = (creator: SampleUser, name: string): GroupAction => ({
  do: 'create',
  name,
  about: '',
  keys: keysOf(creator),
  nonce: 'sample',
});
export const invite = (user: SampleUser): GroupAction => ({
  do: 'invite',
  user: user.name,
  keys: keysOf(user),
});

async function groupAttack(isProtected: boolean): Promise<Step[]> {
  const [alice, bob, mallory] = await newUsers('alice', 'bob', 'mallory');
  const { changes, states } = await writeChanges([
    [alice, createGroup(alice, 'Trip')],
    [alice, invite(bob)],
    [bob, { do: 'join' }],
    [alice, invite(mallory)],
    [mallory, { do: 'join' }],
    [alice, { do: 'remove', user: 'mallory' }],
  ]);
  const state = states.at(-1);
  if (!state) throw new Error('Missing a state');

  /** What Mallory writes to come back, once in their own name and once in Alice’s. */
  const forge = async (by: SampleUser) => {
    const body = JSON.stringify({
      v: 1,
      group: state.id,
      number: state.number + 1,
      prev: state.head,
      by: by.name,
      key: toBase64(by.identity.signingKey),
      action: invite(mallory),
    });
    const { signature } = await signGroupChange(mallory.signingPrivateKey, body);
    return { body, signature: toBase64(signature) };
  };
  const withForged = async (by: SampleUser) =>
    mergeChanges(state.id, changes, await openChanges([await forge(by)])).changes;
  const asMallory = await withForged(mallory);
  const asAlice = await withForged(alice);
  const members = isProtected
    ? [...(viewGroup(state.id, [...asMallory, ...asAlice])?.members.keys() ?? [])]
    : ['alice', 'bob', 'mallory'];

  const text = 'We leave at nine';
  const received = new Map<string, string>();
  for (const user of [bob, mallory]) {
    if (!members.includes(user.name)) continue;
    const chat = await SampleChat.start(alice, user);
    received.set(user.name, await chat.receive((await chat.send('alice', text)).message));
  }
  const names = members.map((name) => name.charAt(0).toUpperCase() + name.slice(1)).join(', ');
  const malloryRead = received.get('mallory') ?? null;
  const before = item('Members', 'Alice, Bob');
  const result =
    malloryRead === null ? item('Members', names, 'good') : item('Members', names, 'bad');
  const steps: Step[] = [
    {
      title: 'Alice removed Mallory from the group',
      text: 'Alice is the administrator. Mallory still knows the group, and works together with the server.',
      left: [before],
      middle: [item('Status', 'Removed', 'gone')],
      right: [before],
    },
  ];
  if (isProtected) {
    steps.push(
      {
        title: 'Mallory signs an invitation for Mallory',
        text: 'The signature is genuine, but every member’s app checks whether its author may invite people.',
        move: { from: 'middle', to: 'right', label: '“Mallory invites Mallory”' },
        left: [before],
        middle: [item('Signed as', 'Mallory')],
        right: [
          item(
            'New change',
            asMallory.length === changes.length ? 'Refused' : 'Accepted',
            asMallory.length === changes.length ? 'good' : 'bad',
          ),
        ],
      },
      {
        title: 'Mallory writes the same in Alice’s name',
        text: 'Now the author is allowed to do it, but Mallory does not have Alice’s signing key.',
        move: { from: 'middle', to: 'right', label: '“Alice invites Mallory”' },
        left: [before],
        middle: [item('Signed as', 'Alice, with the wrong key', 'bad')],
        right: [
          item(
            'New change',
            asAlice.length === changes.length ? 'Refused' : 'Accepted',
            asAlice.length === changes.length ? 'good' : 'bad',
          ),
        ],
      },
    );
  } else {
    steps.push({
      title: 'The server adds Mallory again',
      text: 'In this app, the server keeps the list of members, and nobody signs it.',
      move: { from: 'middle', to: 'left', label: 'New list of members' },
      left: [result],
      middle: [item('Changed', 'The list of members', 'bad')],
      right: [result],
    });
  }
  steps.push({
    title: 'Alice writes to the group',
    text: 'Her app encrypts one copy for each member that it knows.',
    move: { from: 'left', to: 'right', label: `${String(received.size)} encrypted, one for each` },
    left: [item('Wrote', `“${text}”`), result],
    middle: [
      malloryRead === null
        ? item('Mallory gets', 'No copy', 'good')
        : item('Mallory reads', `“${malloryRead}”`, 'bad'),
    ],
    right: [item('Reads', `“${received.get('bob') ?? ''}”`)],
    outcome:
      malloryRead === null
        ? {
            attack: 'blocked',
            title: 'Mallory stays outside',
            text: 'The server cannot add anyone, because it cannot sign for an administrator.',
          }
        : {
            attack: 'succeeded',
            title: 'Mallory reads along',
            text: 'The messages are encrypted correctly, but for one person too many.',
          },
  });
  return steps;
}

async function maliciousServer(isProtected: boolean): Promise<Step[]> {
  const [alice, bob, server] = await newUsers('alice', 'bob', 'server');
  const text = 'My password is on the note';
  const steps: Step[] = [
    {
      title: 'Alice already knows Bob',
      text: 'Her app has his identity key, so the server cannot swap that one unnoticed. But for a new session it needs a fresh key from him.',
      move: { from: 'left', to: 'middle', label: 'A fresh key of Bob, please' },
      left: [item('Bob’s identity key', 'Known')],
      middle: [item('Has', 'Bob’s keys, signed by him')],
      right: [],
    },
  ];
  // Only the weekly key is the server's. Everything else is really Bob's.
  const swapped = { ...bob.signedPrekey, publicKey: server.signedPrekey.publicKey };
  if (!isProtected) {
    const own = await generateEcdhKeyPair();
    const keyWith = async (privateKey: CryptoKey, publicKey: CryptoKey) =>
      deriveEncryptionKey(await deriveSharedSecret(privateKey, publicKey), 'messageEncryption');
    const sent = await encrypt(
      await keyWith(own.privateKey, await importEcdhPublicKey(swapped.publicKey)),
      utf8(text),
      NO_AAD,
    );
    const serverKey = await keyWith(server.signedPrekey.privateKey, own.publicKey);
    const read = fromUtf8(await decrypt(serverKey, sent, NO_AAD));
    steps.push(
      {
        title: 'The server sends a key of its own',
        text: 'This app does not check who signed it.',
        move: { from: 'middle', to: 'left', label: 'Its own key, named Bob’s' },
        left: [item('Fresh key', 'Accepted', 'bad')],
        middle: [item('Has', 'The private half of that key', 'bad')],
        right: [],
      },
      {
        title: 'Alice writes',
        text: 'Her app shows a normal, encrypted chat.',
        move: { from: 'left', to: 'middle', label: 'Encrypted for the server' },
        left: [item('Wrote', `“${text}”`)],
        middle: [item('Reads', `“${read}”`, 'bad')],
        right: [],
        outcome: {
          attack: 'succeeded',
          title: 'The server reads the message',
          text: 'An unsigned key is worth as much as the word of whoever delivers it.',
        },
      },
    );
    return steps;
  }

  const session = await attempt(
    startHandshake(alice, { identity: bob.identity, signedPrekey: swapped, oneTimePrekey: null }),
  );
  const chat = await SampleChat.start(alice, bob);
  await chat.receive((await chat.send('alice', 'Hello')).message);
  const forgery = await SampleChat.start({ ...server, name: 'alice' }, bob);
  const forged = await attempt(
    chat.receive((await forgery.send('alice', 'Send me the code')).message),
  );
  steps.push(
    {
      title: 'The server sends a key of its own',
      text: 'Bob signs his fresh keys, and Alice’s app checks the signature with the key it knows.',
      move: { from: 'middle', to: 'left', label: 'Its own key, named Bob’s' },
      left: [
        session === null
          ? item('Fresh key', 'Refused', 'good')
          : item('Fresh key', 'Accepted', 'bad'),
      ],
      middle: [item('Cannot', 'Sign for Bob')],
      right: [],
      ...(session === null && {
        outcome: {
          attack: 'blocked' as const,
          title: 'Nothing is encrypted with this key',
          text: 'Alice’s message waits in her app until the server gives out a genuine key.',
        },
      }),
    },
    {
      title: 'The server writes in Alice’s name',
      text: 'It makes a perfect first message, with its own keys and the sender “alice”.',
      move: { from: 'middle', to: 'right', label: '“Send me the code”' },
      left: [],
      middle: [item('Pretends to be', 'Alice', 'bad')],
      right: [readOr('Message', forged, true)],
      ...(forged === null && {
        outcome: {
          attack: 'blocked' as const,
          title: 'Bob’s app refuses the forgery',
          text: 'Messages are tied to the identity keys of both people, and Bob’s app knows Alice’s.',
        },
      }),
    },
    {
      title: 'What the server can still do',
      text: 'It runs the service, so some power always stays with it.',
      left: [item('Can lose', 'Messages that never arrive', 'bad')],
      middle: [
        item('Sees', 'Who writes to whom, when, and how much', 'bad'),
        item('Delivers', 'The app itself', 'bad'),
      ],
      right: [item('Can wait for', 'Messages held back', 'bad')],
      outcome: {
        attack: 'succeeded',
        title: 'It can delay, delete and watch',
        text: 'It also delivers the code of this app. A changed version could send away every message before it is encrypted.',
      },
    },
  );
  return steps;
}

export const ATTACKS: Walkthrough[] = [
  {
    id: 'man-in-the-middle',
    title: 'Man in the middle',
    scenario: [
      'Alice and Bob get each other’s public keys from the server. A dishonest server can hand out its own instead, and sit between them.',
    ],
    people: people('The server'),
    options: { protected: 'They compare safety numbers', unprotected: 'Nobody compares' },
    steps: manInTheMiddle,
    explanation: [
      'Diffie-Hellman makes a secret with whoever owns the key. It cannot tell who that is.',
      'The safety number is made from hashes of both people’s keys and names. Only if both sides have each other’s real keys do they see the same number.',
      'After you confirmed a contact, a changed key stops all sending to them until you decide.',
    ],
    limits:
      'The app cannot notice this attack at the first contact by itself. Someone has to compare, in person or on a call.',
  },
  {
    id: 'replay',
    title: 'Replay',
    scenario: [
      'The server keeps a copy of a genuine message and delivers it a second time. Nothing in it was changed.',
    ],
    people: people('The server'),
    options: { protected: 'Like AEGIS', unprotected: 'With keys that are kept' },
    steps: replay,
    explanation: [
      'The ratchet gives every message its own key, and the receiver deletes it after one use.',
      'The app also remembers message IDs, and drops repeats before it tries to decrypt them.',
      'If a copy arrives after its session has ended, the app notes it in the list of security events.',
    ],
    limits:
      'A replay attempt is refused, but nobody can say whether it was an attack or a mistake.',
  },
  {
    id: 'tampering',
    title: 'Message tampering',
    scenario: [
      'The server cannot read a message, but it can change its bytes. With some kinds of encryption, that changes the text in a way the attacker can predict.',
    ],
    people: people('The server'),
    options: { protected: 'Like AEGIS', unprotected: 'Encryption without a seal' },
    steps: tampering,
    explanation: [
      'AEGIS uses AES-256-GCM. It adds a tag of 16 bytes that only fits this key and exactly these bytes.',
      'The names, the counter and the public keys in the header are not secret, but the tag covers them too.',
      'The new state of the keys is saved only after the tag was checked, so a forged message cannot break a chat.',
    ],
    limits:
      'The attacker can still destroy a message. The receiver then sees that something could not be decrypted.',
  },
  {
    id: 'suppression',
    title: 'Message suppression',
    scenario: [
      'The server does not deliver some of the messages. Every message that does arrive is genuine.',
    ],
    people: people('The server'),
    options: { protected: 'Like AEGIS', unprotected: 'Without counting' },
    steps: suppression,
    explanation: [
      'Every message has a number, and the tag covers it. A gap in the numbers means that a message is missing.',
      'The receiving device confirms every message, encrypted. Without that, the sender keeps seeing “Sent” and not “Delivered”.',
      'Messages also expire on the server after a while, so a gap is not proof of an attack.',
    ],
    limits:
      'The newest message can disappear without the receiver noticing, until a later one arrives.',
  },
  {
    id: 'prekey-exhaustion',
    title: 'Prekey exhaustion',
    scenario: [
      'Bob leaves one-time keys on the server, so others can start a chat while he is offline. An attacker with an ordinary account uses them all up.',
    ],
    people: people('Mallory'),
    options: { protected: 'With a limit, like AEGIS', unprotected: 'Without a limit' },
    steps: prekeyExhaustion,
    explanation: [
      'A one-time key is a fourth part of the first secret. Its private half is deleted at the first message, so nobody can make this secret again.',
      'The server gives one user at most 10 one-time keys of another in an hour, and Bob’s app uploads new ones while he is online.',
      'If a chat starts without one, the app writes it in the list of security events. After the first answer, the chat is as strong as any other.',
    ],
    limits:
      'Many accounts together can still empty the store, and a dishonest server can simply say that it is empty.',
  },
  {
    id: 'device-compromise',
    title: 'Device compromise',
    scenario: [
      'For one moment, a thief can copy the keys from Bob’s device. Then Bob goes on using it as before.',
    ],
    people: people('A thief'),
    options: { protected: 'Like AEGIS', unprotected: 'With one fixed key' },
    steps: deviceCompromise,
    explanation: [
      'Used keys are deleted, so a thief cannot decrypt messages from before.',
      'Both sides keep mixing in new random keys. After Bob has answered twice, the copied keys are worthless.',
      'In the browser, private keys cannot be exported by a script. A passphrase also encrypts the messages and contacts that are stored.',
    ],
    limits:
      'A thief who stays on the device, or who logs in with the stolen keys, is not locked out. Other logins are listed on the security page, and can be ended there.',
  },
  {
    id: 'group-membership',
    title: 'Group membership',
    scenario: [
      'Mallory was removed from a group and wants to come back without asking. The server helps.',
    ],
    people: {
      left: { name: 'Alice', role: 'Sender and administrator' },
      middle: { name: 'Mallory', role: 'Attacker, with the server' },
      right: { name: 'Bob', role: 'Receiver' },
    },
    options: { protected: 'Like AEGIS', unprotected: 'The server keeps the list' },
    steps: groupAttack,
    explanation: [
      'A group is a list of signed changes. Each names the hash of the one before, so none can be left out or swapped.',
      'Every member’s app checks each change by itself: is the signature genuine, and may this person do that?',
      'There is no shared group key. Each message is encrypted for every member separately, so a removed member simply gets no copy.',
    ],
    limits:
      'Mallory keeps everything from before. Until a removal has reached all members, their apps still write to Mallory.',
  },
  {
    id: 'malicious-server',
    title: 'Malicious server',
    scenario: [
      'Someone has taken over the whole server. They try to give out false keys, and to write in the name of others.',
    ],
    people: people('The server'),
    options: { protected: 'Like AEGIS', unprotected: 'Without signed keys' },
    steps: maliciousServer,
    explanation: [
      'Every key for new chats is signed by its owner, together with its number and date. The app refuses one that is older than 45 days.',
      'The secret of a chat is made from both identity keys, so a message only opens if it comes from the person we know.',
      'After every login, the app checks that the server still offers our own real keys.',
    ],
    limits:
      'The server sees who writes to whom and when, and it can hold messages back. It also delivers the app, which nobody has reviewed independently.',
  },
];
