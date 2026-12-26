# AEGIS: design system plan and token proposal

The state on 25 December 2026. **Nothing here is built. It waits for approval.** The reasons are in the [design audit](AEGIS_DESIGN_AUDIT.md).

![Today on the left, the proposed colours on the right](images/design-proposal.png)

The right side is the real app with only the proposed colours, in a separate test copy. The sizes, the type and the redesigned screens below have not been tried yet.

> **Status, 25 December 2026.** The owner approved this plan with its four recommendations. Steps A, B and C are done, with two differences: tokens for weights, lines and the focus
> ring were added because the owner asked for them, and the quiet button without a line waits for step D, the first place that needs it. The steps D to G were
> done in part 2C, see the [screenshot review](AEGIS_UI_REVIEW.md). The quiet button without a line was not needed. The [design system](AEGIS_DESIGN_SYSTEM.md) describes the result.

## 1. The idea

**Calm by default, clear when it counts.** AEGIS should feel like a precise instrument: quiet surfaces, one accent, and colour that always means something.

| What makes it AEGIS       | How                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| Colour is a statement     | Green appears only after the app has checked something. Amber warns. Red is danger. Indigo is mine |
| One warm point            | The brass shield stays, and brass appears nowhere else. It is a seal on a cool page                |
| It shows the truth        | The real encrypted text beside the readable one, exact limits in plain words, no scores            |
| Quiet frame, loud content | One filled button per page. Titles are smaller, and the space around them does the work            |

What the five examples stand for here, without copying a screen: Linear for order, Raycast for speed and the keyboard, Arc for calm surfaces, Signal for
simple words, and good business apps for forms and empty states. They were used as a direction and were not measured for this plan.

**Not used:** gradients, glow, glass, neon, shadows on cards, decorative animation.

## 2. Colours

Only values change in the first group. The names and the way both themes work stay.

| Token            | Meaning                             | Light today → proposed | Dark today → proposed |
| ---------------- | ----------------------------------- | ---------------------- | --------------------- |
| `--page`         | Behind everything, sidebar          | `#e6ebe8` → `#eaecf2`  | `#0d1110` → `#0c0f16` |
| `--surface`      | Chat and pages                      | `#f8faf9` → `#f7f8fb`  | `#141918` → `#121620` |
| `--raised`       | Cards, dialogs, notices             | `#ffffff`              | `#1c2321` → `#1a1f2b` |
| `--field`        | Fields                              | `#ffffff`              | `#0d1110` → `#0c0f16` |
| `--bubble`       | Messages of others                  | `#e6ebe8` → `#e5e8f0`  | `#212a27` → `#212736` |
| `--ink`          | Text                                | `#14201b` → `#141926`  | `#e6ece9` → `#e6e9f1` |
| `--ink-soft`     | Second text                         | `#4d5c56` → `#4c566a`  | `#a0aea8` → `#a1a9bb` |
| `--line`         | Lines between things                | `#cdd6d1` → `#d2d7e2`  | `#2b3532` → `#2a3140` |
| `--control-line` | Borders of fields and buttons       | `#6d7c76` → `#6b7589`  | `#74837d` → `#727d94` |
| `--marker`       | My messages, "new", chosen reaction | `#ffe08a` → `#cdd4fb`  | `#54430d` → `#2f3670` |
| `--marker-ink`   | Text on it                          | `#231c00` → `#1a2050`  | `#fff1c2` → `#e8eaff` |
| `--action`       | Main button, open tab, checkbox     | `#14201b` → `#4149b0`  | `#f5cf5b` → `#5f69d6` |
| `--action-ink`   | Text on it                          | `#ffffff`              | `#1b1600` → `#ffffff` |
| `--good`         | Checked by the app                  | `#17633e` → `#0d6659`  | `#7ccba0` → `#72cfba` |
| `--focus`        | Focus ring                          | `#0b57d0`, unchanged   | `#8ab8ff`, unchanged  |
| `--danger`       | Danger, failure                     | `#a3231a`, unchanged   | `#ff9c8f`, unchanged  |

New, or with a new meaning:

| Token            | Meaning                                                                   | Light     | Dark      |
| ---------------- | ------------------------------------------------------------------------- | --------- | --------- |
| `--warning`      | Icon and title of a warning                                               | `#7a4a00` | `#efbf6a` |
| `--warning-soft` | Behind a warning. Takes over the warnings from `--marker-soft`            | `#fcefd3` | `#2c2415` |
| `--marker-soft`  | Only a message that is still being sent, and a chosen thing that is quiet | `#e4e8fd` | `#232949` |

### Contrast, calculated

