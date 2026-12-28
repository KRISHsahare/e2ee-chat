/**
 * Fixed examples for every format, in packages/crypto/vectors.json. The first test works them out from
 * docs/PROTOCOL.md, docs/MESSAGE_FORMAT.md and docs/MULTIDEVICE_ARCHITECTURE.md with node:crypto, and
 * nothing from packages/crypto. The others open them with packages/crypto. So a change of any format
 * makes one of them fail. The keys are worthless, because everybody can read them here.
 *
 * After a wanted change: npx vitest run apps/server/test/vectors.test.ts -u
 */
import {
  createCipheriv,
  createECDH,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  pbkdf2Sync,
  sign,
  verify,
} from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type RatchetState,
  acceptHandshake,
  acceptRatchet,
  attachmentId,
  checkRecovery,
  comparisonNumber,
  deviceIdOf,
  deviceListHash,
  openAttachment,
  openBackup,
  openDeviceList,
  openGroupChange,
  openLink,
  openLinkMessage,
  openMessage,
  openRecovery,
  openVault,
  readUnverifiedHeader,
  safetyNumber,
  startHandshake,
} from '@e2ee-chat/crypto';
import { describe, expect, it } from 'vitest';

const FILE = fileURLToPath(new URL('../../../packages/crypto/vectors.json', import.meta.url));
const read = () => JSON.parse(readFileSync(FILE, 'utf8')) as Vectors;

const text = (value: string) => Buffer.from(value);
const sha = (name: string, ...parts: Uint8Array[]) =>
  createHash(name).update(Buffer.concat(parts)).digest();
const uint32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const uint64 = (value: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(value));
  return bytes;
};
const labelled = (label: string, ...data: Uint8Array[]) =>
  Buffer.concat([text(`${label}\0`), ...data]);
const hkdf = (secret: Uint8Array, salt: Uint8Array, label: string, length = 32) =>
  Buffer.from(hkdfSync('sha256', secret, salt, label, length));
const hmac = (key: Buffer, input: number) =>
  createHmac('sha256', key).update(Buffer.of(input)).digest();
const none = Buffer.alloc(0);

/** The ciphertext, and the tag after it. */
function gcm(key: Uint8Array, iv: Uint8Array, content: Uint8Array, aad: Uint8Array) {
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(aad);
  return Buffer.concat([cipher.update(content), cipher.final(), cipher.getAuthTag()]);
}

/** Fixed bytes that look random. */
const fixed = (name: string, length = 32) =>
  sha('sha256', text(`AEGIS test vector: ${name}`)).subarray(0, length);

function keyPair(name: string) {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(fixed(name));
  const publicKey = ecdh.getPublicKey();
  const [x, y] = [publicKey.subarray(1, 33), publicKey.subarray(33)];
  const point = { kty: 'EC', crv: 'P-256', x: x.toString('base64url'), y: y.toString('base64url') };
  const jwk = { ...point, d: fixed(name).toString('base64url') };
  return { ecdh, publicKey, point, jwk };
}
type Pair = ReturnType<typeof keyPair>;

