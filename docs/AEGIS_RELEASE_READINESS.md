# AEGIS: release readiness

28 December 2026, for `2.0.0-rc.1`.

**Decision: not ready.** The code is in good shape for a release candidate. The conditions around it are not met.

| Question                                         | Answer                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Can 2.0 be published?                            | **No.** Five mandatory points are open                                                                                       |
| Can the candidate be published as a pre-release? | **Not yet.** First everything has to be committed, merged, and green on GitHub, and `main` and the tags have to be protected |
| Can it be used for real secrets?                 | **No.** Nobody outside has reviewed it. The warnings stay                                                                    |
| Can it be shown as a project?                    | Yes, as what it is: educational and not reviewed                                                                             |

## What is met

- All 1,249 unit and integration tests, and the browser tests in Chrome and Firefox, pass on this computer
- Types, ESLint, formatting, the search for secrets, and 0 known vulnerabilities in packages
- A clean install and build, and the Docker image
- Accounts and chats of 1.0.0 open in 2.0, and the client of 1.0.0 still works with the new server
- A backup can be restored, and a changed one is refused
- Nothing that waits for a review is switched on

## What is not met

| Condition                                        | State                                                                                                                                                                                               |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The work is committed and merged                 | [Pull request 13](https://github.com/KRISHsahare/e2ee-chat/pull/13) and [pull request 14](https://github.com/KRISHsahare/e2ee-chat/pull/14) are open. The work of parts 12D and 13 is not committed |
| Every check passes on GitHub for the same commit | Passed for `f200d82`. The later changes have not run there                                                                                                                                          |
| SAFE-04                                          | Needs that run                                                                                                                                                                                      |
| SAFE-05                                          | **Owner:** `main` was not protected on 28 December 2026                                                                                                                                             |
| SUP-01                                           | **Owner:** decide on three update requests                                                                                                                                                          |
| SUP-02                                           | Needs a second computer                                                                                                                                                                             |
| Signatures                                       | Nothing is signed. The key does not exist before the job on GitHub runs, and no secret is stored                                                                                                    |
| Some days of use                                 | Not begun                                                                                                                                                                                           |

## Reviews from outside that are missing

1. The protocol and its code (REV-01), with the questions about several devices, calls and groups of 50
2. Tests by people on real phones and in Safari (REV-02)
3. A person who uses a screen reader (A11Y-02)
4. A second computer that repeats the build (SUP-02)

Only the first and the fourth can be done by one person each. **None has begun.**

## Deployment

| Where                       | State                                                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| This computer, with Docker  | Tried: start, health, a restore with accounts, a damaged backup, and a full disk (28 December). HTTPS, monitoring, a crash and the update from 1.0.0 (27 December) |
| Staging, or a public server | **Never.** There is no server and no domain                                                                                                                        |

## The order from here

1. Commit and push. Watch GitHub, above all "Docker setup" and WebKit.
2. **Owner:** protect `main` and `v*`, and give the environment `release` a reviewer.
3. Merge pull request 13, then 14.
4. Make the candidate with the workflow "Release", and check its signatures on another computer. That closes SUP-02 too, if the hashes are the same.
5. Use it for some days. Then decide on 2.0.

Going back is described in [DEPLOYMENT.md](DEPLOYMENT.md#going-back-to-a-backup). A browser that has opened 2.0 shows an empty page with 1.0.0.
