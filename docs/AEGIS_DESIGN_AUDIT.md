# AEGIS: design audit

The state on 25 December 2026, commit `9ad7023`. No code was changed. The [screen inventory](AEGIS_SCREEN_INVENTORY.md) lists every screen and how it was
looked at. The [design system plan](AEGIS_DESIGN_SYSTEM_PLAN.md) says what to do about the findings.

> **Status after part 2B, 25 December 2026.** This page describes the state before. Fixed: `DS-01`, `DS-02`, `DS-03`, `DS-06`, `DS-08`, `DS-11`, `DS-12`, `DS-15` and `DS-16`. Partly:
> `DS-04` (sizes and weights are fixed, the order of Settings is not) and `DS-07` (a few raw sizes stay where things touch). Open: `DS-05`, `DS-09`, `DS-10`, `DS-13`, `DS-14`. The
> [design system](AEGIS_DESIGN_SYSTEM.md) describes the state now.
>
> **Status after part 2C, 25 December 2026.** Fixed too: the open part of `DS-04`, and `DS-05`, `DS-09`, `DS-10`, `DS-13` and `DS-14`. The pictures are in the
> [screenshot review](AEGIS_UI_REVIEW.md).

How a finding is known: **Measured** in the running app, **Seen** in a picture of the running app, or **Read** in the code.

## Summary

The interface is orderly, accessible to automatic checks, and honest in its words. It is not yet premium, for three reasons:

1. **Two dialogs have real layout faults.** One of them hides the button of the most important security step (`DS-01`).
2. **Everything speaks at the same volume.** Titles, headings and labels are close in size and all bold, and the loudest thing on every screen is the button
   "Find", which people rarely need.
3. **One colour has too many meanings.** Brass is the logo, my messages, buttons in dark mode, and also the background of warnings.

What should stay: green only for what the app has checked, one set of tokens for both themes, 44 px targets, visible focus, no gradients, no glow,
no glass, and the text that says what the encryption does not do.

## Findings that apply everywhere

| ID    | Weight | Known    | Finding                                                                                                                                                                                                                                                                    | Source                                                                        |
| ----- | ------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| DS-01 | High   | Measured | In the safety number dialog, "Mark as verified" is cut off. At 1280 × 800 the dialog ends at 781 px and the buttons at 788 px. At 390 × 780 the dialog ends at 761 px and the buttons at 827 px, so they are below the visible part. Nothing shows that the dialog scrolls | `ui/SafetyNumber.tsx`, `styles/controls.css` (`dialog`, `.dialog-actions`)    |
| DS-02 | High   | Measured | The dialog "Delete account" is 576 px wide instead of 448 px, and on a 390 px phone it touches both edges of the screen. The rule `.settings > *` is stronger than the width of `dialog`                                                                                   | `styles/settings.css`                                                         |
| DS-03 | High   | Read     | `--marker` colours my messages, the "new" mark, a chosen reaction and the examples. `--marker-soft` colours warnings and messages that are still being sent. A warning cannot be told apart by its colour, and there is no token for warnings                              | `styles/tokens.css`, `message.css`, `controls.css`, `settings.css`, `lab.css` |
| DS-04 | High   | Measured | Hierarchy is flat. 28, 22, 18 and 16 px titles are all weight 700, and labels are 16 px at 600. On Settings, the name of a section and the label of a field differ by 2 px                                                                                                 | `styles/base.css`, `settings.css`, `security.css`, `details.css`              |
| DS-05 | High   | Seen     | "Find" is a filled button on every wide screen, next to the real main action of that screen. The name of the app, two fields and a label use the first 225 px of the sidebar, before the first chat                                                                        | `ui/FindUser.tsx`, `ui/Sidebar.tsx`                                           |
| DS-06 | Medium | Read     | There are tokens for colour, space, size, corners and motion, but none for line height, weight, icon size, the second level of shadow or warnings                                                                                                                          | `styles/tokens.css`                                                           |
| DS-07 | Medium | Measured | Raw sizes beside the tokens: 29 lines with `gap`, `padding` or `margin` in `styles`, and 44 in the Lab. Two font sizes are outside the scale, and the two large titles use different sizes                                                                                 | `lab/lab.css`, `message.css`, `controls.css`                                  |
| DS-08 | Medium | Seen     | Dialogs disagree. The buttons are on the left in "Send file" and "Set timer" and on the right in "Delete account". The safety number is centred, all others start on the left                                                                                              | `styles/controls.css` (`.form`), `conversation.css` (`.safety-number`)        |
| DS-09 | Medium | Seen     | Pages have different columns. Settings, Contacts and New group are 576 px wide in the centre. Security uses the full width from the left. The title jumps sideways between them                                                                                            | `styles/settings.css`, `security.css`                                         |
| DS-10 | Medium | Seen     | The same icon has two meanings: the eye is "Read" and "Logins", the double tick is "Delivered" and "Encrypted sessions", the "i" is "Details", "Devices" and "advice"                                                                                                      | `ui/Icon.tsx`, `ui/Security.tsx`                                              |
| DS-11 | Medium | Read     | Fields do not react to the pointer, and an error only changes the colour of a 1 px border plus the text                                                                                                                                                                    | `styles/controls.css`                                                         |
| DS-12 | Medium | Read     | Loading looks different everywhere: grey bars for the chats, the word "Loading" for messages and for security                                                                                                                                                              | `ui/Sidebar.tsx`, `ui/Conversation.tsx`, `ui/Security.tsx`                    |
| DS-13 | Medium | Read     | Avatars collide. The names tom, lena and "Hut weekend" get the same of five colours, and maya, ana and ben another one. A group looks exactly like a person                                                                                                                | `ui/Avatar.tsx`                                                               |
| DS-14 | Low    | Seen     | Times are written "02:00 AM". The leading zero is noise, and it repeats in every row and every message                                                                                                                                                                     | `ui/format.ts`                                                                |
| DS-15 | Low    | Measured | The rule for the last section of Settings also draws a line on Contacts, directly under the title. The first experiment in the Lab has the same problem: a second line and an empty band under the tabs                                                                    | `styles/settings.css`, `lab/lab.css` (`.demo`)                                |
| DS-16 | Low    | Read     | Nothing answers to "more contrast" in the system settings. Forced colours are handled in two files only                                                                                                                                                                    | `styles/message.css`, `styles/sidebar.css`                                    |

