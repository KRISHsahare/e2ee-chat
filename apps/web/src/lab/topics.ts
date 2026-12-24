/** How the protocol works, step by step, computed with sample users by the crypto code of the chat. */
import {
  type Bytes,
  DecryptionError,
  acceptHandshake,
  acceptRatchet,
  exportPublicKey,
  generateEcdhKeyPair,
  openMessage,
  readUnverifiedHeader,
  safetyNumber,
  startHandshake,
} from '@e2ee-chat/crypto';
import { toHex } from '../client/encoding.ts';
import { viewGroup } from '../client/groups.ts';
import { createGroup, invite, writeChanges } from './attacks.ts';
import { SampleChat, type SampleUser, createSampleUser, fingerprint } from './sample-chat.ts';
import { type Item, type Step, type Walkthrough, item, oldItem } from './walkthrough.ts';

const PEOPLE: Walkthrough['people'] = {
  left: { name: 'Alice', role: 'Her browser' },
  middle: { name: 'Server', role: 'Passes things on' },
  right: { name: 'Bob', role: 'His browser' },
};

const samplePair = () => Promise.all([createSampleUser('alice'), createSampleUser('bob')]);

async function newPrekey() {
  const { publicKey, privateKey } = await generateEcdhKeyPair();
  return { publicKey: await exportPublicKey(publicKey), privateKey };
}

const sizeOf = (message: Bytes) => `${String(message.length)} bytes`;

async function keyAgreement(): Promise<Step[]> {
  const [alice, bob] = await samplePair();
  const oneTime = await newPrekey();
  const { identity, signedPrekey } = bob;
  const started = await startHandshake(alice, {
    identity,
    signedPrekey,
    oneTimePrekey: { keyId: 1, publicKey: oneTime.publicKey },
  });
  const accepted = await acceptHandshake(
    bob,
    { signedPrekey: signedPrekey.privateKey, oneTimePrekey: oneTime.privateKey },
    started.handshake,
  );
  const [identityName, signedName, oneTimeName, ephemeralName, aliceName] = await Promise.all(
    [
      identity.identityKey,
      signedPrekey.publicKey,
      oneTime.publicKey,
      started.handshake.ephemeralKey,
      alice.identity.identityKey,
    ].map(fingerprint),
  );
  const bundle = [
    item('Identity key', identityName ?? '', 'new'),
    item('Weekly key, signed', signedName ?? '', 'new'),
    item('One-time key', oneTimeName ?? '', 'new'),
  ];
  const known = bundle.map(oldItem);
  const own = item('Identity key', aliceName ?? '');
  const ephemeral = item('Fresh key for this chat', ephemeralName ?? '', 'new');
  const names = [toHex(started.sessionId), toHex(accepted.sessionId)];
  return [
    {
      title: 'Bob leaves public keys on the server',
      text: 'So others can start a chat while he is offline. The private halves never leave his browser.',
      move: { from: 'right', to: 'middle', label: '3 public keys' },
      left: [own],
      middle: bundle,
      right: [item('Private halves', 'Stay here')],
    },
    {
      title: 'Alice gets them and checks the signatures',
      text: 'Bob signed his identity key and his weekly key. If a signature is wrong, her app stops here.',
      move: { from: 'middle', to: 'left', label: '3 public keys' },
      left: [own, ...known, item('Signatures', 'Valid', 'good')],
      middle: [...known.slice(0, 2), item('One-time key', 'Given away', 'gone')],
      right: [item('Private halves', 'Stay here')],
    },
    {
      title: 'Alice combines keys in four ways',
      text: 'Her identity with Bob’s weekly key, and a fresh key with each of Bob’s three. Each pair gives one shared value, by Diffie-Hellman.',
      left: [own, ephemeral, item('Shared values', '4, made into 1 secret', 'new')],
      middle: [],
      right: [item('Private halves', 'Stay here')],
    },
    {
      title: 'Bob does the same from his side',
      text: 'He gets Alice’s two public keys with her first message, and uses his private halves.',
      move: { from: 'left', to: 'right', label: 'Alice’s 2 public keys' },
      left: [own, oldItem(ephemeral), item('Secret', 'Made here')],
      middle: [item('Sees', 'Public keys only')],
      right: [
        own,
        oldItem(ephemeral),
        item('Secret', 'Made here', 'new'),
        item('One-time key', 'Deleted', 'gone'),
      ],
    },
    {
      title: 'Both have the same secret',
      text: 'It was never sent. The session gets a public name, made from Alice’s fresh key.',
      left: [item('Session', names[0]?.slice(0, 16) ?? '')],
      middle: [item('Secret', 'Unknown')],
      right: [item('Session', names[1]?.slice(0, 16) ?? '')],
    },
  ];
}

