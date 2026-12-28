# What AEGIS does without a connection

- **Status: built on 27 December 2026,** and tried on one computer, not on a phone. "Before" is how it was without the kept page. The reasons are in the [architecture](PWA_ARCHITECTURE.md), the tests in the [report](PWA_IMPLEMENTATION_REPORT.md).

## What opens

| Situation                                                        | Before                   | Now                                                                                           |
| ---------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------- |
| The page is open, and the connection breaks                      | Works on                 | The same                                                                                      |
| **The page is opened or reloaded, with an account**              | The browser's error page | **The chats,** as they were last seen, and "Offline" beside the name                          |
| The same, with a passphrase                                      | The browser's error page | The lock screen. It opens without the server, because the passphrase is checked on the device |
| No account in this browser                                       | The browser's error page | The same. There is nothing to show, and signing up needs the server                           |
| The browser has deleted everything                               | The browser's error page | The same. **AEGIS cannot explain it then,** because its page is gone too                      |
| The server is there, but does not answer                         | A blank page that waits  | The chats after 3 seconds                                                                     |
| The account was deleted, or this device removed, in the meantime | –                        | The old chats, until there is a connection. The device cannot know it earlier                 |

**So the "offline landing screen" is the app itself.** A separate page would only be a detour for people who have an account.

## What works

| Action                                                    | Without a connection                                                                                   |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Read chats, search, open pictures that were opened before | Yes                                                                                                    |
| Write, reply, edit, react, delete for everyone            | Yes. It waits, and others see it later                                                                 |
| Send photos, files and voice messages                     | Yes. They wait encrypted                                                                               |
| Block someone                                             | Yes. The server is told later, and the chat says so                                                    |
| Compare a safety number that is known                     | Yes                                                                                                    |
| Lock and unlock, make a backup                            | Yes                                                                                                    |
| Messages that disappear                                   | Yes, by the clock of the device. While AEGIS is closed they stay stored, and are deleted when it opens |
| Files that were never opened                              | No. The app says so, and they can be tried again                                                       |
| Find someone new, sign up, link a device, call            | No. They need the server                                                                               |

## Drafts

- **Built on 27 December 2026.** Unsent text is saved every half second while someone writes, and when the page is hidden. One per chat. If the browser crashes, the last half second can be lost.
- **With a passphrase it is encrypted** like messages. Without one it is readable on the disk, also like messages.
- **In chats with disappearing messages it stays in memory only.** Otherwise text could outlive the message it was meant to be.
- It is deleted when it is sent or emptied, and together with the chat and the account.
- It does not go into backups or to other devices, and nobody else learns about it.
- Locking keeps it, because it is encrypted then. Where messages disappear, locking and reloading lose it.
- Files that are chosen but not sent, and the reply they belong to, are not kept.

## Sending later

```mermaid
stateDiagram-v2
  [*] --> Waiting: written, saved on the device
  Waiting --> Uploading: with a file, once connected
  Waiting --> Sent: once connected
  Uploading --> Waiting: interrupted, starts again from the beginning
  Uploading --> Sent
  Sent --> Delivered
  Waiting --> Failed: refused for good, for example blocked
  Failed --> Waiting: "Send again"
```

- **Order:** messages to a person arrive in the order they were written. A message with a file waits for its upload.
- **Twice:** if the answer of the server is lost, the same message is repeated with the same ID. The other side drops the copy.
- **Trying again:** 1 second at first, then doubling up to 30, at random moments so that not everyone returns at once. At once when the network returns or the page is shown again.
- **Only while AEGIS is open.** Phones stop pages in the background within moments. No browser lets us promise more: background sync exists only in Chrome and Edge. The status text says "Waiting for a connection", and never that it will be sent by itself.
- **Large files:** at most 25 MB each. They are uploaded in one piece, so an interrupted upload starts again. Continuing where it stopped would need a change of the server, and is not planned.

## How long is too long

| After   | What happens                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------- |
| 7 days  | **Safari may delete everything,** keys included, after 7 days of using Safari without opening AEGIS. Not if it is installed |
| 30 days | Messages that waited on the server for this device are deleted there                                                        |
| 45 days | Others can no longer start new chats with this device until it was online, because its prekey is too old                    |

## Storage

| Browser      | One site may use                                                    | May delete it when space runs low                      |
| ------------ | ------------------------------------------------------------------- | ------------------------------------------------------ |
| Chrome, Edge | 60% of the disk                                                     | Yes, unless it agreed to keep it. It decides by itself |
| Firefox      | The smaller of 10% of the disk and 10 GB, or 50% if the user agrees | Yes, unless the user agreed                            |
| Safari       | About 60%, installed apps the same                                  | Yes, and the 7 days above                              |

- Sources: [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [WebKit](https://webkit.org/blog/14403/updates-to-storage-policy/).
- **Browsers delete a site completely or not at all.** So keys, chats and waiting messages go together with the page. Nothing half remains.
- AEGIS asks the browser to keep its data after signing up. It asks once more in an installed app, because the answer can be better then. The settings show the answer, and how much space AEGIS uses.
- Before a file is stored, AEGIS compares its size with the free space that the browser names, and says if it does not fit. Browsers make this number inexact on purpose, so the error of the database still counts.
- A backup of the chats is the only protection against deletion. It does not bring back the account.

## What people read

| Moment                            | Text                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Message without a connection      | "Waiting for a connection"                                                                                                                        |
| Status                            | "Offline. Reconnecting soon", as today                                                                                                            |
| Finding someone, signing up       | As today: "No connection to the server" and "Check your connection and try again"                                                                 |
| Not enough space                  | "There is not enough space in this browser for this."                                                                                             |
| The server has a newer version    | "There is a new version of AEGIS. This one still works.", with "Reload" and "Later". Never during a call, and never by itself                     |
| Data of a newer version           | "Your chats were opened with a newer version of AEGIS. They are still in this browser. Connect to the internet and reload."                       |
| iPhone or iPad, before signing up | "On an iPhone or iPad, add AEGIS to the Home Screen first, and create your account there. An account made here does not come along."              |
| iPhone or iPad, with an account   | "This account lives in this browser. An app on the Home Screen would start empty. Open AEGIS at least once a week, or the browser may delete it." |

They only say what is true at that moment. No screen says "synchronised" or "secure offline".
