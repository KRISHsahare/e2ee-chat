import { describe, expect, it } from 'vitest';
import { concatBytes } from './bytes.ts';
import { InvalidPublicKeyError, InvalidSignatureError } from './errors.ts';
import { acceptHandshake, signPrekey, startHandshake } from './handshake.ts';
import { deriveEncryptionKey } from './key-derivation.ts';
import { importEcdhPublicKey } from './keys.ts';
import { sign } from './signatures.ts';
import { createUser, isSameKey } from './test-helpers.ts';

const messageKey = (secret: CryptoKey) => deriveEncryptionKey(secret, 'messageEncryption');

async function sameSecret(a: CryptoKey, b: CryptoKey): Promise<boolean> {
  return isSameKey(await messageKey(a), await messageKey(b));
}

describe.each([
  ['with a one-time prekey', true],
  ['without a one-time prekey', false],
])('handshake %s', (_name, withOneTimePrekey) => {
  it('gives both sides the same secret and session ID', async () => {
    const [alice, bob] = await Promise.all([createUser(), createUser(withOneTimePrekey)]);
    const started = await startHandshake(alice.own, bob.bundle);
    const accepted = await acceptHandshake(bob.own, bob.prekeys, started.handshake);

    expect(started.handshake.oneTimePrekeyId).toBe(withOneTimePrekey ? 7 : null);
    expect(await sameSecret(started.secret, accepted.secret)).toBe(true);
    expect(accepted.sessionId).toEqual(started.sessionId);
    expect(started.secret.extractable).toBe(false);
    expect(started.secret.usages).toEqual(['deriveKey']);
  });

  it('combines exactly the documented ECDH results, in order', async () => {
    const [alice, bob] = await Promise.all([createUser(), createUser(withOneTimePrekey)]);
    const { secret, handshake } = await startHandshake(alice.own, bob.bundle);

    // Computed independently, from Bob's private keys.
    const dh = async (privateKey: CryptoKey, publicKey: Uint8Array<ArrayBuffer>) =>
      new Uint8Array(
        await crypto.subtle.deriveBits(
          { name: 'ECDH', public: await importEcdhPublicKey(publicKey) },
          privateKey,
          256,
        ),
      );
    const { signedPrekey, oneTimePrekey } = bob.prekeys;
    const inputs = [
      await dh(signedPrekey, alice.own.identity.identityKey),
      await dh(bob.own.identityPrivateKey, handshake.ephemeralKey),
      await dh(signedPrekey, handshake.ephemeralKey),
      ...(oneTimePrekey ? [await dh(oneTimePrekey, handshake.ephemeralKey)] : []),
    ];
    const importSecret = (bytes: Uint8Array<ArrayBuffer>) =>
      crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey']);

    expect(await sameSecret(secret, await importSecret(concatBytes(...inputs)))).toBe(true);
    // Every one of them matters.
    for (const skipped of inputs.keys()) {
      const rest = inputs.filter((_, index) => index !== skipped);
      expect(await sameSecret(secret, await importSecret(concatBytes(...rest)))).toBe(false);
    }
  });
});

it('gives a new secret and session every time', async () => {
  const [alice, bob] = await Promise.all([createUser(), createUser()]);
  const first = await startHandshake(alice.own, bob.bundle);
  const second = await startHandshake(alice.own, bob.bundle);
  expect(await sameSecret(first.secret, second.secret)).toBe(false);
  expect(first.sessionId).not.toEqual(second.sessionId);
});

it("fails for anyone missing one of the recipient's private keys", async () => {
  const [alice, bob, eve] = await Promise.all([createUser(), createUser(), createUser()]);
  const { secret, handshake } = await startHandshake(alice.own, bob.bundle);
  const attempts = [
    { own: eve.own, prekeys: bob.prekeys },
    { own: bob.own, prekeys: { ...bob.prekeys, signedPrekey: eve.prekeys.signedPrekey } },
    { own: bob.own, prekeys: { ...bob.prekeys, oneTimePrekey: eve.prekeys.oneTimePrekey } },
    { own: bob.own, prekeys: { ...bob.prekeys, oneTimePrekey: null } },
  ];
  for (const { own, prekeys } of attempts) {
    const accepted = await acceptHandshake(own, prekeys, handshake);
    expect(await sameSecret(secret, accepted.secret)).toBe(false);
  }
});