async function establishment(): Promise<Step[]> {
  const [alice, bob] = await samplePair();
  const chat = await SampleChat.start(alice, bob, await newPrekey());
  const session = (message: Bytes) =>
    readUnverifiedHeader(message).session.type === 'handshake'
      ? 'Alice’s keys for the start'
      : 'Only the name of the session';
  const first = (await chat.send('alice', 'Hi Bob')).message;
  const second = (await chat.send('alice', 'Are you there?')).message;
  await chat.receive(first);
  await chat.receive(second);
  const reply = (await chat.send('bob', 'Yes!')).message;
  await chat.receive(reply);
  const third = (await chat.send('alice', 'Good')).message;
  await chat.receive(third);
  const row = (name: string, message: Bytes, state?: Item['state']) =>
    item(name, `${sizeOf(message)}. Contains: ${session(message)}`, state);
  return [
    {
      title: 'Alice sends before Bob knows of the chat',
      text: 'So each of her messages also carries what he needs to make the same secret.',
      move: { from: 'left', to: 'middle', label: 'Messages 1 and 2' },
      left: [item('Session', 'Started', 'new')],
      middle: [row('Message 1', first, 'new'), row('Message 2', second, 'new')],
      right: [item('Session', 'None yet')],
    },
    {
      title: 'Bob comes online and accepts',
      text: 'His app makes the secret, opens the first message, and only then saves the session.',
      move: { from: 'middle', to: 'right', label: 'Messages 1 and 2' },
      left: [item('Session', 'Started')],
      middle: [],
      right: [
        item('Session', 'Accepted', 'new'),
        item('Reads', '“Hi Bob”, “Are you there?”'),
        item('One-time key', 'Deleted', 'gone'),
      ],
    },
    {
      title: 'Bob answers',
      text: 'His answer proves that he has the session. New random keys go into it as well.',
      move: { from: 'right', to: 'left', label: 'First answer' },
      left: [item('Reads', '“Yes!”'), item('Session', 'Confirmed', 'good')],
      middle: [row('Answer', reply, 'new')],
      right: [item('Session', 'Accepted')],
    },
    {
      title: 'From now on, messages are shorter',
      text: 'The keys for the start are no longer needed. The name of the session is enough.',
      move: { from: 'left', to: 'right', label: 'Message 3' },
      left: [item('Session', 'Confirmed')],
      middle: [row('Message 3', third, 'new')],
      right: [item('Reads', '“Good”')],
    },
  ];
}

async function encryption(): Promise<Step[]> {
  const [alice, bob] = await samplePair();
  const chat = await SampleChat.start(alice, bob);
  const text = 'See you at six';
  const { message, keys } = await chat.send('alice', text);
  const read = await chat.receive(message);
  const header = readUnverifiedHeader(message);
  const tag = toHex(message.slice(-16));
  const start = toHex(message.slice(-48, -40));
  const key = item('Message key', `${keys.messageKey} (fingerprint)`, 'new');
  return [
    {
      title: 'Alice’s app takes the next key',
      text: 'The ratchet gives a key for exactly one message.',
      left: [item('Text', `“${text}”`), key],
      middle: [],
      right: [],
    },
    {
      title: 'It writes a header',
      text: 'The header says who writes to whom, and which key is needed. It is not secret.',
      left: [
        item('From', header.senderId, 'new'),
        item('To', header.recipientId, 'new'),
        item('Number in a row', String(header.ratchet.counter + 1), 'new'),
      ],
      middle: [],
      right: [],
    },
    {
      title: 'It encrypts and seals',
      text: 'AES-256-GCM makes the text unreadable. The tag covers the text, the header and both identity keys.',
      left: [
        item('Encrypted text', `${start}…`, 'new'),
        item('Tag', `${tag.slice(0, 16)}…`, 'new'),
        item('Message key', 'Deleted', 'gone'),
      ],
      middle: [],
      right: [],
    },
    {
      title: 'The server stores it for Bob',
      text: 'It can read the header, but not the text.',
      move: { from: 'left', to: 'middle', label: sizeOf(message) },
      left: [item('Text', `“${text}”`)],
      middle: [
        item('Reads', `${header.senderId} to ${header.recipientId}, ${sizeOf(message)}`),
        item('Encrypted text', `${start}…`),
      ],
      right: [],
    },
    {
      title: 'Bob’s app checks the tag and opens it',
      text: 'It finds the same key with the header. If one bit were different, it would get an error and no text.',
      move: { from: 'middle', to: 'right', label: sizeOf(message) },
      isSenderLast: true,
      left: [item('Text', `“${text}”`)],
      middle: [item('After Bob confirms', 'Deleted', 'gone')],
      right: [
        item('Tag', 'Valid', 'good'),
        item('Reads', `“${read}”`),
        item('Message key', 'Deleted', 'gone'),
      ],
    },
  ];
}

