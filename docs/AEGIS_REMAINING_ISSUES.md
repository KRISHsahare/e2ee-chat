# AEGIS: remaining issues

The state on 28 December 2026, after part 13. IDs are from the [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md) and the [security findings](OPEN_SECURITY_FINDINGS.md).

**P0** means lost data, a security hole in use, or something important that fails. **P1** is needed for 2.0. **P2** is quality. **P3** is optional.

## P0

None is known.

## P1: needed for 2.0

| ID      | Issue                                                                                                              | Next step                                                                                                | Who               |
| ------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ----------------- |
| SAFE-05 | Anybody with write access can change `main` without a test. The tags `v*` are not protected either                 | Settings on GitHub                                                                                       | **Owner**         |
| SUP-01  | Three requests of Dependabot wait since 23 December: Prometheus 3.17, types for Node 26, and Node 26 for the image | Take the first. Refuse the other two until the project moves from Node 24, which is supported for longer | **Owner** decides |
| SUP-02  | Nobody has built the page on a second computer                                                                     | [Instructions](REPRODUCIBLE_BUILDS.md)                                                                   | Anybody else      |
| REL-02  | The candidate is not signed, not published, and nobody has used it for some days                                   | [Checklist](V2_RELEASE_CHECKLIST.md)                                                                     | **Owner**         |

## Waiting for a review from outside

These parts are built, tested by us, and off. They stay off until somebody independent has looked. The [package](EXTERNAL_SECURITY_REVIEW_PACKAGE.md) is ready, and nobody has been asked yet.

| ID                          | Part                         | Also missing                        |
| --------------------------- | ---------------------------- | ----------------------------------- |
| REV-01                      | The protocol and its code    |                                     |
| AUTH-06, MDEV-01 to MDEV-04 | Several devices and recovery |                                     |
| CALL-01                     | Calls                        | Real phones, Safari, a public relay |
| GRP-03                      | Groups of up to 50           | 50 people on real phones            |
| PUSH-01                     | Pushes                       | A real push on a real phone         |

## Waiting for people, devices or a server

| ID                             | What                                                                                        | Needs                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------ |
| REV-02                         | Tests by people on real devices                                                             | Somebody with the devices                  |
| RCT-02, PWA-01                 | Swipe to reply, and installing                                                              | An iPhone and an Android phone             |
| VOI-01                         | Voice messages                                                                              | Safari, and Firefox with a real microphone |
| A11Y-02                        | Screen readers                                                                              | A person who uses NVDA or VoiceOver        |
| DEP-02, REL-01, BAK-02, PER-01 | HTTPS with a real certificate, a public demonstration, a restore and the measurements there | A rented server and a domain               |
| OPS-05                         | Limits for visitors with IPv6                                                               | A Linux server with IPv6                   |

## P2 and P3: known, and not done

| ID             | Issue                                                                                                                                                                                                                                                                                                                                                                                                                                           | Why not now                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| OPS-02         | **Failed:** during a backup of 1 GB, the server stores no message for about 5 seconds. Nothing is lost                                                                                                                                                                                                                                                                                                                                          | It needs another journal mode of the database, or another way to copy. The first would keep copies of deleted messages, so the owner has to decide. Small databases do not notice it |
| OPS-04         | Alerts reach nobody                                                                                                                                                                                                                                                                                                                                                                                                                             | It needs an address of the operator, and the public server                                                                                                                           |
| None yet       | Once on GitHub, WebKit lost a text that a test had typed, and nobody knows why ([test report](AEGIS_FINAL_TEST_REPORT.md#on-github-for-commit-f200d82))                                                                                                                                                                                                                                                                                         | It could not be repeated. If it is the app, the tests now fail and say so                                                                                                            |
| None yet       | Twice on GitHub, on 29 and 30 December 2026, a page of the Lab did not finish loading in WebKit ([first](https://github.com/KRISHsahare/e2ee-chat/actions/runs/52581929208), [second](https://github.com/KRISHsahare/e2ee-chat/actions/runs/52678747915)). The recording of the second shows that the test browser never sent the request again after dropping it, which it does after an empty page. The server answered other tests meanwhile | The test no longer opens an empty page first. Whether that is enough, only more runs on GitHub can show                                                                              |
| KEY-01, VER-01 | Unlocking with a passkey, scanning a safety number                                                                                                                                                                                                                                                                                                                                                                                              | Optional, and nobody has decided on them                                                                                                                                             |
| AI-01          | A model on the device                                                                                                                                                                                                                                                                                                                                                                                                                           | The measured one was too weak. The search with rules stays                                                                                                                           |
| UX-02          | Typing gets slower with more than 2,000 messages on the page, and no automatic test would notice if it got worse                                                                                                                                                                                                                                                                                                                                | The page asks for more in steps of 100, so few people get there                                                                                                                      |

## Known vulnerabilities

- **In packages:** none. `npm audit` knows of none in 307 packages, and the scan of the image on GitHub passed for `f200d82`.
- **In our code:** two alerts of CodeQL are open for `main`. **We read both and think that they are wrong:**
  - No. 14 says that deleting an account has no limit. It has one, `limitByIp('login')`, which CodeQL does not recognise.
  - No. 15 says that a test uses the weak SHA-1. The relay server coturn asks for HMAC-SHA1 in its logins, and HMAC is not affected by the known attacks on SHA-1. Only the owner may close alerts.
- **By design:** 16 [weaknesses](OPEN_SECURITY_FINDINGS.md#weaknesses-of-the-design), two of them high: a server can deliver a changed page, and can be in the middle if nobody compares safety numbers.
- **Faults that are open:** F-06 (SAFE-05), F-07 (OPS-05), and F-08, the npm name `@e2ee-chat`, which only the owner can register.