Contrast itself is not a problem. In today's colours the weakest text has 5.84 : 1 (4.5 is needed) and the weakest control border 3.63 : 1 (3 is needed).

## Screen by screen

File names are below `apps/web/src`. "Reuse" names what already exists and stays.

### 1. Authentication: lock screen

There is no login with a password. The key in the browser signs in, and only an optional passphrase locks it.

- **Problems:** the form floats in an empty page and looks unfinished beside sign-up
- **Hierarchy:** "Locked" (28 px) is directly under the name of the app, so two titles compete
- **Spacing:** the button is almost attached to the field, but far from "I forgot the passphrase"
- **Typography:** the text and the label have the same size
- **Components:** sign-up has a card, this page has none
- **Accessibility:** the focus starts in the field, which is right. No finding
- **Phone:** the same layout. Read, not photographed
- **Redesign:** the same card as sign-up, in the centre: mark, "Locked", one line, field, full-width "Unlock"
- **Reuse:** `Brand`, `.form`, `.forgotten`, `.button`
- **Files:** `ui/LockScreen.tsx`, `styles/sign-up.css`, `styles/controls.css`

### 2. Registration

The strongest screen. The headline and the example explain the product before anything is typed.

- **Problems:** the warning "This browser holds your only copy" has no more weight than any other text
- **Hierarchy:** good. The headline leads, then the form
- **Spacing:** good. Only the encrypted text ends with a line of two characters
- **Typography:** the encrypted text is bold, although it should recede
- **Components:** the card has no border, the cards in Security have one
- **Accessibility:** the error is connected with the field. No finding
- **Phone:** the example follows after the form, so many people never see it
- **Redesign:** keep the composition. Show the data warning in the new warning style, set the encrypted text in normal weight, and make its box fit whole lines
- **Reuse:** `Brand`, `.form`, the example
- **Files:** `ui/SignUpScreen.tsx`, `styles/sign-up.css`

### 3. Onboarding

There is no tour, only the first empty screen after sign-up.

- **Problems:** it says the same twice: "Friends can find you as maya" in the sidebar, and "give them yours: maya" in the centre
- **Hierarchy:** the only button copies the name. Finding a friend, the more likely step, is in the corner
- **Spacing:** a small group of text in a very large empty area
- **Typography:** no finding
- **Components:** the empty states of Contacts and New group are plain sentences instead
- **Accessibility:** no finding
- **Phone:** the centre is hidden, so a new person sees two fields and one grey sentence. "Copy my username" is only in Settings
- **Redesign:** one empty state for the whole app: title, one sentence, one or two real actions. Here: "Find a friend" puts the cursor in the field, "Copy my username"
  stays, and phones show both. No tour and no invented steps