async function ratchet(): Promise<Step[]> {
  const [alice, bob] = await samplePair();
  const chat = await SampleChat.start(alice, bob);
  type Side = Awaited<ReturnType<SampleChat['stateOf']>>;
  const describe = (now: Side, before?: Side): Item[] => {
    const row = (label: string, key: 'rootKey' | 'ownKey') =>
      item(label, now[key], before && before[key] !== now[key] ? 'new' : undefined);
    const count = (label: string, key: 'sent' | 'received') =>
      item(label, String(now[key]), before && before[key] !== now[key] ? 'new' : undefined);
    return [
      row('Root key', 'rootKey'),
      row('Own ratchet key', 'ownKey'),
      count('Sent in a row', 'sent'),
      count('Received in a row', 'received'),
    ];
  };
  const both = async () => [await chat.stateOf('alice'), await chat.stateOf('bob')] as const;
  let last = await both();
  const steps: Step[] = [
    {
      title: 'The start',
      text: 'Both have the first secret. The codes are short fingerprints of the keys, not the keys themselves. Alice may write first, so her app has already mixed in Bob’s key. That is why the two root keys differ here.',
      left: describe(last[0]),
      middle: [],
      right: describe(last[1]),
    },
  ];
  const go = async (from: 'alice' | 'bob', title: string, text: string) => {
    await chat.receive((await chat.send(from, 'Hello')).message);
    const now = await both();
    steps.push({
      title,
      text,
      move:
        from === 'alice'
          ? { from: 'left', to: 'right', label: 'Message' }
          : { from: 'right', to: 'left', label: 'Message' },
      left: describe(now[0], last[0]),
      middle: [],
      right: describe(now[1], last[1]),
    });
    last = now;
  };
  await go(
    'alice',
    'Alice writes',
    'Bob’s app sees her ratchet key, mixes it into his root key, and makes a new ratchet key for his answer.',
  );
  await go(
    'alice',
    'Alice writes again',
    'Only the counters move. Each step gives a new message key and cannot be turned back.',
  );
  await go(
    'bob',
    'Bob answers',
    'Now it is Alice’s turn: his new key changes her root key, and she makes a new ratchet key too.',
  );
  await go(
    'alice',
    'Alice answers',
    'Every change of direction mixes in new random keys. This is how a chat recovers from a theft.',
  );
  return steps;
}

