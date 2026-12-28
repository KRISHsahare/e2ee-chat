import { z } from 'zod';
import { LIMITS } from './config.ts';
import { LINK_PARTS } from './link-mailbox.ts';
import { LABELS, PUSH_KINDS, isPushAddress } from './push.ts';

const PUBLIC_KEY_BYTES = 65;
const SIGNATURE_BYTES = 64;
export const CHALLENGE_BYTES = 32;
const FILE_TOKEN_BYTES = 32;
const HASH_BYTES = 32;

/** Standard padded base64 that decodes to between min and max bytes. */
function base64(min: number, max = min) {
  return z
    .string()
    .max(Math.ceil(max / 3) * 4)
    .transform((value, context) => {
      const bytes = Buffer.from(value, 'base64');
      // Buffer ignores invalid characters, so compare the round trip.
      if (bytes.length < min || bytes.length > max || bytes.toString('base64') !== value) {
        context.addIssue('Invalid base64 or length');
        return z.NEVER;
      }
      return new Uint8Array(bytes);
    });
}

const publicKey = base64(PUBLIC_KEY_BYTES);
const signature = base64(SIGNATURE_BYTES);
const keyId = z.int().min(0).max(0xffffffff);
/** Milliseconds since 1970. */
const timestamp = z.int().min(0);

const oneTimePrekeys = z
  .array(z.strictObject({ keyId, publicKey }))
  .max(LIMITS.prekeysPerUpload)
  .refine((keys) => new Set(keys.map((key) => key.keyId)).size === keys.length, 'Repeated key ID');

export const usernameSchema = z.string().regex(/^[a-z0-9_]{3,32}$/);

// Every object is strict: unknown fields are refused, not ignored. A client that sends a
// "privateKey" or "from" field by mistake gets an error.

export const registrationSchema = z.strictObject({
  username: usernameSchema,
  identityKey: publicKey,
  identityKeySignature: signature,
  signingKey: publicKey,
  /** Apps from before prekeys had a date leave it out, and use another signature. */
  signedPrekey: z.strictObject({ keyId, publicKey, signature, createdAt: timestamp.optional() }),
  oneTimePrekeys,
});
export type Registration = z.infer<typeof registrationSchema>;
/** New keys for an account whose first device was lost, signed with its recovery key. */
export const recoverySchema = z.strictObject({ registration: registrationSchema, signature });
export type OneTimePrekey = Registration['oneTimePrekeys'][number];

/** In hexadecimal, 16 bytes. */
const deviceId = z
  .string()
  .regex(/^[0-9a-f]{32}$/)
  .transform((value) => new Uint8Array(Buffer.from(value, 'hex')));
const listNumber = z.int().min(1).max(0xffffffff);

/** Without a device, it is about the first one. Apps from before there were several leave it out. */
export const challengeRequestSchema = z.strictObject({
  username: usernameSchema,
  deviceId: deviceId.optional(),
});

export const loginSchema = z.strictObject({
  username: usernameSchema,
  deviceId: deviceId.optional(),
  challenge: base64(CHALLENGE_BYTES),
  signature,
});

export const signedPrekeySchema = z.strictObject({
  keyId,
  createdAt: timestamp,
  publicKey,
  signature,
});
export type SignedPrekey = z.infer<typeof signedPrekeySchema>;

/** The list stays a text, because the signature is over exactly these characters. */
export const deviceListSchema = z.strictObject({
  list: z.string().max(LIMITS.deviceListBytes),
  signature,
});

/** While a device is being linked. The content is encrypted. */
const linkMessage = base64(1, LIMITS.linkMessageBytes);
export const linkIdSchema = z.string().regex(/^[0-9a-f]{32}$/);
export const newLinkSchema = z.strictObject({ id: linkIdSchema, offer: linkMessage });
export const linkPartSchema = z.enum(LINK_PARTS);
export const linkMessageSchema = z.strictObject({ message: linkMessage });

export const listNumberSchema = z.coerce.number().pipe(listNumber);

/** What the text of a signed list says. */
export const deviceListBodySchema = z.strictObject({
  v: z.literal(1),
  user: usernameSchema,
  number: listNumber,
  /** The hash of the list before. */
  prev: base64(HASH_BYTES).nullable(),
  at: timestamp,
  account: z.strictObject({ identityKey: publicKey, signingKey: publicKey }),
  recovery: publicKey.nullable(),
  devices: z
    .array(
      z.strictObject({
        id: deviceId,
        identityKey: publicKey,
        signingKey: publicKey,
        identityKeySignature: signature,
        proof: signature,
        addedAt: timestamp,
      }),
    )
    .min(1)
    .max(LIMITS.devicesInList),
});
export type DeviceList = z.infer<typeof deviceListBodySchema>;

/** The SHA-256 of a token, which is what a file is found by. */
export const fileIdSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const fileTokenSchema = base64(FILE_TOKEN_BYTES);

export const sessionIdSchema = z.uuid();

export const accountDeletionSchema = z.strictObject({
  challenge: base64(CHALLENGE_BYTES),
  signature,
});

export const prekeyUploadSchema = z.strictObject({ oneTimePrekeys });

export const pushSchema = z.strictObject({
  endpoint: z.string().max(LIMITS.pushAddressBytes).refine(isPushAddress),
  kinds: z.array(z.enum(PUSH_KINDS)).max(PUSH_KINDS.length),
});

export const socketMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('send'),
    /** Chosen by the client to match the reply to this request. */
    ref: z.string().min(1).max(64),
    to: usernameSchema,
    payload: base64(1, LIMITS.payloadBytes),
    /** Which device it was encrypted for, and the number of the list that the app knows. */
    device: z.strictObject({ id: deviceId, list: listNumber }).optional(),
    /** What a push would be for. Only sent if this server has pushes, and never stored. */
    about: z.enum(LABELS).optional(),
  }),
  z.strictObject({ type: z.literal('ack'), id: z.uuid() }),
  /** Passed on at once if the other user is online, and never stored. */
  z.strictObject({ type: z.literal('typing'), to: usernameSchema }),
  /**
   * Tells a contact that we are online, and may ask for the same. Passed on like "typing", so the
   * server does not learn more than from that.
   */
  z.strictObject({ type: z.literal('online'), to: usernameSchema, isAsking: z.boolean() }),
  z.strictObject({ type: z.literal('ping') }),
]);