- **Reuse:** `.empty`, `CopyButton`, `FindUser`
- **Files:** `ui/ChatScreen.tsx`, `ui/Sidebar.tsx`, `styles/layout.css`

### 4. Main dashboard: the frame of the app

- **Problems:** `DS-05`, `DS-09`
- **Hierarchy:** Security, Contacts, New group and Settings are four icons in three different places
- **Spacing:** the two field rows have different widths, because icons stand beside the second one
- **Typography:** "Find someone by username" is as strong as a name in the list
- **Components:** the page that is open is marked with a grey square, an open chat with a white card
- **Accessibility:** all icons have names. No tooltip explains them to people who see
- **Phone:** the footer stays, so navigation is at the top and at the bottom
- **Redesign:** Security, Contacts, New group and Settings together in one row with the same look and tooltips. "Find" becomes a quiet button. The number of columns stays
- **Reuse:** `.icon-button`, `Sidebar`, `.chat`
- **Files:** `ui/Sidebar.tsx`, `ui/FindUser.tsx`, `styles/sidebar.css`, `styles/layout.css`

### 5. Conversation list

- **Problems:** on wide screens the preview shows fewer than 30 characters
- **Hierarchy:** name, preview and time are clear. An unread chat stands out by weight and number, which is good
- **Spacing:** the rows are 61 or 62 px high, depending on the unread mark
- **Typography:** `DS-14`
- **Components:** `DS-13`
- **Accessibility:** the open chat has `aria-current`. In light mode it is white on grey, only 1.21 : 1. A second sign is needed
- **Phone:** good use of the width
- **Redesign:** the open chat also gets a 3 px bar in the main colour. Groups get a rounded square instead of a circle. Times without the leading zero
- **Reuse:** `.conversation`, `Avatar`, `.unread`, `.skeleton`
- **Files:** `ui/Sidebar.tsx`, `ui/Avatar.tsx`, `ui/format.ts`, `styles/sidebar.css`

### 6. Chat conversation

- **Problems:** an outlined pill "Check safety number" is stronger than the name of the person
- **Hierarchy:** when a chat is opened, the 3 px focus ring of the message box is the brightest thing
- **Spacing:** the grey lines (date, asked, accepted) stand further apart than messages do
- **Typography:** time, eye and "Read" are at the same size as each other and close to the text
- **Components:** the pill is the only control with 16 px corners and small text
- **Accessibility:** in the menu, "Delete for everyone" looks the same as "Reply". Danger is only in the words
- **Phone:** the shield loses its text. Only the small line under the name says what it means
- **Redesign:** a quiet safety button that turns green after the check. The focus ring of the message box stays, but close to the box and 2 px. The grey lines come closer
  together. The two delete actions form their own group in the danger colour
- **Reuse:** `Message`, `MessageActions`, `Composer`, `.safety-button`, `.day`
- **Files:** `ui/Conversation.tsx`, `ui/Message.tsx`, `ui/MessageActions.tsx`, `styles/conversation.css`, `styles/message.css`

### 7. Contact management

- **Problems:** a page with two names and nothing else. The actions (message, compare, remove, block) are somewhere else
- **Hierarchy:** the title "Contacts" is followed by "Your contacts"
- **Spacing:** `DS-15`
- **Typography:** no other finding
- **Components:** a contact is a row here, a list with a menu in groups, and a link in Security
- **Accessibility:** no finding
- **Phone:** Read, not photographed. It is the same single column
- **Redesign:** one row component for people: avatar, name, the state of the keys ("Not compared yet" or a green "Compared"), and one action. A real empty state
- **Reuse:** `.members`, `Avatar`, the texts of the key states
- **Files:** `ui/Contacts.tsx`, `styles/settings.css`, `styles/controls.css`

### 8. Group management

