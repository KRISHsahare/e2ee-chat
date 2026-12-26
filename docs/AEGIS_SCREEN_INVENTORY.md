# AEGIS: screen inventory

The state on 25 December 2026, commit `9ad7023`. It lists every screen, dialog and state that exists. The findings are in the
[design audit](AEGIS_DESIGN_AUDIT.md). File names are below `apps/web/src`.

**How it was looked at:** _Wide_ is a picture at 1280 × 800, _Phone_ at 390 × 780, both in Chrome, in light and dark. _Code_ means that only the source
was read, because the state needs a special situation.

## Requested areas and where they are

| Requested area                | In AEGIS                                                                          |
| ----------------------------- | --------------------------------------------------------------------------------- |
| Authentication                | The lock screen. There is no login with a password, because the key signs in      |
| Registration                  | Sign-up with only a username                                                      |
| Onboarding                    | "First steps" on the empty screen, and on phones under the list of chats (part 7) |
| Main dashboard                | The frame with the list of chats, the open page and the details                   |
| Conversation list, chat       | Exist                                                                             |
| Contacts, groups, profiles    | Exist. My own profile is a part of Settings                                       |
| Settings, privacy controls    | Exist. The privacy settings are also on the security page                         |
| Local vault, backup, restore  | Cards on the security page                                                        |
| Security Center               | Three tabs: Overview, Events, Report                                              |
| Device and session management | The card "Logins". **Linking devices does not exist**, and the page says so       |
| Security Lab                  | Its own page, `/lab.html`                                                         |
| Notifications                 | Notices inside the app, and those of the system. There is no page with a history  |
| Responsive mobile views       | The same screens, one column at a time                                            |

## Whole pages

| Screen                               | Address                 | Source                                         | Looked at   |
| ------------------------------------ | ----------------------- | ---------------------------------------------- | ----------- |
| Loading                              | any                     | `App.tsx`                                      | Code        |
| Sign-up                              | `/`                     | `ui/SignUpScreen.tsx`                          | Wide, Phone |
| Sign-up with an error                | `/`                     | `ui/SignUpScreen.tsx`                          | Wide, Phone |
| Locked                               | any                     | `ui/LockScreen.tsx`                            | Wide        |
| Open in another tab                  | any                     | `App.tsx`, `ui/Notice.tsx`                     | Phone       |
| Could not start                      | any                     | `App.tsx`, `ui/Notice.tsx`                     | Code        |
| First empty screen                   | `#/`                    | `ui/ChatScreen.tsx`, `ui/Sidebar.tsx`          | Wide, Phone |
| List of chats                        | `#/`                    | `ui/Sidebar.tsx`                               | Wide, Phone |
| Chat with a person                   | `#/<username>`          | `ui/Chat.tsx`, `ui/Conversation.tsx`           | Wide, Phone |
| Chat with a group                    | `#/<group>`             | `ui/Chat.tsx`, `ui/Conversation.tsx`           | Wide, Phone |
| Details of a person                  | in a chat               | `ui/Details.tsx`                               | Wide        |
| Details of a group                   | in a chat               | `ui/GroupDetails.tsx`                          | Wide        |
| Contacts, empty and filled           | `#contacts`             | `ui/Contacts.tsx`                              | Wide        |
| New group, with and without contacts | `#new-group`            | `ui/NewGroup.tsx`                              | Wide        |
| Settings: Account                    | `#settings`             | `ui/Settings.tsx`, `ui/Preferences.tsx`        | Wide, Phone |
| Settings: Preferences                | `#settings-preferences` | `ui/Settings.tsx`, `ui/Preferences.tsx`        | Wide, Phone |
| Settings: Privacy                    | `#settings-privacy`     | `ui/Settings.tsx`, `ui/Preferences.tsx`        | Wide, Phone |
| Security: Overview                   | `#security`             | `ui/Security.tsx`                              | Wide, Phone |
| Security: Events                     | `#security-events`      | `ui/SecurityEvents.tsx`                        | Wide, Phone |
| Security: Report                     | `#security-report`      | `ui/SecurityReport.tsx`                        | Wide        |
| Lab: Experiments                     | `/lab.html`             | `lab/ServerView.tsx` and the other experiments | Wide, Phone |
| Lab: Attacks                         | `/lab.html#attacks`     | `lab/LabPages.tsx`, `lab/Player.tsx`           | Wide, Phone |
| Lab: How it works                    | `/lab.html#protocol`    | `lab/LabPages.tsx`, `lab/Player.tsx`           | Wide, Phone |