it("does not let Mallory pose as Alice with Alice's public keys", async () => {
  const [alice, bob, mallory] = await Promise.all([createUser(), createUser(), createUser()]);
  const forged = { ...mallory.own, identity: alice.own.identity };
  const { secret, handshake } = await startHandshake(forged, bob.bundle);
  const accepted = await acceptHandshake(bob.own, bob.prekeys, handshake);
  expect(await sameSecret(secret, accepted.secret)).toBe(false);
});

describe('the sender refuses', () => {
  it('a prekey with a bad signature', async () => {
    const [alice, bob, mallory] = await Promise.all([createUser(), createUser(), createUser()]);
    const { signedPrekey } = bob.bundle;
    const flipped = signedPrekey.signature.slice();
    flipped[0] = (flipped[0] ?? 0) ^ 1;

    const badPrekeys = [
      { ...signedPrekey, signature: flipped },
      { ...signedPrekey, signature: new Uint8Array(64) },
      // The server swaps in its own key, with or without its own signature.
      { ...signedPrekey, publicKey: mallory.bundle.signedPrekey.publicKey },
      mallory.bundle.signedPrekey,
      // The server changes what the signature covers, or claims that it is the older kind.
      { ...signedPrekey, keyId: 2 },
      { ...signedPrekey, createdAt: (signedPrekey.createdAt ?? 0) + 1 },
      { ...signedPrekey, createdAt: 0.5 },
      { ...signedPrekey, createdAt: -1 },
      { ...signedPrekey, createdAt: null },
      // A genuine signature by Bob, but made for his identity key.
      {
        keyId: 1,
        createdAt: null,
        publicKey: bob.own.identity.identityKey,
        signature: bob.own.identity.identityKeySignature,
      },
    ];
    for (const bad of badPrekeys) {
      await expect(startHandshake(alice.own, { ...bob.bundle, signedPrekey: bad })).rejects.toThrow(
        InvalidSignatureError,
      );
    }
  });

  it('a prekey in the older form that claims to have a date', async () => {
    const [alice, bob] = await Promise.all([createUser(), createUser()]);
    const { publicKey } = bob.bundle.signedPrekey;
    const signature = await sign(bob.signingPrivateKey, 'signedPrekey', publicKey);
    const older = { keyId: 1, createdAt: null, publicKey, signature };
    const start = (signedPrekey: typeof bob.bundle.signedPrekey) =>
      startHandshake(alice.own, { ...bob.bundle, signedPrekey });
    await expect(start(older)).resolves.toBeDefined();
    await expect(start({ ...older, createdAt: 1 })).rejects.toThrow(InvalidSignatureError);
  });

  it('an identity key that the signing key did not sign', async () => {
    const [alice, bob, mallory] = await Promise.all([createUser(), createUser(), createUser()]);
    const identity = {
      ...bob.bundle.identity,
      identityKey: mallory.own.identity.identityKey,
    };
    await expect(startHandshake(alice.own, { ...bob.bundle, identity })).rejects.toThrow(
      InvalidSignatureError,
    );
  });

  it('prekeys that are not on the curve, even when signed', async () => {
    const [alice, bob] = await Promise.all([createUser(), createUser()]);
    const offCurve = bob.bundle.signedPrekey.publicKey.slice();
    offCurve[64] = (offCurve[64] ?? 0) ^ 1;
    const details = { keyId: 1, createdAt: 1, publicKey: offCurve };
    const signedPrekey = {
      ...details,
      signature: await signPrekey(bob.signingPrivateKey, details),
    };
    const oneTimePrekey = { keyId: 7, publicKey: offCurve };
    for (const bad of [{ signedPrekey }, { oneTimePrekey }]) {
      await expect(startHandshake(alice.own, { ...bob.bundle, ...bad })).rejects.toThrow(
        InvalidPublicKeyError,
      );
    }
  });
});

it('the recipient refuses a sender identity with a bad signature', async () => {
  const [alice, bob] = await Promise.all([createUser(), createUser()]);
  const { handshake } = await startHandshake(alice.own, bob.bundle);
  const identityKeySignature = new Uint8Array(64);
  const identity = { ...handshake.identity, identityKeySignature };
  await expect(acceptHandshake(bob.own, bob.prekeys, { ...handshake, identity })).rejects.toThrow(
    InvalidSignatureError,
  );
});
