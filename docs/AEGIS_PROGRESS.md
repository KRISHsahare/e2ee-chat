# AEGIS progress

The state on 25 December 2026. This file was started in phase 5, so earlier entries only repeat what the [master plan](AEGIS_MASTER_PLAN.md) and the git
history show.

| Part                                                       | State                               | Details                                                                                                   |
| ---------------------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Phase 0: foundations                                       | Done                                | [Master plan](AEGIS_MASTER_PLAN.md#10-phases)                                                             |
| Phase 1: design and interface                              | Done                                | [Report](PHASE_1_QA_REPORT.md)                                                                            |
| Messaging, contacts and groups (owner's phase 2)           | Done                                | [Protocol](PROTOCOL.md#groups)                                                                            |
| Security (owner's phase 3), with the check of our own keys | Done                                | [Plan and results](PHASE_3_SECURITY_PLAN.md)                                                              |
| Server hardening                                           | Done                                | [Settings](DEPLOYMENT.md#settings)                                                                        |
| Files, voice messages, timers, privacy (owner's phase 5)   | Done                                | [Report](PHASE_5_REPORT.md)                                                                               |
| Security center, visualizer and lab (owner's phase 6)      | Done                                | [Report](PHASE_6_REPORT.md)                                                                               |
| Production readiness (owner's phase 7)                     | Done, with parts not tried          | [Final audit](AEGIS_FINAL_AUDIT.md)                                                                       |
| Motion: press feedback, dialogs, chat, security, lab       | Done                                | [Motion system](MOTION_SYSTEM.md)                                                                         |
| Part 2A: design audit and token proposal                   | Done, approved                      | [Audit](AEGIS_DESIGN_AUDIT.md), [plan](AEGIS_DESIGN_SYSTEM_PLAN.md), [screens](AEGIS_SCREEN_INVENTORY.md) |
| Part 2B: design system, the foundation                     | Done. The screens keep their layout | [Design system](AEGIS_DESIGN_SYSTEM.md)                                                                   |
| Multi-device (phase 7 of the plan)                         | Not started                         | It needs a decision on the protocol first                                                                 |

There is no separate report on the owner's phase 4. The step at that place was server hardening.

## Status on 25 December 2026

Checked at commit `9ad7023`, before part 2B, with the code, the git history, all tests and GitHub. All tests passed: 522 unit and integration tests (17 skipped) and 80 browser tests in Chrome,
and the CI jobs with Firefox, WebKit, Docker, Prometheus and the image scan.

- **What exists:** the [feature inventory](AEGIS_COMPLETE_FEATURE_INVENTORY.md)
- **What is missing, and why:** the [gap analysis](AEGIS_GAP_ANALYSIS.md)
- **What comes next:** the [roadmap](AEGIS_IMPLEMENTATION_ROADMAP.md)
- **The master checklist:** the [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md). Every part updates it

If an older document says something else about the state, these four are right.

### Contradictions that were found

| Where                                                    | It says                                                            | True on 25 December 2026                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| This file, "Still to be tried" below                     | The new jobs on GitHub run after the next push                     | They ran on 24 December, found faults that were repaired, and pass on `main`        |
| [Final audit](AEGIS_FINAL_AUDIT.md), sections 3, 8 and 9 | Firefox, WebKit, the image scan and the GitHub jobs were not tried | All of them run in CI and pass. Safari on Apple devices was never tried             |
| Final audit, section 3                                   | 517 unit tests and 60 browser tests, one of which failed once      | 522 and 80, none failed. The counts were right on the day they were written         |
| [Master plan](AEGIS_MASTER_PLAN.md), phase 2             | The HTTPS example and the GitHub jobs have not run                 | HTTPS was tried by hand on one computer on 24 December. CI only checks its settings |
| Master plan, issue 35                                    | Priority P1, not done                                              | Done in the owner's phase 6. All three attacks are in the Lab                       |
| Master plan, section 8                                   | Pages send their version, and the server asks old ones to reload   | **Never built.** Now SAFE-02 in the roadmap                                         |
| Comment in `apps/web/src/ui/texts.ts`                    | Security warnings only appear inside the app                       | **Wrong.** They also go to the system, with the name. Now SAFE-01                   |
| [Deployment](DEPLOYMENT.md), "What was tried"            | The scan of the image was not tried                                | It was not tried by hand, but runs in CI since 24 December                          |
| Reports of the phases 1, 3, 5 and 6                      | Several things "not tried"                                         | They describe the day they were written, and were not changed                       |

The [changelog](../CHANGELOG.md) agrees with the code. Its "next release will be 2.0" is still a plan: every package says 1.0.0, and v1.0.0 is the only release.

The phases are also counted in two ways. The master plan has phases 0 to 8 of its own, and the owner's instructions have phases 1 to 7. The table above says which one is meant.

## Still to be tried (as of 24 December 2026)

- The HTTPS setup on a real domain. With Docker on one computer it works, also the backups and the monitoring.
- The new jobs on GitHub: code scanning, the scan of the image, a backup and restore in Docker, Prometheus, Firefox and WebKit. They run after the next push.
- Safari, real phones, real microphones and screen readers.
- Branch protection for `main`, which is a setting on GitHub that only the owner can change.

## Left open by the motion work (as of 24 December 2026)

- Four optional points of the [strict review](AEGIS_ANIMATION_REVIEW.md).
- In the lab: several messages in one step, so that Bob's answers in "Device compromise" can be seen, and a step for forward secrecy.
- The reading time of "Play" is a guess. Real phones and screen readers were not tried.

## Open parts of the plan (as of 24 December 2026)

- Several devices for each user (phase 7 of the plan). It needs a decision on the protocol first.
- Padding of text messages (A20).
- A key log in the Security Lab, and release 2.0 (phase 8).
- A review by someone independent.
