# Part 4B: devices on the server

25 December 2026. It builds the server's part of the [approved design](MULTIDEVICE_ARCHITECTURE.md) (path A), which is step 3 of the [migration plan](MULTIDEVICE_MIGRATION_PLAN.md).

> **More than one device for each account is switched off.** The owner approved the design on the condition that someone independent reviews it before linking is switched on. That has not
> happened, and this report does not replace it.

> **Later on 25 December 2026:** the app now uses all of this, and the database has version 7. See the [report on part 4D](MULTIDEVICE_SYNC_REPORT.md).

## What was built

| Asked for                        | Built                                                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Registration of devices          | A new signed list adds a device. It then logs in with its own key and uploads its prekeys. It can be offline until then             |
| Identifiers                      | Follow from the keys of the device. Nobody can choose one, and none comes back                                                      |
| Identities and prekeys           | Every device has its own identity keys, signed prekey and one-time prekeys                                                          |
| Signed list, versions and checks | Signed by the account, numbered, linked to the one before. Every device also signs that it belongs there                            |
| Listing                          | Own devices with their state. The signed lists of others, as they were signed                                                       |
| Revocation                       | A new list without the device. Logins, connections, prekeys and waiting messages end at once                                        |
| Authorization                    | Only the first device, with the account's signature **and** a login. Logins, prekeys and "received" count only for their own device |
| Notifications                    | The own devices hear about a new list. Senders hear that theirs is old                                                              |
| State                            | Added, ready, connected, removed                                                                                                    |
| Delivery                         | One queue for each device. Only that device can confirm a message                                                                   |

**Not built, on purpose:** linking in the browser, the mailbox for it, message format 4, recovery, and everything in the app. The web app works as before and uses none of this yet. Contacts are not told about new devices,
because that belongs into encrypted messages.

## Where it differs from the request or the design

| Point                                      | What was done, and why                                                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `DELETE /api/devices/:deviceId`            | **Does not exist.** Contacts only believe a signed list, so deleting without a signature would look like a removal and not be one  |
| `GET /api/devices/:deviceId/bundle`        | One request gives the keys of all devices. A group would need too many otherwise. It is a `POST`, because it uses up prekeys       |
| Keys of all devices in the existing bundle | A new address, `/bundles`. Apps of today would have used up prekeys of devices they do not know                                    |
| Numbers of lists                           | They may skip some. With "exactly one higher", an account could never change its list again after the server went back to a backup |
| `users` keeps the columns of the prekey    | They moved to `devices`. Two places for one key would drift apart                                                                  |
| The limit of 600 messages a minute         | Stays. It has to rise together with the number of devices                                                                          |

## Database

Version 6. Every account becomes an account with one device, its first. **User IDs, names, identity keys, prekeys, logins, blocks, files and waiting messages stay,** so safety numbers do too. Open login
challenges are dropped. They live for one minute, and the app tries again.

**Make a backup before the update.** An older server cannot open the database afterwards. Details and what was tried are in the [migration plan](MULTIDEVICE_MIGRATION_PLAN.md#the-database-of-the-server).

## API

New: `GET` and `PUT /api/devices`, `GET /api/users/:username/devices` with or without a number, `POST /api/users/:username/bundles`. An optional `deviceId` at the login, an optional `device` when sending, and the
WebSocket message `devices`. Answers got a `deviceId` in two places. Everything old still works. See the [API](API.md#devices).

## Tests

| Check                            | Result                                  |
| -------------------------------- | --------------------------------------- |
| Unit and integration tests       | 571 passed, 17 skipped, none failed     |
| Of these new                     | 27: 25 for devices, 2 for the migration |
| Browser tests in Chromium        | 105 passed                              |
| Types, ESLint, Prettier, secrets | No errors                               |

At first, 48 tests of the web app failed. They write to the database directly, to columns that have moved, or put messages in without a device. We changed those tests, not what they check. The Security Lab shows the new
column `device_id` too, because it promises to show exactly what the server stores.

| Asked for                 | Where in `apps/server/test`                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| Migration of accounts     | `database.test.ts`: two accounts with everything, a step that fails halfway, every older version |
| Invalid signatures        | `devices.test.ts`: wrong signer, wrong purpose, wrong proof, unsigned key                        |
| Modified lists            | 25 changed lists, each refused                                                                   |
| Stale lists               | Old number, same number with other content, wrong predecessor, going back to a removed device    |
| Unauthorized registration | No login, linked device, other user, someone else's device                                       |
| Unauthorized revocation   | The same requests with a list that removes                                                       |
| Colliding IDs             | Same device twice, another device's ID, an ID that does not fit its keys                         |
| Repeated requests         | The same list twice, and the limit                                                               |
| A device that is offline  | Added while offline, and a message that waits for it                                             |
| Restart                   | With a waiting message, and going back to a backup                                               |

**Do the tests notice?** We removed 15 protections from a copy of the code, one after the other. Each time at least one test failed.

**Speed:** the load test with 200 connections ran three times each. The server from before managed 348 to 382 messages a second, the new one 330 to 357. That is about 5 % less on average, and single runs differ by more.

**An upgrade as in real life:** the server from before made a database with two clients, and the new one opened it. The old login, the keys and the waiting message were all still there.

## Security findings

1. **Fixed before it was released:** SQLite can give the number of a deleted account to the next one. A slow request could have reached the wrong account. Device numbers are never used twice now, and a list is only saved if
   the account is still the same.
2. **Open:** after going back to a backup, a device that was removed since then can log in again until the first device sends its newer list. The app has to do that by itself, once it knows lists.
3. **Known:** a linked device can end the logins of the other devices. They log in again. It cannot change the list or delete the account.
4. **Known:** the server's checks do not protect from the server itself. The app has to make all of them again.

## Still to do

- The review by someone independent (D8). **Without it, `devicesPerUser` stays at 1.**
- SAFE-02: outdated pages have to be told to reload. It has to be in use before the app sends format 4.
- The list, format 4 and linking in `packages/crypto` and the app. The labels of the two new signatures have to be the same there.

## Not tried

- The database of a real server, and a slow disk
- Linked devices with the real app, because it does not know them
- The Docker image with this version
