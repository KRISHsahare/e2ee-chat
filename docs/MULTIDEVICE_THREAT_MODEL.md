# Several devices: threat model

- **Status: for a design that is approved, built and switched off.** Date: 25 December 2026. Nobody outside the project has reviewed it.
- It adds to the [threat model](THREAT_MODEL.md) of today's app, which stays valid. The design is in the [architecture](MULTIDEVICE_ARCHITECTURE.md).

## What gets worse, and what gets better

| Better                                               | Worse                                                                        |
| ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| Losing one browser no longer means losing everything | **Every linked device can be stolen or infected, and each has the messages** |
| A lost device can be removed, without a new account  | **A user can be tricked into linking a stranger's device**                   |
| With a recovery file, the name can be kept           | A new secret exists that gives control over the account                      |
|                                                      | The server learns how many devices someone has, and when each is used        |

## What the server does since 25 December 2026

These checks exist and have tests. **They help against mistakes and against other users. They do not help against a dishonest server, which can skip them,** so the app has to repeat them.

| Threat                                          | What the server does                                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| T1, a stolen login adds a device                | Needs the signature of the account and a login of the first device                                                  |
| T5, a stranger's device in the own list         | Checks the proof that the device signed                                                                             |
| T7, an old list                                 | Takes only higher numbers. Never takes a removed device back                                                        |
| T11, a removed device goes on                   | Ends logins and connections and deletes prekeys and waiting messages, also for requests that are running            |
| T13, a **linked** device takes the account      | It cannot change the list or delete the account. **It can end the logins of the other devices,** which log in again |
| T21, too much of everything                     | Limits for lists, devices, prekeys and waiting messages                                                             |
| Two readings of one signed text                 | Refuses lists with a field twice, unknown fields or other spacing                                                   |
| Restoring a backup brings a removed device back | **Not prevented,** only repaired when the first device sends its newer list                                         |

## What linking in the app does since 25 December 2026

Each row has tests in `apps/web/test/linking.test.ts`, with the real server.

| Attack or accident                              | Result                                                                             |
| ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| A code is used a second time                    | The mailbox takes one request. Later the ID is unknown                             |
| A code is too old, also at the last moment      | Checked again after the user has confirmed, **before** anything is signed          |
| Someone else uses the code first                | The numbers differ. Three wrong numbers end it, and it is written down             |
| The device never agreed to this account         | Its proof does not fit, and linking ends                                           |
| The answer is not signed by the account         | The new device refuses it. The same for a real list in which it is missing         |
| "Done" is false                                 | The first device does not say "linked"                                             |
| The server swaps messages in the mailbox        | They do not open, because each is bound to its place                               |
| The server shows an old, changed or forked list | Ignored, with an alert                                                             |
| The new device cannot get the answer any more   | It is taken off the list again                                                     |
| A device is removed while it is being linked    | Its login fails, and its keys are deleted                                          |
| The first device closes for good while saving   | **The device can stay on the list as "never finished".** The user has to remove it |
| The server ends or delays linking               | **Not prevented.** It costs time, nothing else                                     |

## What the messages in the app do since 25 December 2026

Tested with the real server in `apps/web/test/multidevice-*.test.ts`.

| Attack or accident                                             | Result                                                                                                                    |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| T16, a device is said to be another one                        | The message does not open. Both device IDs and all eight public keys are authenticated                                    |
| T17, a contact says "you wrote this"                           | Shown as something unknown. Only own devices may say it                                                                   |
| T8, the server holds back a newer list                         | Noticed with the next message, and written down. **Until the server gives the list out, the old one stays in use**        |
| T7, the server shows an older list, or none                    | Ignored and written down                                                                                                  |
| T10, the server says that a contact has no list                | Never back to format 3. Format 3 **from** such a contact is refused after 30 days                                         |
| T11, a removed device writes on                                | Refused by contacts who know the new list. **Others still accept it.** They learn it with the next message that they send |
| T18, a message is repeated, or the app is closed while sending | Each device shows it once                                                                                                 |
| T20, damaged history                                           | Nothing is changed, and the new device says so                                                                            |
| T14, a recovery that was not announced                         | Shown like any other change of keys, without "recovered"                                                                  |
| A wrong code, a damaged or replaced recovery file              | Nothing is changed                                                                                                        |

**Still true:** a contact hears of a removal only when it sends something, or gets a message from the user. The server tells the user's own devices about a new list, not the contacts.

## What we assume

1. The browser and its Web Crypto work correctly, and the page is genuine. **A dishonest server can still send a harmful page.** Several devices do not change that.
2. The user keeps the first device and the linking code to themselves.
3. Contacts who want protection from a dishonest server compare safety numbers.
4. P-256, SHA-256, HKDF and AES-GCM hold.
5. **Our way of combining them has no mistake.** Nobody independent has checked this.

## Attackers

| Attacker                  | Can do                                                                         |
| ------------------------- | ------------------------------------------------------------------------------ |
| Dishonest server          | Read all metadata. Hold back, repeat, reorder and invent anything it passes on |
| Trickster                 | Send messages, codes and links to the user, or call them                       |
| Thief of a linked device  | Everything that device can do                                                  |
| Thief of the first device | Also add and remove devices                                                    |
| Dishonest contact         | Send wrong lists and messages under their own name                             |
| Someone looking on        | See the linking code on a screen                                               |

## Threats

### Adding a device