async function rotation(): Promise<Step[]> {
  const [alice, bob] = await samplePair();
  const oldKey = bob.signedPrekey;
  const [oldName, newKey] = [await fingerprint(oldKey.publicKey), await newPrekey()];
  const newName = await fingerprint(newKey.publicKey);
  const chat = await SampleChat.start(alice, bob);
  const text = 'Sorry, I was offline';
  const { message } = await chat.send('alice', text);
  /** Tries the message with one of Bob's keys, as his app does with the one that the header names. */
  const openWith = async (key: { publicKey: Bytes; privateKey: CryptoKey }) => {
    const { session } = readUnverifiedHeader(message);
    if (session.type !== 'handshake') throw new Error('This is not a first message');
    const { secret } = await acceptHandshake(
      bob,
      { signedPrekey: key.privateKey, oneTimePrekey: null },
      session.handshake,
    );
    try {
      await openMessage(
        await acceptRatchet(secret, key),
        { senderId: 'alice', recipientId: 'bob', sender: alice.identity, recipient: bob.identity },
        message,
      );
      return true;
    } catch (error) {
      if (error instanceof DecryptionError) return false;
      throw error;
    }
  };
  const [opensWithOld, opensWithNew] = [await openWith(oldKey), await openWith(newKey)];
  const weekly = (name: string, state?: Item['state']) => item('Weekly key', name, state);
  return [
    {
      title: 'Bob’s weekly key is on the server',
      text: 'Everyone who starts a chat with him uses this key.',
      left: [],
      middle: [weekly(oldName)],
      right: [weekly(oldName)],
    },
    {
      title: 'Alice writes, but is offline',
      text: 'Her first message is already encrypted with this key. It waits in her browser.',
      left: [item('Waiting', `“${text}”`, 'new'), item('Made for', oldName)],
      middle: [weekly(oldName)],
      right: [weekly(oldName)],
    },
    {
      title: 'After 7 days, Bob’s app makes a new key',
      text: 'It signs the key with its number and date. The old one stays for 30 days, for messages on their way.',
      move: { from: 'right', to: 'middle', label: 'New public key, signed' },
      left: [item('Waiting', `“${text}”`), item('Made for', oldName)],
      middle: [weekly(newName, 'new')],
      right: [weekly(newName, 'new'), item('Old key', `${oldName}, kept`)],
    },
    {
      title: 'Alice’s message arrives late',
      text: 'Its header names the old key, so Bob’s app knows which one to use.',
      move: { from: 'left', to: 'right', label: 'First message' },
      left: [],
      middle: [weekly(newName)],
      right: [
        item(
          'With the old key',
          opensWithOld ? 'Opens' : 'Does not open',
          opensWithOld ? 'good' : 'bad',
        ),
        item('With the new key', opensWithNew ? 'Opens' : 'Does not open'),
      ],
    },
    {
      title: 'After 30 days, the old key is deleted',
      text: 'From now on, nobody can open first messages that were made for it. Not even someone who takes Bob’s device.',
      left: [],
      middle: [weekly(newName)],
      right: [weekly(newName), item('Old key', 'Deleted', 'gone')],
    },
  ];
}

async function verification(): Promise<Step[]> {
  const [alice, bob] = await samplePair();
  const other = await createSampleUser('bob');
  const user = ({ name, identity }: SampleUser) => ({ username: name, identity });
  const [onAlice, onBob, changed] = await Promise.all([
    safetyNumber(user(alice), user(bob)),
    safetyNumber(user(bob), user(alice)),
    safetyNumber(user(alice), user(other)),
  ]);
  const short = (number: string) => `${number.slice(0, 5)} ${number.slice(5, 10)} …`;
  const keyOf = async ({ identity }: SampleUser) => fingerprint(identity.identityKey);
  const [bobKey, otherKey] = [await keyOf(bob), await keyOf(other)];
  const isSame = onAlice === onBob;
  return [
    {
      title: 'The app remembers Bob’s key',
      text: 'Alice’s app got it from the server, so it is only as good as the server’s word.',
      left: [item('Key of Bob', bobKey), item('Compared', 'No')],
      middle: [item('Gave out', bobKey)],
      right: [item('Own key', bobKey)],
    },
    {
      title: 'Both apps make the safety number',
      text: 'It is made from both names and both identity keys, so it has 60 digits and is the same on both sides.',
      left: [item('Safety number', short(onAlice), 'new')],
      middle: [],
      right: [item('Safety number', short(onBob), 'new')],
    },
    {
      title: 'Alice and Bob compare it on a call',
      text: 'Not in this chat, because the server could change what it delivers.',
      left: [
        item('Numbers', isSame ? 'The same' : 'Different', isSame ? 'good' : 'bad'),
        item('Compared', 'Yes', 'good'),
      ],
      middle: [item('Knows about it', 'Nothing')],
      right: [
        item('Numbers', isSame ? 'The same' : 'Different', isSame ? 'good' : 'bad'),
        item('Compared', 'Yes', 'good'),
      ],
    },
    {
      title: 'One day, the server gives out another key',
      text: 'Perhaps Bob made a new account, and perhaps someone is attacking. The app cannot know, so it stops sending and asks.',
      move: { from: 'middle', to: 'left', label: 'Another key for Bob' },
      left: [
        item('Key of Bob', `${otherKey}, not accepted`, 'bad'),
        item('Safety number', short(changed), 'bad'),
        item('Sending', 'Stopped', 'bad'),
      ],
      middle: [item('Gave out', otherKey, 'bad')],
      right: [],
    },
  ];
}