- **Problems:** without contacts, New group still shows a filled "Create group", which can only fail
- **Hierarchy:** the note about 20 members is as strong as the question above it
- **Spacing:** the rows of members have different heights, because names of others are links with padding and my own name is plain text
- **Typography:** "Invited, Keys not compared" has a capital letter in the middle
- **Components:** the pick list has no border, the fields above it have one
- **Accessibility:** who is picked is said by a checkbox. No finding
- **Phone:** the invitation card is clear. New group was read, not photographed
- **Redesign:** without contacts, show the empty state with "Find a friend" instead of the form. All rows of people use one component
- **Reuse:** `PickList`, `.members`, `.chat-bar`
- **Files:** `ui/NewGroup.tsx`, `ui/GroupDetails.tsx`, `ui/PickList.tsx`, `styles/details.css`

### 9. Profile screens

A person's profile is the details column. My own profile is part of Settings.

- **Problems:** "Remove contact" and "Block" are the first two buttons under the name, above the keys
- **Hierarchy:** what is most useful in a privacy app, the state of the keys, comes third
- **Spacing:** the two buttons stand under each other with different widths
- **Typography:** the name (22 px) is good. All section titles are 16 px bold
- **Components:** all buttons have the same outline, whether they check or remove
- **Accessibility:** the column gets the focus when it opens. No finding
- **Phone:** it fills the screen. Read, not photographed
- **Redesign:** name, then keys, timer, chat options, and at the end "Remove contact" and "Block" as quiet danger actions
- **Reuse:** `Details`, `TimerSection`, `ChatOptions`, `.check`
- **Files:** `ui/Details.tsx`, `styles/details.css`

### 10. Settings

- **Problems:** one page of more than 2300 px with eight topics and no way to jump
- **Hierarchy:** `DS-04`. Nothing says where a topic ends, except empty space
- **Spacing:** single checkboxes are nearly as far apart as whole topics
- **Typography:** topics are 18 px bold, labels 16 px semi-bold
- **Components:** Security shows its topics in cards, Settings shows them without
- **Accessibility:** no finding. The order of the headings is right
- **Phone:** the same long page. `DS-02` when deleting the account
- **Redesign:** the same cards as Security. Three tabs like there: Profile, Privacy and notifications, App. Deleting the account stays at the end of the last one
- **Reuse:** `.panel`, `.tabs`, `Preferences`
- **Files:** `ui/Settings.tsx`, `ui/Preferences.tsx`, `ui/DeleteAccount.tsx`, `styles/settings.css`

### 11. Privacy controls

- **Problems:** the same four settings are on two pages, Settings and Security
- **Hierarchy:** "You cannot turn this off" comes last, after the settings that can be turned off
- **Spacing:** as in Settings
- **Typography:** the explanations are readable, but as long as the settings
- **Components:** checkboxes from the browser, in the main colour
- **Accessibility:** the whole text can be pressed. No finding
- **Phone:** no finding
- **Redesign:** one row per setting: the text on the left, the checkbox on the right, a thin line between rows. Both pages keep the settings, from the same component
- **Reuse:** `PrivacySettings`
- **Files:** `ui/Preferences.tsx`, `styles/settings.css`

### 12. Local vault: the passphrase

- **Problems:** the card grows a lot when the form opens, and the cards beside it move
- **Hierarchy:** "If you forget it, nobody can open your messages again" is small grey text, although it is the most important sentence
- **Spacing:** two fields, a hint, a checkbox and buttons with nearly the same distances
- **Typography:** no other finding
- **Components:** "Show what I type" is far from the fields it changes
- **Accessibility:** no finding
- **Phone:** read, not photographed
- **Redesign:** the sentence about forgetting in the warning style, directly above the button. "Show what I type" directly below the fields
- **Reuse:** `PassphraseSettings`, `.warning`
- **Files:** `ui/PassphraseSettings.tsx`, `styles/controls.css`

### 13. Backup and restoration

- **Problems:** the panel is at the bottom of the second column, although a lost browser means lost chats
- **Hierarchy:** "Make a backup" and "Set a passphrase" are both filled, together with "Find". Three main actions on one page
- **Spacing:** no finding
- **Typography:** the recovery code needs a larger mono style. Read, not photographed
- **Components:** the finished backup uses the colour of warnings (`DS-03`), although the code to keep is what matters
- **Accessibility:** no finding in the code
- **Phone:** read, not photographed
- **Redesign:** first the state ("None recorded" or the date), then one button. The recovery code in its own box with a copy button and the warning that it is shown once
- **Reuse:** `Backup`, `CopyButton`, `.recovery-code`
- **Files:** `ui/Backup.tsx`, `styles/settings.css`

### 14. Security Center