## Dialogs

| Dialog                         | Source                  | Looked at               |
| ------------------------------ | ----------------------- | ----------------------- |
| Safety number                  | `ui/SafetyNumber.tsx`   | Wide, measured on Phone |
| Command palette                | `ui/CommandPalette.tsx` | Wide, Phone             |
| Menu of a message              | `ui/MessageActions.tsx` | Wide                    |
| Send files                     | `ui/SendFiles.tsx`      | Wide                    |
| Timer                          | `ui/Timer.tsx`          | Wide                    |
| Delete the account             | `ui/DeleteAccount.tsx`  | Wide, Phone             |
| Forward                        | `ui/ForwardForm.tsx`    | Code                    |
| Member of a group, invite more | `ui/GroupDetails.tsx`   | Code                    |
| Confirm (block, delete a chat) | `ui/ConfirmDialog.tsx`  | Code                    |
| Photo in full size             | `ui/Attachment.tsx`     | Code                    |

## Parts and states

| Part                                    | Source                                                     | Looked at   |
| --------------------------------------- | ---------------------------------------------------------- | ----------- |
| Request from a person                   | `ui/ChatBar.tsx`                                           | Phone       |
| Invitation to a group                   | `ui/ChatBar.tsx`                                           | Phone       |
| Blocked person                          | `ui/ChatBar.tsx`                                           | Code        |
| Changed keys                            | `ui/KeyChangeWarning.tsx`                                  | Code        |
| Message box, empty and with text        | `ui/Composer.tsx`                                          | Wide, Phone |
| Answering, editing, voice recording     | `ui/Composer.tsx`, `ui/Recorder.tsx`                       | Code        |
| File in a chat                          | `ui/Attachment.tsx`                                        | Wide        |
| Photo, video, voice message             | `ui/Attachment.tsx`, `ui/Player.tsx`                       | Code        |
| Buttons beside a message                | `ui/Message.tsx`                                           | Wide        |
| Notice inside the app                   | `ui/Notices.tsx`                                           | Wide, Phone |
| Error that stays on top                 | `ui/ChatScreen.tsx`, `styles/layout.css` (`.failure`)      | Code        |
| Lost connection                         | `ui/ConnectionStatus.tsx`                                  | Code        |
| Passphrase, with the open form          | `ui/PassphraseSettings.tsx`                                | Wide        |
| Backup before one is made               | `ui/Backup.tsx`                                            | Wide        |
| Finished backup, recovery code, restore | `ui/Backup.tsx`                                            | Code        |
| Loading: chats, messages, security      | `ui/Sidebar.tsx`, `ui/Conversation.tsx`, `ui/Security.tsx` | Code        |

## Shared parts

| Part                                        | Where it is defined                               | Used by                                |
| ------------------------------------------- | ------------------------------------------------- | -------------------------------------- |
| Button, quiet, danger, icon and text button | `styles/controls.css`                             | Everything                             |
| Field, checkbox, hint, error, warning       | `styles/controls.css`                             | Everything                             |
| Dialog and its buttons                      | `styles/controls.css`                             | All dialogs                            |
| Tabs                                        | `styles/controls.css`                             | Security, Lab                          |
| Rows of people                              | `styles/controls.css` (`.members`, `.pick-list`)  | Contacts, groups, forwarding, security |
| Avatar, brand, icon                         | `ui/Avatar.tsx`, `ui/Brand.tsx`, `ui/Icon.tsx`    | Everything                             |
| Panel, tile, list of facts                  | `styles/security.css`, `styles/settings.css`      | Security, partly Settings              |
| Motion                                      | `ui/motion.ts`, [motion system](MOTION_SYSTEM.md) | Everything                             |