/** Nothing here is computed, because AEGIS does not have it. */
const deviceLinking = (): Promise<Step[]> =>
  Promise.resolve([
    {
      title: 'The new device makes its own keys',
      text: 'It shows them as a code. Private keys would never move between devices.',
      left: [item('Has', 'The account')],
      middle: [],
      right: [item('Has', 'New keys of its own', 'new')],
    },
    {
      title: 'Alice scans the code with her first device',
      text: 'Directly from screen to camera, so the server could not swap the keys.',
      move: { from: 'right', to: 'left', label: 'Code on the screen', isDirect: true },
      left: [item('Knows', 'The keys of the new device', 'new')],
      middle: [item('Sees', 'Nothing')],
      right: [item('Has', 'Keys of its own')],
    },
    {
      title: 'The first device signs a list of devices',
      text: 'With a number that only goes up, so the server could not bring back an old list.',
      move: { from: 'left', to: 'middle', label: 'List number 2, signed' },
      left: [item('List', 'Device 1, device 2', 'new')],
      middle: [item('Stores', 'List number 2', 'new')],
      right: [],
    },
    {
      title: 'Contacts write to both devices',
      text: 'Their apps would check the signature and encrypt one copy for each device. The safety number would stay the same.',
      move: { from: 'middle', to: 'right', label: 'One copy for each device' },
      left: [item('Gets', 'Its own copy')],
      middle: [item('Sees', 'Two encrypted copies')],
      right: [item('Gets', 'Its own copy')],
    },
    {
      title: 'Alice removes a device',
      text: 'She would sign list number 3 without it. It would get no new messages, but keep what it has.',
      move: { from: 'left', to: 'middle', label: 'List number 3, signed' },
      left: [item('List', 'Device 1', 'new')],
      middle: [item('Stores', 'List number 3', 'new')],
      right: [item('Status', 'Removed', 'gone')],
    },
  ]);

async function groupChanges(): Promise<Step[]> {
  const [alice, bob] = await samplePair();
  const carol = await createSampleUser('carol');
  const { changes } = await writeChanges([
    [alice, createGroup(alice, 'Trip')],
    [alice, invite(bob)],
    [bob, { do: 'join' }],
    [alice, invite(carol)],
    [carol, { do: 'join' }],
    [alice, { do: 'remove', user: 'carol' }],
  ]);
  const id = changes[0]?.hash.slice(0, 32) ?? '';
  /** What the app itself makes of the first changes. */
  const after = (count: number): Item[] => {
    const view = viewGroup(id, changes.slice(0, count));
    const last = changes[count - 1];
    const members = [...(view?.members ?? [])].map(([name, { hasJoined }]) =>
      hasJoined ? name : `${name} (invited)`,
    );
    return [
      item('Members', members.join(', '), 'new'),
      item('Change', `${String(count)}, ${last?.hash.slice(0, 8) ?? ''}`),
      item('Change before', last?.content.prev?.slice(0, 8) ?? 'None'),
    ];
  };
  return [
    {
      title: 'Alice creates a group',
      text: 'She signs the first change, and becomes the administrator. The name of the group is made from the hash of this change.',
      left: after(1),
      middle: [item('Knows about groups', 'Nothing')],
      right: [],
    },
    {
      title: 'She invites Bob, and he joins',
      text: 'Both sign their own part. Each change names the hash of the one before.',
      move: { from: 'left', to: 'right', label: 'Invitation, encrypted' },
      left: after(3),
      middle: [item('Sees', 'Encrypted messages between two people')],
      right: after(3),
    },
    {
      title: 'Carol joins too',
      text: 'Everyone gets the change and works out the same list of members.',
      move: { from: 'left', to: 'right', label: 'Change 5, encrypted' },
      left: after(5),
      middle: [item('Sees', 'More encrypted messages')],
      right: after(5),
    },
    {
      title: 'Alice writes to the group',
      text: 'Her app encrypts the message once for each other member, in the chat it has with them.',
      move: { from: 'left', to: 'right', label: '2 encrypted copies' },
      left: after(5).map(oldItem),
      middle: [item('Can guess', 'A group, from the timing')],
      right: after(5).map(oldItem),
    },
    {
      title: 'Alice removes Carol',
      text: 'From now on, nobody makes a copy for her. There is no group key that would have to be changed.',
      move: { from: 'left', to: 'right', label: 'Change 6, encrypted' },
      left: after(6),
      middle: [],
      right: after(6),
    },
  ];
}

