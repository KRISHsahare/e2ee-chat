# AEGIS progress

The state on 24 December 2026. This file was started in phase 5, so earlier entries only repeat what the [master plan](AEGIS_MASTER_PLAN.md) and the git
history show.

| Part                                                       | State                      | Details                                       |
| ---------------------------------------------------------- | -------------------------- | --------------------------------------------- |
| Phase 0: foundations                                       | Done                       | [Master plan](AEGIS_MASTER_PLAN.md#10-phases) |
| Phase 1: design and interface                              | Done                       | [Report](PHASE_1_QA_REPORT.md)                |
| Messaging, contacts and groups (owner's phase 2)           | Done                       | [Protocol](PROTOCOL.md#groups)                |
| Security (owner's phase 3), with the check of our own keys | Done                       | [Plan and results](PHASE_3_SECURITY_PLAN.md)  |
| Server hardening                                           | Done                       | [Settings](DEPLOYMENT.md#settings)            |
| Files, voice messages, timers, privacy (owner's phase 5)   | Done                       | [Report](PHASE_5_REPORT.md)                   |
| Security center, visualizer and lab (owner's phase 6)      | Done                       | [Report](PHASE_6_REPORT.md)                   |
| Production readiness (owner's phase 7)                     | Done, with parts not tried | [Final audit](AEGIS_FINAL_AUDIT.md)           |
| Motion: press feedback, dialogs, chat, security, lab       | Done                       | [Motion system](MOTION_SYSTEM.md)             |
| Multi-device (phase 7 of the plan)                         | Not started                | It needs a decision on the protocol first     |

There is no separate report on the owner's phase 4. The step at that place was server hardening.

## Still to be tried

- The HTTPS setup on a real domain. With Docker on one computer it works, also the backups and the monitoring.
- The new jobs on GitHub: code scanning, the scan of the image, a backup and restore in Docker, Prometheus, Firefox and WebKit. They run after the next push.
- Safari, real phones, real microphones and screen readers.
- Branch protection for `main`, which is a setting on GitHub that only the owner can change.

## Left open by the motion work

- A second security notice still replaces the first one (correction F in the [report](ANIMATION_AUDIT_SECURITY.md)).
- In the lab: several messages in one step, so that Bob's answers in "Device compromise" can be seen, and a step for forward secrecy.
- The reading time of "Play" is a guess. Real phones and screen readers were not tried.

## Open parts of the plan

- Several devices for each user (phase 7 of the plan). It needs a decision on the protocol first.
- Padding of text messages (A20).
- A key log in the Security Lab, and release 2.0 (phase 8).
- A review by someone independent.
