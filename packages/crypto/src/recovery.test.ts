import { beforeAll, describe, expect, it } from 'vitest';
import { openBackup, sealBackup } from './backup.ts';
import {
  type SignedDeviceList,
  deviceListHash,
  openDeviceList,
  proveDevice,
  signDeviceList,
} from './device-list.ts';
import { DecryptionError, InvalidMessageError, InvalidSignatureError } from './errors.ts';
import { createSignedIdentity } from './handshake.ts';
import { generateEcdhKeyPair, generateSigningKeyPair } from './keys.ts';
import { checkRecovery, createRecovery, openRecovery, signRecovery } from './recovery.ts';

async function newKeys() {
  const signing = await generateSigningKeyPair();
  const identity = await createSignedIdentity(await generateEcdhKeyPair(), signing);
  return { identity, privateKey: signing.privateKey };
}

let lost: Awaited<ReturnType<typeof newKeys>>;
let fresh: Awaited<ReturnType<typeof newKeys>>;
let made: Awaited<ReturnType<typeof createRecovery>>;
let list: SignedDeviceList;

beforeAll(async () => {
  [lost, fresh] = [await newKeys(), await newKeys()];
  made = await createRecovery('alice');
  list = await signDeviceList(
    lost.privateKey,
    { username: 'alice', identity: lost.identity },
    {
      number: 1,
      previous: null,
      at: Date.now(),
      recovery: made.publicKey,
      devices: [
        {
          identity: lost.identity,
          proof: await proveDevice(lost.privateKey, 'alice', lost.identity.signingKey),
          addedAt: 1,
        },
      ],
    },
  );
});

const statement = async (username = 'alice') => ({
  username,
  identity: fresh.identity,
  lastList: await deviceListHash(list.body),
});

it('is announced in the signed list of devices', async () => {
  const opened = await openDeviceList({ username: 'alice', identity: lost.identity }, list);
  expect(opened.recovery).toEqual(made.publicKey);
});

it('proves, with the file and its code, that new keys belong to the same user', async () => {
  const { username, publicKey, privateKey } = await openRecovery(made.code, made.file);
  expect(username).toBe('alice');
  expect(publicKey).toEqual(made.publicKey);
  expect(privateKey.extractable).toBe(false);
  const claim = await statement();
  const signature = await signRecovery(privateKey, claim);
  await checkRecovery(made.publicKey, claim, signature);
});

describe('refuses', () => {
  it('a wrong code, a changed file and other files', async () => {
    const { file, code } = made;
    const other = await createRecovery('alice');
    await expect(openRecovery(other.code, file)).rejects.toThrow(DecryptionError);
    const changed = file.slice();
    changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
    await expect(openRecovery(code, changed)).rejects.toThrow(DecryptionError);
    const backup = await sealBackup(new Uint8Array([1]));
    await expect(openRecovery(backup.code, backup.file)).rejects.toThrow(InvalidMessageError);
    await expect(openBackup(code, file)).rejects.toThrow(InvalidMessageError);
  });

  it('the proof for other keys, another user, another list or by another key', async () => {
    const { privateKey } = await openRecovery(made.code, made.file);
    const claim = await statement();
    const signature = await signRecovery(privateKey, claim);
    const wrong = [
      { ...claim, username: 'mallory' },
      { ...claim, identity: lost.identity },
      { ...claim, identity: { ...claim.identity, identityKey: lost.identity.identityKey } },
      { ...claim, lastList: new Uint8Array(32) },
    ];
    for (const one of wrong) {
      await expect(checkRecovery(made.publicKey, one, signature)).rejects.toThrow(
        InvalidSignatureError,
      );
    }
    const other = await createRecovery('alice');
    await expect(checkRecovery(other.publicKey, claim, signature)).rejects.toThrow(
      InvalidSignatureError,
    );
  });
});

it('does not contain the key or the name in readable form', () => {
  expect(new TextDecoder('latin1').decode(made.file)).not.toContain('alice');
});