| Pair, in both themes                                             | Lowest value | Needed |
| ---------------------------------------------------------------- | ------------ | ------ |
| `--ink` on all four surfaces                                     | 12.28        | 4.5    |
| `--ink-soft` on all four surfaces                                | 6.02         | 4.5    |
| `--marker-ink` on `--marker`                                     | 9.37         | 4.5    |
| `--action-ink` on `--action`                                     | 4.69         | 4.5    |
| `--good`, `--danger`, `--warning` as text on page, surface, card | 5.81         | 4.5    |
| `--warning` on `--warning-soft`                                  | 6.56         | 4.5    |
| `--ink` on `--marker-soft`                                       | 11.6         | 4.5    |
| `--action` against page, surface, card                           | 3.51         | 3      |
| `--focus` against page, surface, card                            | 5.41         | 3      |
| `--control-line` against page, surface, card                     | 3.92         | 3      |

`--action` in dark is meant for areas and lines, **not for text**. As text it would be too weak (3.51).

**Tried in the running app:** with these colours, nine views passed the automatic accessibility check (axe) in light and dark: sign-up, chat, safety number,
Settings, Security, two pages of the Lab, and the list and a chat at 390 px. `--warning`, `--warning-soft` and the new `--marker-soft` were only calculated.
The chart colours stay, except the neutral grey, and need a new check for colour blindness.

## 3. Type

System fonts stay. The security policy allows no fonts from other servers, and own font files would be one more thing to load.

| Role           | Size                                   | Weight | Line | Letter spacing | Used for                        |
| -------------- | -------------------------------------- | ------ | ---- | -------------- | ------------------------------- |
| Display        | `clamp(2.25rem, 1.4rem + 3.5vw, 4rem)` | 700    | 1.05 | −0.02em        | Sign-up and the Lab, one size   |
| Page title     | 1.5rem (today 1.75)                    | 600    | 1.2  | −0.01em        | Settings, Security, Contacts    |
| Dialog title   | 1.25rem (today 1.375)                  | 600    | 1.2  | −0.01em        | Every dialog                    |
| Section title  | 1.125rem                               | 600    | 1.2  | 0              | Cards                           |
| Label          | 0.875rem (today 1)                     | 600    | 1.5  | 0              | Fields                          |
| Body           | 1rem                                   | 400    | 1.5  | 0              | Text, messages, fields          |
| Second text    | 0.875rem                               | 400    | 1.5  | 0              | Explanations                    |
| Time and marks | 0.8125rem                              | 400    | 1.2  | 0              | Times, with digits of one width |

Steps come from size **or** weight, not both. Fields keep 16 px, or an iPhone zooms in. Nothing is smaller than 13 px.

## 4. Space, corners, lines, shadows, icons

| Topic    | Proposal                                                                                                                                  |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Space    | The seven steps stay. Every raw value goes to the nearest one. Inside a group 8 px, between groups 16 px, between topics 32 px            |
| Corners  | Fields and buttons 8 px (today 6), cards 12 px (today 10), dialogs and bubbles 16 px. Something inside a card is less round than the card |
| Lines    | 1 px. `--line` between things, `--control-line` around what can be used. Cards have a line and no shadow                                  |
| Shadows  | Two levels: a small one for notices, the large one of today for dialogs. Nothing else has a shadow                                        |
| Icons    | 20 px in buttons, 16 px beside small text. The line width stays. One meaning per icon                                                     |
| Pressing | 44 px stays the smallest height for touch                                                                                                 |
| Motion   | Unchanged, see the [motion system](MOTION_SYSTEM.md)                                                                                      |
| Widths   | 48 rem (one column) and 76 rem (details beside the chat) are the two changes of layout. The other four stay only where a part needs them  |

## 5. The tokens as code

This is the whole change to `apps/web/src/styles/tokens.css`. Everything that is not listed stays.

```css
--page: light-dark(#eaecf2, #0c0f16);
--surface: light-dark(#f7f8fb, #121620);
--raised: light-dark(#ffffff, #1a1f2b);
--field: light-dark(#ffffff, #0c0f16);
--bubble: light-dark(#e5e8f0, #212736);
--hover: light-dark(rgb(20 25 60 / 7%), rgb(220 228 255 / 7%));

--ink: light-dark(#141926, #e6e9f1);
--ink-soft: light-dark(#4c566a, #a1a9bb);
--line: light-dark(#d2d7e2, #2a3140);
--control-line: light-dark(#6b7589, #727d94);

--marker: light-dark(#cdd4fb, #2f3670);
--marker-ink: light-dark(#1a2050, #e8eaff);
--marker-soft: light-dark(#e4e8fd, #232949);
--action: light-dark(#4149b0, #5f69d6); /* Not for text in the dark theme */
--action-ink: #ffffff;
--good: light-dark(#0d6659, #72cfba);
--warning: light-dark(#7a4a00, #efbf6a);
--warning-soft: light-dark(#fcefd3, #2c2415);
--chart-info: light-dark(#6b7589, #727d94);

--text-xl: 1.25rem;
--text-2xl: 1.5rem;
--text-display: clamp(2.25rem, 1.4rem + 3.5vw, 4rem);
--line-tight: 1.2;
--line-text: 1.5;

--radius-sm: 0.5rem;
--radius-md: 0.75rem;

--shadow-small: 0 0.25rem 1rem light-dark(rgb(20 25 60 / 14%), rgb(0 0 0 / 45%));
--shadow: 0 0.5rem 2rem light-dark(rgb(20 25 60 / 18%), rgb(0 0 0 / 55%));

--icon: 1.25rem;
--icon-small: 1rem;
```