/** ECDSA is random, so a signature that is in the file and still right stays there. */
function signature(name: string, { point, jwk }: Pair, label: string, ...data: Uint8Array[]) {
  const signed = labelled(`e2ee-chat/${label}`, ...data);
  const old = existsSync(FILE) ? read().signatures[name] : undefined;
  const key = createPublicKey({ key: point, format: 'jwk' });
  if (old && verify('sha256', signed, { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(old, 'hex')))
    return Buffer.from(old, 'hex');
  const privateKey = createPrivateKey({ key: jwk, format: 'jwk' });
  return sign('sha256', signed, { key: privateKey, dsaEncoding: 'ieee-p1363' });
}

const PEOPLE = ['alice', 'bob'] as const;
const DEVICES = ['alice', 'alicePhone', 'bob'] as const;
const SENT_AT = 1_798_000_000_000;
const CODE = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const PASSPHRASE = 'correct horse battery staple';

function compute() {
  const names = [...DEVICES.flatMap((name) => [`${name}Identity`, `${name}Signing`])];
  names.push('bobPrekey', 'bobOneTime', 'ephemeral', 'aliceRatchet', 'bobRatchet', 'recovery');
  const pairs = Object.fromEntries(names.map((name) => [name, keyPair(name)]));
  const pair = (name: string) => {
    const found = pairs[name];
    if (!found) throw new Error(name);
    return found;
  };
  const publicKeys = (name: string) => [
    pair(`${name}Identity`).publicKey,
    pair(`${name}Signing`).publicKey,
  ];
  const dh = (ours: string, theirs: string) =>
    pair(ours).ecdh.computeSecret(pair(theirs).publicKey);

  const signatures: Record<string, Buffer> = {};
  for (const name of DEVICES) {
    const key = pair(`${name}Identity`).publicKey;
    const label = 'v1/signature/ecdh-public-key';
    signatures[`${name}Identity`] = signature(
      `${name}Identity`,
      pair(`${name}Signing`),
      label,
      key,
    );
  }
  signatures['bobPrekey'] = signature(
    'bobPrekey',
    pair('bobSigning'),
    'v2/signature/signed-prekey',
    ...[uint32(9), uint64(SENT_AT), pair('bobPrekey').publicKey],
  );

  // The handshake and the ratchet.
  const results = [
    dh('aliceIdentity', 'bobPrekey'),
    dh('ephemeral', 'bobIdentity'),
    dh('ephemeral', 'bobPrekey'),
    dh('ephemeral', 'bobOneTime'),
  ];
  const firstRoot = (version: 3 | 4, count: number) =>
    hkdf(
      Buffer.concat(results.slice(0, count)),
      none,
      `e2ee-chat/v${String(version)}/ratchet/initial-root-key`,
    );
  const turn = (root: Buffer, result: Buffer) => ({
    rootKey: hkdf(result, root, 'e2ee-chat/v3/ratchet/root-key'),
    chainKey: hkdf(result, root, 'e2ee-chat/v3/ratchet/chain-key'),
  });
  const start = turn(firstRoot(3, 4), dh('aliceRatchet', 'bobPrekey'));
  const answer = turn(start.rootKey, dh('bobRatchet', 'aliceRatchet'));
  const sessionId = sha(
    'sha256',
    labelled('e2ee-chat/v2/session-id', pair('ephemeral').publicKey),
  ).subarray(0, 16);
  const deviceId = (name: string) =>
    sha('sha256', labelled('e2ee-chat/v1/hash/device-id', ...publicKeys(name))).subarray(0, 16);

  const handshake = (oneTime: boolean) =>
    Buffer.concat([
      ...[Buffer.of(1), ...publicKeys('alice'), signatures['aliceIdentity'] ?? none],
      ...[pair('ephemeral').publicKey, uint32(9)],
      ...(oneTime ? [Buffer.of(1), uint32(4)] : [Buffer.of(0)]),
    ]);
  const user = (name: string) => Buffer.concat([Buffer.of(name.length), text(name)]);
  function message(options: {
    from: (typeof PEOPLE)[number];
    chainKey: Buffer;
    counter: number;
    session: Buffer;
    content: string;
    ratchet: string;
    devices?: [string, string];
  }) {
    const { from, chainKey, counter, session, content, ratchet, devices } = options;
    const to = from === 'alice' ? 'bob' : 'alice';
    let chain = chainKey;
    for (let i = 0; i < counter; i++) chain = hmac(chain, 2);
    const messageKey = hmac(chain, 1);
    const header = Buffer.concat([
      ...[Buffer.of(devices ? 4 : 3), fixed(`id ${content}`, 16), uint64(SENT_AT)],
      ...[user(from), user(to), ...(devices ?? []).map(deviceId), session],
      ...[pair(ratchet).publicKey, uint32(counter), uint32(0)],
    ]);
    const additionalData = Buffer.concat([
      ...[header, ...publicKeys(from), ...publicKeys(to)],
      ...(devices ?? []).flatMap(publicKeys),
    ]);
    const iv = fixed(`iv ${content}`, 12);
    const sealed = Buffer.concat([header, iv, gcm(messageKey, iv, text(content), additionalData)]);
    return { content, messageKey, additionalData, message: sealed };
  }
  const first = { from: 'alice', ratchet: 'aliceRatchet', session: handshake(true) } as const;
  const messages = {
    first: message({ ...first, chainKey: start.chainKey, counter: 0, content: 'Hello Bob' }),
    third: message({ ...first, chainKey: start.chainKey, counter: 2, content: 'Olá 👋' }),
    withoutOneTimePrekey: message({
      ...first,
      session: handshake(false),
      chainKey: turn(firstRoot(3, 3), dh('aliceRatchet', 'bobPrekey')).chainKey,
      counter: 0,
      content: 'Only three results',
    }),
    answer: message({
      from: 'bob',
      ratchet: 'bobRatchet',
      session: Buffer.concat([Buffer.of(2), sessionId]),
      chainKey: answer.chainKey,
      counter: 0,
      content: 'Hello Alice',
    }),
    // Alice's first device, whose keys are those of the account, to Bob's.
    betweenDevices: message({
      ...first,
      chainKey: turn(firstRoot(4, 4), dh('aliceRatchet', 'bobPrekey')).chainKey,
      counter: 0,
      content: 'Format 4',
      devices: ['alice', 'bob'],
    }),
  };

  // Numbers that people compare.
  const digits = (hash: Buffer, groups: number) =>
    Array.from({ length: groups }, (_, i) =>
      String(hash.readUIntBE(i * 5, 5) % 100_000).padStart(5, '0'),
    ).join('');
  const half = (name: string) =>
    digits(
      sha('sha512', labelled('e2ee-chat/v1/safety-number', ...publicKeys(name), text(name))),
      6,
    );

  // Files, the passphrase, and backups.
  const content = text('What is in the file');
  const paddedSize = 20;
  const secret = fixed('file secret');
  const fileIv = fixed('file iv', 12);
  const fileData = Buffer.concat([
    fileIv,
    gcm(
      hkdf(secret, none, 'e2ee-chat/v2/key/attachment-encryption'),
      fileIv,
      Buffer.concat([content, Buffer.alloc(paddedSize - content.length)]),
      labelled('e2ee-chat/v1/attachment', uint32(content.length)),
    ),
  ]);
  const vault = { salt: fixed('vault salt', 16), rounds: 600_000, iv: fixed('vault iv', 12) };
  const wrappingKey = pbkdf2Sync(PASSPHRASE, vault.salt, vault.rounds, 32, 'sha256');
  const dataKey = fixed('data key');
  const recordIv = fixed('record iv', 12);
  const sealFile = (kind: 'backup' | 'recovery', inside: Buffer) => {
    const start = labelled(`e2ee-chat/v1/${kind}`, fixed(`${kind} salt`, 16));
    const iv = fixed(`${kind} iv`, 12);
    const key = hkdf(text(CODE), fixed(`${kind} salt`, 16), `e2ee-chat/v1/key/${kind}`);
    return Buffer.concat([start, iv, gcm(key, iv, inside, start)]);
  };

  // Several devices.
  const base64 = (bytes: Uint8Array | undefined) => Buffer.from(bytes ?? none).toString('base64');
  const keysOf = (name: string) => ({
    identityKey: base64(pair(`${name}Identity`).publicKey),
    signingKey: base64(pair(`${name}Signing`).publicKey),
  });
  const claim = [pair('aliceSigning').publicKey, text('alice')];
  for (const name of ['alice', 'alicePhone']) {
    signatures[`${name}Proof`] = signature(
      `${name}Proof`,
      pair(`${name}Signing`),
      'v1/signature/device-proof',
      ...claim,
    );
  }
  const listBody = JSON.stringify({
    ...{ v: 1, user: 'alice', number: 1, prev: null, at: SENT_AT, account: keysOf('alice') },
    recovery: base64(pair('recovery').publicKey),
    devices: ['alice', 'alicePhone'].map((name) => ({
      id: deviceId(name).toString('hex'),
      ...keysOf(name),
      identityKeySignature: base64(signatures[`${name}Identity`]),
      proof: base64(signatures[`${name}Proof`]),
      addedAt: SENT_AT,
    })),
  });
  const listHash = sha('sha256', labelled('e2ee-chat/v1/hash/device-list', text(listBody)));
  signatures['deviceList'] = signature(
    'deviceList',
    pair('aliceSigning'),
    'v1/signature/device-list',
    text(listBody),
  );
  const linkId = hkdf(text(CODE), none, 'e2ee-chat/v1/link/id', 16).toString('hex');
  const linkIv = fixed('link iv', 12);
  const linkContent = 'The first device offers';
  const claimed = [listHash, ...publicKeys('bob'), text('alice')];
  signatures['recovery'] = signature(
    'recovery',
    pair('recovery'),
    'v1/signature/recovery',
    ...claimed,
  );
  const pkcs8 = createPrivateKey({ key: pair('recovery').jwk, format: 'jwk' }).export({
    ...{ format: 'der', type: 'pkcs8' },
  }) as Buffer;

  // A change to a group.
  const groupBody = JSON.stringify({
    ...{ v: 1, group: null, number: 0, prev: null, by: 'alice', key: keysOf('alice').signingKey },
    action: { do: 'create', name: 'Family', about: '', keys: keysOf('alice'), nonce: 'fixed' },
  });
  const groupHash = sha('sha256', labelled('e2ee-chat/v1/hash/group-change', text(groupBody)));
  signatures['groupChange'] = signature(
    'groupChange',
    pair('aliceSigning'),
    'v1/signature/group-change',
    text(groupBody),
  );

  return {
    about: 'Fixed examples, in hex. The keys are public and must never be used.',
    users: { alice: 'alice', bob: 'bob' },
    sentAt: SENT_AT,
    signedPrekeyId: 9,
    oneTimePrekeyId: 4,
    keys: Object.fromEntries(
      names.map((name) => [name, { private: fixed(name), public: pair(name).publicKey }]),
    ),
    signatures,
    handshake: {
      dh1: results[0],
      dh2: results[1],
      dh3: results[2],
      dh4: results[3],
      sessionId,
      firstRootKeyFormat3: firstRoot(3, 4),
      firstRootKeyFormat3WithoutOneTimePrekey: firstRoot(3, 3),
      firstRootKeyFormat4: firstRoot(4, 4),
    },
    ratchet: { aliceSends: start, bobAnswers: answer },
    messages,
    deviceIds: Object.fromEntries(DEVICES.map((name) => [name, deviceId(name)])),
    safetyNumber: PEOPLE.map(half).sort().join(''),
    file: { content, secret, sha256: sha('sha256', fileData), data: fileData },
    fileToken: { token: fixed('token'), id: sha('sha256', fixed('token')) },
    vault: {
      passphrase: PASSPHRASE,
      ...vault,
      wrappingKey,
      dataKey,
      wrappedKey: gcm(wrappingKey, vault.iv, dataKey, text('e2ee-chat/v1/vault-key')),
      record: { content, iv: recordIv, ciphertext: gcm(dataKey, recordIv, content, none) },
    },
    code: CODE,
    backup: { content, file: sealFile('backup', content) },
    recovery: {
      file: sealFile(
        'recovery',
        Buffer.concat([pair('recovery').publicKey, Buffer.of(pkcs8.length), pkcs8, text('alice')]),
      ),
      lastList: listHash,
    },
    deviceList: { body: listBody, hash: listHash },
    link: {
      id: linkId,
      content: linkContent,
      offer: Buffer.concat([
        linkIv,
        gcm(
          hkdf(text(CODE), none, 'e2ee-chat/v1/key/link-from-first-device'),
          linkIv,
          text(linkContent),
          text(`e2ee-chat/v1/link-message\0${linkId}\0offer`),
        ),
      ]),
      comparisonNumber: digits(
        sha(
          'sha512',
          labelled(
            'e2ee-chat/v1/link-comparison',
            ...[text(linkId), ...publicKeys('alice'), ...publicKeys('alicePhone')],
          ),
        ),
        4,
      ),
    },
    groupChange: { body: groupBody, hash: groupHash, groupId: groupHash.subarray(0, 16) },
  };
}

/** What the file has: the same, with bytes as hex. */
type AsHex<T> = T extends Buffer | undefined
  ? string
  : T extends object
    ? { [K in keyof T]: AsHex<T[K]> }
    : T;
type Vectors = AsHex<ReturnType<typeof compute>>;

const toHex = (_: string, value: unknown) =>
  typeof value === 'object' && value !== null && 'type' in value && value.type === 'Buffer'
    ? Buffer.from((value as unknown as { data: number[] }).data).toString('hex')
    : value;

it('the examples follow from the documents', async () => {
  const computed = `${JSON.stringify(compute(), toHex, 2)}\n`;
  await expect(computed).toMatchFileSnapshot(FILE);
});

describe('packages/crypto', () => {
  const vectors = read();
  const bytes = (hex = '') => new Uint8Array(Buffer.from(hex, 'hex'));
  const publicKey = (name: string) => bytes(vectors.keys[name]?.public);
  const identity = (name: string) => ({
    identityKey: publicKey(`${name}Identity`),
    signingKey: publicKey(`${name}Signing`),
    identityKeySignature: bytes(vectors.signatures[`${name}Identity`]),
  });
  const importPrivate = (name: string) =>
    crypto.subtle.importKey(
      'jwk',
      keyPair(name).jwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveKey', 'deriveBits'],
    );
  const [alice, bob] = [identity('alice'), identity('bob')];
  const context = { senderId: 'alice', recipientId: 'bob', sender: alice, recipient: bob };

  async function bobsState(message: Uint8Array<ArrayBuffer>, version: 3 | 4 = 3) {
    const { session } = readUnverifiedHeader(message);
    if (session.type !== 'handshake') throw new Error('Not a first message');
    const signedPrekey = await importPrivate('bobPrekey');
    const oneTimePrekey =
      session.handshake.oneTimePrekeyId === null ? null : await importPrivate('bobOneTime');
    const { secret, sessionId } = await acceptHandshake(
      { identity: bob, identityPrivateKey: await importPrivate('bobIdentity') },
      { signedPrekey, oneTimePrekey },
      session.handshake,
    );
    expect(sessionId).toEqual(bytes(vectors.handshake.sessionId));
    const own = { publicKey: publicKey('bobPrekey'), privateKey: signedPrekey };
    return acceptRatchet(secret, own, version);
  }

  it('opens the first messages, also with one missing and without a one-time prekey', async () => {
    const { first, third, withoutOneTimePrekey } = vectors.messages;
    const opened = await openMessage(
      await bobsState(bytes(first.message)),
      context,
      bytes(first.message),
    );
    expect(opened.text).toBe(first.content);
    const later = await openMessage(opened.state, context, bytes(third.message));
    expect(later.text).toBe(third.content);
    expect(later.state.skippedKeys).toHaveLength(1);
    const other = bytes(withoutOneTimePrekey.message);
    expect((await openMessage(await bobsState(other), context, other)).text).toBe(
      withoutOneTimePrekey.content,
    );
  });

  it('opens the answer after the ratchet has turned', async () => {
    const { answer } = vectors.messages;
    const state: RatchetState = {
      rootKey: bytes(vectors.ratchet.aliceSends.rootKey),
      ownKeyPair: {
        publicKey: publicKey('aliceRatchet'),
        privateKey: await importPrivate('aliceRatchet'),
      },
      peerKey: publicKey('bobPrekey'),
      sending: null,
      receiving: null,
      previousCount: 0,
      skippedKeys: [],
    };
    const back = { senderId: 'bob', recipientId: 'alice', sender: bob, recipient: alice };
    expect((await openMessage(state, back, bytes(answer.message))).text).toBe(answer.content);
  });

  it('opens a message between two devices, and only as one', async () => {
    const { betweenDevices } = vectors.messages;
    const message = bytes(betweenDevices.message);
    const devices = { sender: alice, recipient: bob };
    const opened = await openMessage(await bobsState(message, 4), { ...context, devices }, message);
    expect(opened.text).toBe(betweenDevices.content);
    for (const [state, expected] of [
      [await bobsState(message, 4), context],
      [await bobsState(message, 3), { ...context, devices }],
    ] as const) {
      await expect(openMessage(state, expected, message)).rejects.toThrow();
    }
  });

  it('refuses the messages after small changes that keep the form right', async () => {
    const message = bytes(vectors.messages.first.message);
    const at = (offset: number, value: number) =>
      message.map((byte, index) => (index === offset ? value : byte));
    const ciphertext = text(vectors.messages.first.content).length + 16;
    const ratchetFields = message.length - ciphertext - 12;
    const state = await bobsState(message);
    const changed: [string, Uint8Array<ArrayBuffer>][] = [
      ['another ID', at(1, (message[1] ?? 0) ^ 1)],
      ['another time', at(24, 1)],
      ['a later counter', at(ratchetFields - 5, 1)],
      ['a longer chain before', at(ratchetFields - 1, 1)],
      ['another signed prekey ID', at(ratchetFields - 79, 8)],
      ['a shorter tag', message.slice(0, -1)],
      ['something after the end', new Uint8Array([...message, 0])],
    ];
    for (const [name, one] of changed) {
      expect(one, name).not.toEqual(message);
      await expect(openMessage(state, context, one), name).rejects.toThrow(
        'could not be decrypted',
      );
    }
    expect((await openMessage(state, context, message)).text).toBe('Hello Bob');
  });

  it('accepts the signed prekey, and not with another ID or date', async () => {
    const signedPrekey = {
      ...{ keyId: vectors.signedPrekeyId, createdAt: vectors.sentAt },
      publicKey: publicKey('bobPrekey'),
      signature: bytes(vectors.signatures['bobPrekey']),
    };
    const own = { identity: alice, identityPrivateKey: await importPrivate('aliceIdentity') };
    const start = (prekey: typeof signedPrekey) =>
      startHandshake(own, { identity: bob, signedPrekey: prekey, oneTimePrekey: null });
    expect((await start(signedPrekey)).handshake.signedPrekeyId).toBe(9);
    await expect(start({ ...signedPrekey, keyId: 10 })).rejects.toThrow('signature');
    await expect(start({ ...signedPrekey, createdAt: SENT_AT + 1 })).rejects.toThrow('signature');
  });

  it('gives the same numbers, IDs and hashes', async () => {
    const both = PEOPLE.map((username) => ({ username, identity: identity(username) }));
    const [a, b] = both;
    if (!a || !b) throw new Error('Nobody');
    expect(await safetyNumber(b, a)).toBe(vectors.safetyNumber);
    for (const name of DEVICES) {
      expect(await deviceIdOf(identity(name))).toBe(vectors.deviceIds[name]);
    }
    const { body, hash } = vectors.groupChange;
    const signed = bytes(vectors.signatures['groupChange']);
    expect(await openGroupChange(alice.signingKey, body, signed)).toEqual(bytes(hash));
  });

  it('opens the file, the vault and the backup', async () => {
    const { file, fileToken, vault, backup, code } = vectors;
    const key = {
      secret: bytes(file.secret),
      hash: bytes(file.sha256),
      size: bytes(file.content).length,
    };
    expect(await openAttachment(key, bytes(file.data))).toEqual(bytes(file.content));
    expect(await attachmentId(bytes(fileToken.token))).toEqual(bytes(fileToken.id));
    expect(await openBackup(code, bytes(backup.file))).toEqual(bytes(backup.content));
    const dataKey = await openVault(vault.passphrase, {
      salt: bytes(vault.salt),
      rounds: vault.rounds,
      iv: bytes(vault.iv),
      wrappedKey: bytes(vault.wrappedKey),
    });
    const opened = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes(vault.record.iv) },
      dataKey,
      bytes(vault.record.ciphertext),
    );
    expect(new Uint8Array(opened)).toEqual(bytes(vault.record.content));
  });

  it('accepts the device list, the link and the recovery', async () => {
    const { deviceList, link: expected, recovery, code } = vectors;
    const owner = { username: 'alice', identity: alice };
    const signed = { body: deviceList.body, signature: bytes(vectors.signatures['deviceList']) };
    expect((await openDeviceList(owner, signed)).devices).toHaveLength(2);
    expect(await deviceListHash(deviceList.body)).toEqual(bytes(deviceList.hash));

    const link = await openLink(code);
    if (!link) throw new Error('Not a code');
    expect(link.id).toBe(expected.id);
    const offer = await openLinkMessage(link, 'offer', bytes(expected.offer));
    expect(Buffer.from(offer).toString()).toBe(expected.content);
    await expect(openLinkMessage(link, 'answer', bytes(expected.offer))).rejects.toThrow();
    expect(await comparisonNumber(link.id, alice, identity('alicePhone'))).toBe(
      expected.comparisonNumber,
    );

    const file = await openRecovery(code, bytes(recovery.file));
    expect(file.username).toBe('alice');
    expect(file.publicKey).toEqual(publicKey('recovery'));
    const claim = { username: 'alice', identity: bob, lastList: bytes(recovery.lastList) };
    await checkRecovery(file.publicKey, claim, bytes(vectors.signatures['recovery']));
  });
});
