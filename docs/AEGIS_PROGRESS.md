# AEGIS progress

The state on 23 December 2026. This file was started in phase 5, so earlier entries only repeat what the [master plan](AEGIS_MASTER_PLAN.md) and the git
history show.

| Part                                                       | State       | Details                                                       |
| ---------------------------------------------------------- | ----------- | ------------------------------------------------------------- |
| Phase 0: foundations                                       | Done        | [Master plan](AEGIS_MASTER_PLAN.md#10-phases)                 |
| Phase 1: design and interface                              | Done        | [Report](PHASE_1_QA_REPORT.md)                                |
| Messaging, contacts and groups (owner's phase 2)           | Done        | [Protocol](PROTOCOL.md#groups)                                |
| Security (owner's phase 3), with the check of our own keys | Done        | [Plan and results](PHASE_3_SECURITY_PLAN.md)                  |
| Server hardening                                           | Done        | [Settings and load test](../README.md#settings-of-the-server) |
| Files, voice messages, timers, privacy (owner's phase 5)   | Done        | [Report](PHASE_5_REPORT.md)                                   |
| Security center, visualizer and lab (owner's phase 6)      | Done        | [Report](PHASE_6_REPORT.md)                                   |
| Phase 7                                                    | Not started |                                                               |

There is no separate report on the owner's phase 4. The step at that place was server hardening.

## Still to be tried

- The HTTPS example, on a real domain. Docker with the folder for files.
- The new jobs on GitHub: code scanning, the scan of the image, Firefox and WebKit. They run after the next push.
- Safari, real phones, real microphones and screen readers.
- Branch protection for `main`, which is a setting on GitHub that only the owner can change.

## Open parts of the plan

- Several devices for each user (phase 7). It needs a decision on the protocol first.
- Padding of text messages (A20).
- A key log in the Security Lab, and release 2.0 (phase 8).
- A review by someone independent.