There are no tokens for weights (only 400, 600 and 700 exist), layers (only 1 and 2) or widths of the screen (CSS cannot use a variable there).

## 6. Parts

| Part            | Proposal                                                                                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button          | Filled, outlined, danger, and new: **quiet** without a border. One filled button per page or dialog. States: rest, pointer, pressed, focus, busy, off |
| Field           | The border gets darker under the pointer. An error has a 2 px border, an icon and the text. Hint above the error, always at the same place            |
| Checkbox        | Stays the one of the browser, in the main colour                                                                                                      |
| Warning         | Icon, title and text on `--warning-soft`. For things that can be lost or were changed, never for advice                                               |
| Dialog          | Title, content that scrolls, and buttons that always stay visible at the bottom right. At least 16 px from the edges. Text starts on the left         |
| Empty state     | Title, one sentence, one or two real actions. One component for chats, contacts and groups                                                            |
| Loading         | Grey bars in the shape of what comes, after 300 ms. The words stay for screen readers                                                                 |
| Row of a person | Avatar, name, one line about the state, one action. For contacts, groups, forwarding and security                                                     |
| Navigation      | Four icons in one row with the same mark for the open page, and tooltips. Phones keep one column and the back button                                  |
| More contrast   | With "more contrast" in the system, `--line` becomes `--control-line` and `--ink-soft` becomes `--ink`                                                |

All of them change existing parts. No package, no web font and no second set of tokens are needed.

## 7. Order of the work

Each step can be shown, tested and undone alone. IDs are from the audit.

| Step | Content                                                                                             | Files                                                                                                         | Risk                                    |
| ---- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| A    | The faults: `DS-01`, `DS-02`, `DS-15`. Nothing else changes                                         | `controls.css`, `settings.css`, `lab.css`, perhaps the dialogs                                                | Low                                     |
| B    | Colours and the separate warning: `DS-03`                                                           | `tokens.css`, `controls.css`, `message.css`, `settings.css`, `index.html`, `lab.html`                         | Medium: visible everywhere              |
| C    | Type, space, corners, shadows, fields, dialogs: `DS-04`, `DS-06` to `DS-08`, `DS-11`, `DS-16`       | All of `styles`, `lab.css`                                                                                    | Medium: text can wrap differently       |
| D    | Frame, list, chat, contacts, groups, empty and loading states: `DS-05`, `DS-09`, `DS-12` to `DS-14` | `Sidebar`, `FindUser`, `ChatScreen`, `Conversation`, `Contacts`, `NewGroup`, `Details`, `Avatar`, `format.ts` | Medium: tests look for names of buttons |
| E    | Settings, passphrase, backup, Security Center: `DS-10`                                              | `Settings`, `Preferences`, `PassphraseSettings`, `Backup`, `Security`, `SecurityEvents`                       | Medium: Settings gets tabs              |
| F    | Lab, notices, phones                                                                                | `LabPages`, `lab.css`, `Notices`, `layout.css`                                                                | Low                                     |
| G    | New pictures for the README, new recording of the Lab, documents                                    | `docs/images`, `README.md`, `ARCHITECTURE.md`                                                                 | Low                                     |

**No step touches** encryption, keys, messages, the server, its API or its database. There is nothing to migrate.

## 8. What counts as done

- All unit and browser tests pass. A test changes only if the words or the place of something changed on purpose
- New tests for step A: the buttons of every dialog are inside the visible part at 1280 × 800, 390 × 780 and 320 × 640, and no dialog touches the edge
- axe passes on every screen in both themes, and nothing scrolls sideways at 320 px
- Every pair of colours in section 2 is calculated again from the real file
- No raw colour outside `tokens.css`, except the QR code, which must be black on white
- Reduced motion, forced colours and the keyboard work as before
- Pictures of every changed screen, before and after, in light and dark

## 9. Risks

- **Recognition.** The brass messages are today's most recognisable feature, and indigo is common in this kind of software. The shield, the strict use of green and the
  honest content have to carry the identity. The warm version stays in the git history, and step B can be undone alone
- **Colours that are close.** The focus ring is blue and the main button is indigo. The ring keeps a gap of 2 px, so both stay visible. To be checked by eye in step B
- **Warnings and the shield** are both warm. The shield is never beside a warning, and a warning always has a title
- **Not proven:** real phones, Firefox, Safari and screen readers

## 10. Decisions needed

| Nr. | Question                   | Recommendation                                                                               |
| --- | -------------------------- | -------------------------------------------------------------------------------------------- |
| 1   | Indigo instead of brass?   | Yes, as you described. Brass only for the shield                                             |
| 2   | Smaller titles and labels? | Yes. This does more for the order of a page than any colour                                  |
| 3   | Settings with three tabs?  | Yes. All settings stay, and the old address still opens the first tab                        |
| 4   | How much at once?          | Step A first, as its own small change, because it repairs real faults. Then B and C together |