export const TOPICS: Walkthrough[] = [
  {
    id: 'key-agreement',
    title: 'Initial key agreement',
    scenario: ['How two people get the same secret, although everything they send can be seen.'],
    people: PEOPLE,
    steps: keyAgreement,
    explanation: [
      'This follows X3DH, a specification by Signal, with the P-256 curve.',
      'The identity keys tie the secret to the two people. The fresh key and the one-time key make it new for every chat.',
      'HKDF turns the four shared values into one secret. The values are never used as a key directly.',
    ],
    limits: 'It proves that the keys belong together, not that they belong to the right person.',
  },
  {
    id: 'session',
    title: 'Session establishment',
    scenario: ['How a chat begins when the other person is offline, and when it is complete.'],
    people: PEOPLE,
    steps: establishment,
    explanation: [
      'Messages before the first answer all carry the keys for the start, in case one of them is lost.',
      'Session, message and deleted key are saved in one step. So a crash cannot leave half of it.',
    ],
    limits:
      'Until the first answer, messages are protected by keys that Bob made in advance, and not yet by fresh ones from both sides.',
  },
  {
    id: 'encryption',
    title: 'Encryption and decryption',
    scenario: ['What happens to one message between two screens.'],
    people: PEOPLE,
    steps: encryption,
    explanation: [
      'The key and the nonce are used only once, because the ratchet makes them new for each message.',
      'The size of the encrypted text is the size of the text plus a small wrapping, so the server can guess how long it is.',
    ],
    limits: 'The server sees both names, the time and the size of each message.',
  },
  {
    id: 'ratchet',
    title: 'Ratchet state',
    scenario: ['Which keys each side has, and when they change. Watch what is marked as new.'],
    people: PEOPLE,
    steps: ratchet,
    explanation: [
      'This is the Double Ratchet, a specification by Signal.',
      'One ratchet turns with every message, and forgets the last key. The other turns with every change of direction, and adds new random keys.',
    ],
    limits:
      'If only one side ever writes, no new random keys are added. Then only the first ratchet protects the chat.',
  },
  {
    id: 'rotation',
    title: 'Key rotation',
    scenario: ['How the key for new chats is replaced every week, without losing messages.'],
    people: PEOPLE,
    steps: rotation,
    explanation: [
      'A key that is used by many chats is worth more to a thief, so it does not live long.',
      'Other apps refuse a weekly key that is older than 45 days, because the server could keep offering a stolen one.',
    ],
    limits:
      'It only happens while the app is open. The identity key is never replaced: it is the account.',
  },
  {
    id: 'verification',
    title: 'Contact verification',
    scenario: ['How two people make sure that they have each other’s real keys.'],
    people: PEOPLE,
    steps: verification,
    explanation: [
      'Each side’s keys and name are hashed with SHA-512, and shown as 30 digits. Both halves together are the number.',
      'If the number changes, the app keeps the old key, marks the contact, and sends nothing until you decide.',
    ],
    limits: 'It only helps if people really compare, and not inside the chat.',
  },
  {
    id: 'device-linking',
    title: 'Device linking',
    scenario: ['How one account could work on two devices.'],
    people: {
      left: { name: 'First device', role: 'Alice’s' },
      middle: { name: 'Server', role: 'Passes things on' },
      right: { name: 'New device', role: 'Alice’s' },
    },
    steps: deviceLinking,
    notice:
      'AEGIS does not have this. An account works in one browser. These steps show the plan, with made-up samples, and no code runs behind them.',
    explanation: [
      'A signed list of devices keeps the server from adding one of its own.',
      'The biggest danger would be a person who is tricked into linking someone else’s device.',
    ],
    limits: 'It is a plan. Details can change before anything is built.',
  },
  {
    id: 'group-changes',
    title: 'Group changes',
    scenario: ['How everyone in a group knows who is in it, without asking the server.'],
    people: PEOPLE,
    steps: groupChanges,
    explanation: [
      'Each app works out the members from the list of signed changes, by the same rules.',
      'If two people change the group at the same moment, every app picks the same one of the two.',
    ],
    limits: 'Whoever was removed keeps the messages from before.',
  },
];