- **Problems:** seven tiles in rows of four and three, with two different widths
- **Hierarchy:** "No unresolved warnings" is the good news, but looks like any heading. A tile with "Not encrypted" looks as calm as one with "2"
- **Spacing:** inside the first card there is much more room at the bottom than at the top
- **Typography:** the values of the tiles (22 px) are louder than the title of the first card (18 px)
- **Components:** `DS-10`
- **Accessibility:** states are said in words, not only in colour. No finding
- **Phone:** the advice is clear, but the tiles come after a whole screen. The three filters of the events stand under each other and use about 220 px
- **Redesign:** the state first, with an icon and in 22 px. Then the advice, each with a quiet button. The seven facts as one list with label, value and note, so that no row is
  uneven. Values that need attention in the warning colour, checked ones in green. No score and no percentage
- **Reuse:** `Security`, `.panel`, `.finding-list`, `.facts`
- **Files:** `ui/Security.tsx`, `ui/SecurityEvents.tsx`, `ui/SecurityReport.tsx`, `styles/security.css`

### 15. Device and session management

The account works in one browser. The card "Logins" lists the sessions that the server knows, and "Devices" says that no more can be linked.

- **Problems:** a long warning comes before the list, so the list looks like a footnote
- **Hierarchy:** "This browser" is weaker than the text around it
- **Spacing:** no finding
- **Typography:** no finding
- **Components:** the only list of its kind without an icon
- **Accessibility:** no finding
- **Phone:** read, not photographed
- **Redesign:** the list first, "This browser" with a mark, then the explanation. Space for more devices only when linking them is really built (`MDEV-01` to `MDEV-04`)
- **Reuse:** `.logins`, the row for people
- **Files:** `ui/Security.tsx`, `styles/settings.css`

### 16. Security Lab

- **Problems:** the large title is repeated above all three tabs, so an attack starts at half the height of the screen
- **Hierarchy:** in "Attacks", the title of the attack is good, but the actual picture is below the fold
- **Spacing:** `DS-07`, `DS-15`
- **Typography:** a third display size, slightly different from sign-up
- **Components:** it shares the tabs, buttons and fields, but has its own lists and bubbles that are close to those of the app, but not the same
- **Accessibility:** every step is also written as text, and nothing plays by itself. No finding
- **Phone:** the list of attacks breaks into rows of different lengths, like loose words
- **Redesign:** the large title only on the first tab, a small one on the others. On phones, the list becomes one select field or a single column. The words "These are simulations"
  stay visible on all three tabs
- **Reuse:** `Player`, `Outcome`, `.tabs`
- **Files:** `lab/LabPages.tsx`, `lab/main.tsx`, `lab/lab.css`

### 17. Notifications

- **Problems:** on phones, two notices cover the title and the first topic of a page
- **Hierarchy:** a message and an invitation look the same. A security notice differs only by longer text
- **Spacing:** 8 px between notices is right
- **Typography:** no finding
- **Components:** the same shadow as a dialog, although they lie much lower
- **Accessibility:** `UX-03`: if a notice disappears while the keyboard is on it, the focus is lost
- **Phone:** 320 px wide on a 390 px screen, neither full width nor small
- **Redesign:** the smaller shadow. An icon for security. On phones the full width below the header, and only the newest one, with the number of others
- **Reuse:** `Notices`, `Notice`
- **Files:** `ui/Notices.tsx`, `styles/layout.css`

### 18. Phones in general

- **Problems:** `DS-01`, `DS-02`, and the notices above
- **Hierarchy:** the same as on large screens. "Find" is even stronger
- **Spacing:** the message box and the buttons are easy to reach
- **Typography:** fields have 16 px, so an iPhone does not zoom
- **Components:** six different widths at which the layout changes (30, 36, 44, 48, 56 and 76 rem)
- **Accessibility:** all measured buttons are at least 44 px high, except the two beside a message with 37 px, which appear only for a mouse. Links inside a text are lower
- **Phone:** nothing scrolls sideways at 390 px
- **Redesign:** no second navigation and no new bar. Dialogs keep 16 px distance and their buttons always stay visible
- **Reuse:** all of `styles/layout.css`
- **Files:** `styles/layout.css`, `styles/controls.css`

## What this audit did not check

- Real phones and tablets, screen readers, Firefox and Safari
- Very long names, very long chats and right-to-left writing
- The views marked "read, not photographed", and those in the [inventory](AEGIS_SCREEN_INVENTORY.md) with "Code"
- What other people think of it. Hierarchy and beauty are one reviewer's judgement
