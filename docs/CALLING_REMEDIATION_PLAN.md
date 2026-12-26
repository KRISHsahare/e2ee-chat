# Calls: remediation plan

- **26 December 2026.** What was done about the nine findings in the [register](CALLING_FINDINGS_REGISTER.md), what is left, and who has to decide.
- **Calls stay switched off.** Nothing here replaces the review from outside (C9).

## Done

| #       | Change                                                                                                                     | Where                                                      |
| ------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| 1       | The browser gets a description without addresses. Then the app adds those that lead to a relay where it has a place itself | `sharedWays` in `call-content.ts`, `#addWays` in `link.ts` |
| 2       | Every message of a call has to be signed with the keys that the call began with                                            | `#hear` in `calls.ts`                                      |
| 4       | Offers wait for each other, and older ones are dropped (before, `9554ef3`)                                                 | `answer` in `link.ts`, `#update` in `calls.ts`             |
| 6       | The call gets a device in the same step in which it is checked that the call goes on. None is opened after the end         | `#open` in `calls.ts`                                      |
| 6       | Words on the screen while a device is on and nobody hears or sees it, and in the small bar for the camera                  | `Call.tsx`                                                 |
| 7       | The logins of an account share a number for up to 6 hours (before, `9554ef3`)                                              | `/api/calls/relay` in `http-api.ts`                        |
| 8       | No IPv6 targets, 2 Mbit/s for each place and direction, not more places than ports                                         | `compose.relay.yaml`, [DEPLOYMENT.md](DEPLOYMENT.md#calls) |
| 3, 5, 9 | No change to the code. New tests and measurements                                                                          | [Tests](CALLING_REGRESSION_TEST_PLAN.md)                   |

No message format, database, identity or cryptography was changed, and no package was added. An app without these changes can still call one that has them.

## How the address check works

1. Both people always use the same relay (decision C3). So the only right address for the other side is one of our relay.
2. The browser learns that address when the relay gives it a place. No setting is needed, and nothing new comes from the server.
3. The called side has no place yet when the invitation arrives. So the browser first gets the description without addresses, asks the relay for a place, and then the app adds the ways that fit.
4. Addresses are compared as text. One that is written in an unusual form is left out, too.
5. The port has to be from 1024 to 65535. The relay's real range is known only to its operator.

**The relay still has to refuse everything else.** A changed app can ask the relay directly, without any of this.

If there are ever several relays, the server should send their addresses with the login. That is a small change to the API, not built because nobody needs it now.

## Before a real relay is used

The operator's steps. Nothing of this was tried on a real server.

1. Use the settings in [DEPLOYMENT.md](DEPLOYMENT.md#calls), not a copy of older ones.
2. Set up the firewall and the monitoring described there.
3. Try with a second computer that the relay refuses other addresses, IPv4 and IPv6.
4. Choose the number of ports and places for the expected number of calls.

## Open: decisions of the owner

| Decision                                       | Recommended                                                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| When the microphone opens for an outgoing call | **Leave it:** after the press on "Call". See [finding 6](CALLING_FINDINGS_REGISTER.md#6-microphone-and-camera)                    |
| How long a login for the relay lasts           | **1 hour instead of 6.** Calls go on after it ends, as measured. A stolen login is worth less, and the relay can connect less     |
| Open sign-up while calls are on                | **Decide before a public server.** A few accounts can use up the relay. Calls only for accounts of a certain age would be one way |

## Open: for the reviewer from outside

1. Is the check on the data channel enough, and is it still valid after a repair? Our measurements are in [finding 3](CALLING_FINDINGS_REGISTER.md#3-certificate-and-dtls).
2. Would a version, the roles and a random number in the check close anything? Nothing is changed before that is answered.
3. Is there a way around the address check?

## Open: what needs devices we do not have

Real microphones, cameras and headsets, phones, Safari, two different networks, a public relay with a firewall, and a call of more than 6 hours.