| #   | Threat                                                   | Protection                                                                                                                                                 | What remains                                                                                           |
| --- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| T1  | The server adds a device of its own                      | Only lists signed with the account key count                                                                                                               | On first contact it can invent the whole account, as today. Comparing numbers finds it                 |
| T2  | **The user is tricked into linking**                     | The old device shows the code, so scanning a stranger's code does nothing. No links. Warnings on both sides, a number to type, and an alert on all devices | **Someone can still talk the user into reading out the code and typing a number**                      |
| T3  | Someone sees the code and is faster                      | It works once and for five minutes. **The user types a number from the new device's screen,** and the thief's device has another one (U3, built)           | A user who types the number that a stranger reads out. The protocol of the comparison was not reviewed |
| T4  | The server guesses the code or changes keys on the way   | 160 random bits, authenticated encryption, separate keys for both directions                                                                               | None known                                                                                             |
| T5  | Someone puts another person's device into their own list | The device itself has to sign for the account                                                                                                              | None known                                                                                             |
| T6  | An unlocked first device is used by somebody else        | The passphrase is asked for again before linking, if there is one                                                                                          | Without a passphrase, nothing stops it. All devices show the new one                                   |

### Lists and removal

| #   | Threat                                       | Protection                                                                       | What remains                                                                                      |
| --- | -------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| T7  | The server offers an old list                | Numbers never go down                                                            | A new contact cannot know that it is old. It is refused after 45 days                             |
| T8  | **The server holds back a removal**          | The number is in every encrypted message. Lists expire after 45 days             | **Until a message from the user arrives, contacts go on writing to the removed device**           |
| T9  | It shows different lists to different people | The first device signs each number once. Two versions of one number are an alarm | Only noticed if both reach the same app                                                           |
| T10 | It claims that a contact has no list         | An app that has seen one never goes back to format 3                             | On first contact, only the first device gets the messages. No secret is lost                      |
| T11 | A removed device reads on                    | It gets no copies, logins and prekeys end                                        | It keeps all it has, also tokens and keys of files, which work until the server deletes the files |

### Stolen devices and recovery

| #   | Threat                                   | Protection                                                                                         | What remains                                                                                               |
| --- | ---------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| T12 | A linked device is stolen                | Remove it. Other devices share no key with it                                                      | All history on it is readable without a passphrase. Until then it can write as the user                    |
| T13 | **The first device is stolen**           | Recovery with the file                                                                             | **Until then the thief controls the account,** and can remove the other devices                            |
| T14 | File and code of the recovery are stolen | The user is told to keep them apart. Contacts must accept the new number, and all devices are told | A thief can take the account over. Contacts who accept without comparing are deceived                      |
| T15 | A harmful script in the page             | The security policy, as today. Private keys cannot be copied                                       | It can use them: read, write, and on the first device sign a list. The passphrase question can be bypassed |

### Messages

| #   | Threat                                                   | Protection                                                                                    | What remains                                                             |
| --- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| T16 | A message is said to come from another device or account | Both device IDs and all keys are authenticated                                                | None known. Contacts can see which of a user's devices wrote             |
| T17 | A contact sends a false copy of "what I wrote"           | Accepted only from devices in the user's own list                                             | A stolen linked device can do it. The copy names the device it came from |
| T18 | Messages are repeated                                    | As today, for each device: used keys are gone, IDs are remembered                             | None known                                                               |
| T19 | Two recipients' devices get different texts              | None                                                                                          | A dishonest sender can do this, as in groups today                       |
| T20 | A new device gets a false history                        | Accepted only from the first device, through an authenticated session. All fields are checked | The first device decides what is in it. Old messages cannot be proven    |
| T21 | Someone fills queues or uses up prekeys                  | Limits for each device, and at most 10 devices in a list                                      | More devices mean more room for this                                     |

## Mistakes of others to test for

The [Matrix advisories of December 2026](MULTIDEVICE_CRYPTO_DECISION.md#what-happened-to-the-matrix-sdk-this-month) show what goes wrong in practice. Each becomes a test that has to exist **before**
linking can be switched on:

| Their mistake                                            | Our test                                                                                        |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A second account key was accepted                        | A list with two account keys, or any unknown field, is refused. **Exists**                      |
| The server's key was trusted during linking by QR code   | The new device takes the account keys only from the message encrypted with the code. **Exists** |
| A running comparison was replaced by another             | While one linking runs, a second is refused, and does not change the first. **Exists**          |
| An identity became "verified" though recovery had failed | A wrong code or damaged file changes nothing. Recovery never sets the mark. **Exists**          |
| The sender of a message to a device was not checked      | Every message is checked against the sender's list, own copies too. **Exists**                  |

More tests that the design needs: a list with a lower number, the same number twice, a missing `prev`, a wrong proof, a repeated device, a device ID that does not fit its keys, an expired list, and format 3 from
a contact with a list.

## What must never be claimed

- That AEGIS is audited, or as safe as Signal.
- That removing a device deletes something on it.
- That a linked device is "verified". The first device confirmed it, and nobody else did.
- That no other device can read along. The list shows only what the first device signed.
- "Linked" or a green tick, before the new device has answered through a real session.

## Questions for the reviewer

1. Is it sound to use the signing key of the first device as account key, device key and for logging in, with separate labels?
2. Are the four account keys, the four device keys and both IDs in the authenticated data enough to rule out mix-ups?
3. The comparison against T3 is a hash of both sides' public keys, cut to 20 digits, without a commitment. Is that enough against a device that tries keys for five minutes? Would an established protocol be better?
4. Can the identity keys serve formats 3 and 4 side by side, if all labels differ?
5. Is the time of 45 days a good balance for T7 and T8?
6. Is anything missing from the recovery statement, so that it cannot be repeated or used for another account?
7. Is the signature of the new device over the list a sound proof that it is ready?
8. A message in format 4 has the number and hash of the sender's list. Should an app refuse to **send** while the server holds back a newer list, instead of only writing it down?
9. Is it right that a contact still accepts messages from a removed device until it knows the new list?
