# Checklist for the cryptographic review

For the person who does the [review from outside](EXTERNAL_SECURITY_REVIEW_PACKAGE.md). Sixteen parts, each with what we claim, where it is, how we tested it, and what we would like you to check.

**All boxes are empty on purpose. Only the reviewer may tick them,** in a copy of this page, for one commit. A passed test of ours is no tick. The questions, such as Q4, are [in the package](EXTERNAL_SECURITY_REVIEW_PACKAGE.md#questions-for-a-cryptographer).

`crypto/` means `packages/crypto/src/`, `client/` means `apps/web/src/client/`, and `server/` means `apps/server/src/`. Tests lie beside the code in `crypto/`, and otherwise in `apps/web/test/` and `apps/server/test/`.

## 1. First agreement on a key

- **Claim:** only the two people whose identity keys are used can work out the secret. A changed or old prekey is refused.
- **Code:** `crypto/handshake.ts`. **Text:** [starting a conversation](PROTOCOL.md#starting-a-conversation), [differences from X3DH](PROTOCOL.md#differences-from-signals-x3dh)
- **Tests:** `handshake.test.ts` ("combines exactly the documented ECDH results, in order", "does not let Mallory pose as Alice"), `server/interoperability`, `server/vectors`
- [ ] The three or four results, their order, and what is left out without a one-time prekey (Q1)
- [ ] No prefix of `0xFF`, and an empty salt
- [ ] The separate ECDH and ECDSA identity keys, and the signature that links them (Q2)
- [ ] Both users start at the same moment
- [ ] What a sender does with a bundle that a server put together from several people

## 2. Double Ratchet

- **Claim:** each message has its own key. Stolen keys do not open earlier messages, and later ones are safe again after both have sent.
- **Code:** `crypto/ratchet.ts`, `crypto/key-derivation.ts`. **It is our own code,** after Signal's text. No library is used
- **Text:** [a key for every message](PROTOCOL.md#a-key-for-every-message), [differences](PROTOCOL.md#differences-from-signals-double-ratchet)
- **Tests:** `ratchet.test.ts` ("survive random reordering and dropped messages", "a stolen state cannot decrypt earlier messages", "a stolen state stops working once the owner has used a new key pair")
- [ ] Two HKDF outputs with different labels, where Signal splits one (Q3)
- [ ] The output of HMAC is used directly as the AES key
- [ ] Skipped keys: the limits, also when many small gaps come together
- [ ] A forged header costs up to 1,000 steps of HMAC before it is refused
- [ ] The state is only replaced after the message was opened

## 3. Authentication of messages

- **Claim:** nobody can change, move, repeat or invent a message without it being refused.
- **Code:** `crypto/message.ts` (`associatedData`, `openMessage`), `crypto/aes-gcm.ts`, `client/incoming.ts`. **Text:** [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md#encryption)
- **Tests:** `message.test.ts` and `message-v4.test.ts` ("any single changed bit", "Alice's own message reflected back"), `chat-client.test.ts`, `security.test.ts`
- [ ] The additional data can only be read in one way (Q4)
- [ ] Repeated first messages, also after the session has ended
- [ ] Which statements inside messages depend on the order of arrival ([F-01 to F-03](OPEN_SECURITY_FINDINGS.md#closed) were three, fixed on 28 December 2026. Are there more?)

## 4. Nonces

- **Claim:** no pair of key and IV is used twice.
- **Code:** `crypto/aes-gcm.ts` is the only place that makes one for messages, files, backups and links. `crypto/vault.ts` makes its own to wrap the data key, and `client/sealed.ts` uses the first
- **Tests:** "gives different output when encrypting the same text twice", "never have the same key, IV or result twice"
- [ ] Random IVs for the vault, whose key lives for years (Q5)
- [ ] A crash between encrypting and sending. The state is saved first, and the same bytes go out again
- [ ] A storage that was set back ([W-08](OPEN_SECURITY_FINDINGS.md#weaknesses-of-the-design), Q6)

## 5. Life of prekeys

- **Claim:** a one-time prekey is used once. A signed one is replaced after 7 days, deleted after 30 more, and refused after 45.
- **Code:** `client/chat-client.ts`, `client/lifecycle.ts`, `client/key-store.ts`, `server/store.ts`. **Text:** [signed](PROTOCOL.md#the-signed-prekey) and [one-time](PROTOCOL.md#one-time-prekeys) prekeys
- **Tests:** `security.test.ts` ("are replaced every week", "that are old or older than before are refused"), `chat-client.test.ts`, `server.test.ts` ("issues each one-time prekey once")
- [ ] One-time prekeys are not signed. What can the server gain by giving out its own?
- [ ] The times 7, 30 and 45 days
- [ ] Prekeys in the old form, without a date
- [ ] One user can empty the supply of another only slowly

## 6. Replacing keys

- **Claim:** everything is replaced except the identity and signing key. The app says what happens after a theft.
- **Text:** [every key and secret](PROTOCOL.md#every-key-and-secret), [stolen keys](THREAT_MODEL.md#stolen-keys)
- [ ] The table of all keys is complete, and right about when each one ends
- [ ] It is acceptable that the identity key is never replaced (Q7)

## 7. Comparing contacts

- **Claim:** two people with the same number have the right keys of each other.
- **Code:** `crypto/safety-number.ts`, `client/key-store.ts` (`blockChangedIdentity`, `acceptNewIdentity`). **Text:** [safety numbers](PROTOCOL.md#safety-numbers)
- **Tests:** `safety-number.test.ts` ("differs between two victims of a man in the middle"), `chat-client.test.ts` ("a changed key blocks sending until the user accepts it")
- [ ] 30 digits for each person, from one round of SHA-512 (Q8)
- [ ] A changed key stops sending everywhere, also in groups, files and calls
- [ ] The words on the screen fit what a comparison proves

## 8. Linking a device

- **Off.** **Claim:** only a device that has the code, and whose number the user has typed, joins the account.
- **Code:** `crypto/linking.ts`, `client/linking.ts`, `server/link-mailbox.ts`. **Text:** [linking](MULTIDEVICE_ARCHITECTURE.md#linking), [exact bytes](PROTOCOL.md#exact-bytes)
- **Tests:** `linking.test.ts` in both places, `links.test.ts`
- [ ] The comparison without a commitment, 20 digits, five minutes (Q9)
- [ ] The order of the four messages, and what each side has checked when it acts
- [ ] What is left behind after giving up in the middle

## 9. Removing a device

- **Off.** **Claim:** a contact that knows of the removal writes nothing more to the device, and accepts nothing from it.
- **Code:** `crypto/device-list.ts`, `client/devices.ts`, `server/device-list.ts`. **Text:** [removing](MULTIDEVICE_ARCHITECTURE.md#removing-a-device), [threats T7 to T11](MULTIDEVICE_THREAT_MODEL.md#lists-and-removal)
- **Tests:** `devices.test.ts`, `multidevice-messaging.test.ts` ("gets nothing that is sent afterwards"), `multidevice-versions.test.ts` ("a server that keeps a newer list back is noticed")
- [ ] The rules for old, equal and missing list numbers
- [ ] The nine [questions about devices](MULTIDEVICE_THREAT_MODEL.md#questions-for-the-reviewer)

## 10. Groups

- **Groups of 20 are on, those of 50 are off.** **Claim:** all members come to the same list, and nobody gets in without an invitation and their own signature.
- **Code:** `crypto/group-change.ts`, `client/groups.ts` (`viewGroup`, `mergeChanges`, `apply`). **Text:** [groups](PROTOCOL.md#groups)
- **Tests:** `groups.test.ts` ("come to the same result in any order", "do not let a removed administrator back in through an old branch"), `large-groups.test.ts`
- [ ] The rule for two changes at the same moment (Q10)
- [ ] A removal that the server holds back
- [ ] The five [questions about large groups](GROUP_PROTOCOL_REPORT.md#questions-for-a-reviewer)

## 11. Padding

- **Claim:** the server sees one of seven sizes. **Nothing more is claimed.**
- **Code:** `client/content.ts`. **Text:** [content](MESSAGE_FORMAT.md#content), [design](MESSAGE_PADDING_DESIGN.md)
- **Tests:** `padding.test.ts`, `padding-damaged.test.ts`
- [ ] Padding is checked only after the message was authenticated, and errors tell nothing to the sender
- [ ] The sizes, and what times and files still show

## 12. Vault

- **Claim:** whoever copies the browser's files cannot read texts and names without the passphrase. **Private keys are not covered.**
- **Code:** `crypto/vault.ts`, `client/vault.ts`, `client/sealed.ts`. **Text:** [the passphrase](PROTOCOL.md#the-passphrase)
- **Tests:** `vault.test.ts`, `security.test.ts` ("leaves nothing readable", "refuses records that were swapped, changed or slipped in", "continues after a crash")
- [ ] PBKDF2 with 600,000 rounds (Q11)
- [ ] Records are bound to their place. An older version of one can be put back
- [ ] Which fields stay readable

## 13. Backup and recovery

- **Claim:** a backup file is useless without its code, and brings back no keys and no sessions.
- **Code:** `crypto/backup.ts`, `crypto/recovery.ts`, `client/backup.ts`. **Text:** [backup](PROTOCOL.md#backup), [losing the first device](MULTIDEVICE_ARCHITECTURE.md#losing-the-first-device)
- **Tests:** `backup.test.ts`, `recovery.test.ts`, `security.test.ts` ("has no private key", "with harmful content is refused as a whole"), `multidevice-recovery.test.ts`
- [ ] A code of 160 random bits with HKDF, and no slow function
- [ ] The statement with which new keys take over an account (off, with devices)
- [ ] What a harmful file could do before it is refused

## 14. Calls

- **Off.** **Claim:** sound and picture go only to the person of the chat, and the relay cannot open them.
- **Code:** `apps/web/src/calls/link.ts`, `client/call-content.ts`. **Everything for this part is in [a package of its own](CALLING_REVIEW_PACKAGE.md)**
- [ ] The five [questions about calls](CALLING_REVIEW_PACKAGE.md#the-five-questions)

## 15. What the server allows

- **Claim:** nobody acts for somebody else, reads their queue, or uses up their keys without limit. Even a mistake here reveals no text.
- **Code:** `server/http-api.ts`, `server/relay.ts`, `server/store.ts`, `server/public-keys.ts`. **Text:** [API.md](API.md)
- **Tests:** `server.test.ts`, `account.test.ts`, `blocks.test.ts`, `devices.test.ts`, `files.test.ts`, `hardening.test.ts`
- [ ] The login by signature over 32 random bytes. It names neither the server nor the user (Q12)
- [ ] Cookie, origin and WebSocket
- [ ] Files: whoever knows the token may fetch them
- [ ] Races between two requests

## 16. The browser

- **Claim:** scripts from outside do not run. **A server that delivers a harmful page is not stopped.**
- **Code:** `server/security-headers.ts`, `apps/web/src/offline.ts`, the program that keeps the page. **Text:** [threat model](THREAT_MODEL.md#injected-javascript), [kept page](PWA_THREAT_MODEL.md)
- **Tests:** `server.test.ts` ("is served with a strict security policy"), and the browser tests in `apps/web/e2e`
- [ ] The policy, and its one exception for the kept page
- [ ] Names, texts and files from others never become part of the page's code
- [ ] How long a bad page can stay after the server was repaired

## Attacks that must fail

The tests do each of these. Please try them in another way.

| Attack                                                  | Test                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Change each bit of a message                            | `message.test.ts`, `message-v4.test.ts`                                        |
| Change a field and keep the form right                  | `vectors.test.ts`                                                              |
| Send a message again, back to its author, or as another | `ratchet.test.ts`, `message.test.ts`, `chat-client.test.ts`                    |
| Keys that are not on the curve, also when signed        | `keys.test.ts`, `handshake.test.ts`                                            |
| Skip 1,001 messages                                     | `ratchet.test.ts`                                                              |
| Swap keys on the server, before and after first contact | `chat-client.test.ts`, `security.test.ts`. **Before it, only comparing helps** |
| Offer an old prekey                                     | `security.test.ts`                                                             |
| Use a signature for another purpose                     | `signatures.test.ts`, `account.test.ts`, `devices.test.ts`                     |
| Swap or change encrypted records on the disk            | `security.test.ts`                                                             |
| Bring a removed administrator back                      | `groups.test.ts`, `large-groups.test.ts`                                       |
| Two devices race for one linking code                   | `linking.test.ts`                                                              |
| Login with a used, old, invented or foreign challenge   | `server.test.ts`                                                               |
| Swap a file, shorten it, or send without end            | `files.test.ts`, `attachment.test.ts`                                          |

**Attacks that succeed, and are known,** are in the [open findings](OPEN_SECURITY_FINDINGS.md).
