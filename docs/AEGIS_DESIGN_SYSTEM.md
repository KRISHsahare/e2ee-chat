# AEGIS design system

The state on 25 December 2026. This is how the interface is built now. The [audit](AEGIS_DESIGN_AUDIT.md) says what was wrong before, and the
[plan](AEGIS_DESIGN_SYSTEM_PLAN.md) what is still to come. Movement has its own page, the [motion system](MOTION_SYSTEM.md).

Everything is plain CSS and React. There is no UI framework, no icon package and no web font: the browser has the parts that are hard to build (`<dialog>`, `popover`,
`<select>`), and the strict content policy of the app does not allow foreign fonts.

**Where it is:** all values in [`tokens.css`](../apps/web/src/styles/tokens.css), the plain elements in [`base.css`](../apps/web/src/styles/base.css), the shared parts in
[`controls.css`](../apps/web/src/styles/controls.css). The other style files only place these parts on their screens. The Security Lab uses the same three files.

## 1. Themes

Each colour is written once, with its light and its dark value: `light-dark(#eaecf2, #0c0f16)`. The setting "Automatic" follows the system, and "Light" and "Dark" set
`color-scheme` on the page ([`theme.ts`](../apps/web/src/theme.ts)). A component never asks which theme is on.

`index.html` and `lab.html` repeat the colour of the page for the bars of the browser. A test compares them.

**More contrast:** if the system asks for it, quiet text becomes normal text, and dividing lines become as strong as the lines of controls. With forced colours (Windows), the
chosen tab still has a line and the others have none.

## 2. Colours

| Meaning     | Tokens                                                     | Use                                                                                |
| ----------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Surfaces    | `--page`, `--surface`, `--raised`, `--field`               | From the back to the front: side column, content, cards and dialogs, inside fields |
| On surfaces | `--bubble`, `--hover`, `--inset`, `--backdrop`             | Messages of others, the pointer, a part inside a message, behind a dialog          |
| Text        | `--ink`, `--ink-soft`                                      | Text, and second information                                                       |
| Ours        | `--marker`, `--marker-ink`, `--marker-soft`                | My messages, examples, something new. Soft: a message still being sent             |
| Action      | `--action`, `--action-ink`                                 | The main button, a chosen control. **Never as a text colour**                      |
| Checked     | `--good`                                                   | Only for something the app has really checked                                      |
| Warning     | `--warning`, `--warning-soft`                              | Something to look at, and what must not be lost, like a recovery code              |
| Danger      | `--danger`, `--danger-ink`                                 | Failures, and what cannot be undone                                                |
| Charts      | `--chart-alert`, `--chart-warning`, `--chart-info`         | Security events. Always with a word beside them                                    |
| People      | `--avatar-0` to `--avatar-4`, each with `-ink`             | Someone without a picture                                                          |
| Lines       | `--line`, `--control-line`, `--border`, `--border-control` | Between things, and around controls                                                |

Four rules:

1. Green is never decoration. A green shield in an app about encryption is a claim.
2. A colour never stands alone. A word or an icon says the same.
3. Brass is only in the logo.
4. Colours are only written in `tokens.css`. The one exception is the QR code, which has to be black on white.

**Contrast.** Text has at least 4.5:1, and control lines, the focus ring and `--action` at least 3:1, on every surface they are used on and in both themes.
[`design-tokens.test.ts`](../apps/web/test/design-tokens.test.ts) calculates this from the real file.

## 3. Type

System fonts: `--font` for text, `--font-display` for titles, `--font-mono` for keys and codes.

| Role            | Size                          | Weight            | Line and spacing                |
| --------------- | ----------------------------- | ----------------- | ------------------------------- |
| First title     | `--text-display`, 36 to 64 px | `--weight-bold`   | 1.05, `--track-display`         |
| Title of a page | `--text-2xl`, 24 px           | `--weight-strong` | `--line-tight`, `--track-title` |
| Dialog          | `--text-xl`, 20 px            | `--weight-strong` | `--line-tight`                  |
| Section         | `--text-lg`, 18 px            | `--weight-strong` | `--line-tight`                  |
| Text and fields | `--text-md`, 16 px            | `--weight-normal` | `--line-text`                   |
| Label, hint     | `--text-sm`, 14 px            | Label: strong     | `--line-text`                   |
| Time, badge     | `--text-xs`, 13 px            | `--weight-normal` | Digits of one width             |

Fields are never smaller than 16 px, or iPhones zoom the page.

## 4. Space, corners, lines, shadows, icons

- **Space:** `--space-1` to `--space-7` are 4, 8, 12, 16, 24, 32 and 48 px. Smaller steps are only for things that touch, such as messages of one person.
- **Corners:** `--radius-sm` 8 px for controls, `--radius-md` 12 px for cards, `--radius-lg` 16 px for dialogs and messages.
- **Height:** cards have a line and no shadow. `--shadow-small` is for notices and tooltips, `--shadow` for dialogs. Nothing else has a shadow.
- **Focus:** `--focus-ring` and `--focus-offset`, the same on every control. Never remove it from something the keyboard can reach.
- **Icons:** `--icon` 20 px, `--icon-small` 16 px beside small text. All are drawn in [`Icon.tsx`](../apps/web/src/ui/Icon.tsx) with one line width.
- **Targets:** buttons and fields are at least `--target`, 44 px, high. In the Lab, the bytes and the step marks are smaller, because many stand side by side.
- **Movement of components:** `--fast` for the pointer and pressing, `--normal` for changes, `--enter` and `--leave` for dialogs, `--notice` for notices, with `--ease-out` and
  `--ease-in-out`. With reduced motion, things fade and do not move.

## 5. Parts

| Part                   | How                                                              | Rules                                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button                 | `.button`, `.is-quiet` (outline), `.is-danger`, `.text-button`   | The filled one is the main action. `aria-disabled` while something runs, `disabled` if it cannot be used                                                             |
| Icon button            | `.icon-button`                                                   | Always with a name in `.visually-hidden`. The tooltip shows this name                                                                                                |
| Input, text area, list | The plain elements `<input>`, `<textarea>`, `<select>`           | A `<label>` for each. The line gets stronger under the pointer. Errors: `aria-invalid`, a thicker red line and a text                                                |
| Search field           | `<input type="search">`                                          | The same field                                                                                                                                                       |
| Dropdown               | `<select>`                                                       | The list of the system, so that phones show their own. Menus of actions are dialogs                                                                                  |
| Tooltip                | [`Tooltip.tsx`](../apps/web/src/ui/Tooltip.tsx), once in the app | After half a second, for the mouse and the keyboard, not for touch. The mouse then gets the next name at once. Escape, a click or scrolling hides it. Nothing to add |
| Popover                | The same, with the browser's `popover`                           | Only for short texts. Anything with a control inside is a dialog                                                                                                     |
| Tabs                   | `.tabs` with links and `aria-current`                            | They are links, because each view has an address                                                                                                                     |
| Badge                  | `.unread` (a number), `.new-mark` (news), `.badge` (a role)      | With hidden words for screen readers, such as "3 unread"                                                                                                             |
| Dialog                 | `<dialog>` with `.dialog-actions` at the end                     | At most 448 px wide and never at the edge. The buttons stay visible while the text scrolls                                                                           |
| Confirmation           | [`ConfirmDialog.tsx`](../apps/web/src/ui/ConfirmDialog.tsx)      | The harmless answer comes first and has the focus. The other button says what it does                                                                                |
| Notice (toast)         | [`Notices.tsx`](../apps/web/src/ui/Notices.tsx)                  | See the motion system                                                                                                                                                |
| Card                   | `.panel` in Security, `.sign-up-form`, `.chat-bar`               | One rule for all three                                                                                                                                               |
| Warning                | `.warning`                                                       | Amber. An error of a field is `.error`                                                                                                                               |
| Divider                | `--border`                                                       | Between sections, never directly under a title                                                                                                                       |
| Loading, skeleton      | [`Loading.tsx`](../apps/web/src/ui/Loading.tsx)                  | Grey bars after 300 ms, and words for screen readers. The whole app says it in words                                                                                 |
| Empty place            | `.empty`, `.no-messages`, or one sentence in a list              | What is missing and what to do next                                                                                                                                  |
| Page beside the chats  | [`PageHeader.tsx`](../apps/web/src/ui/PageHeader.tsx)            | Title, the way back on phones, and tabs. A new tab starts at the top and gets the focus                                                                              |
| Command palette        | [`CommandPalette.tsx`](../apps/web/src/ui/CommandPalette.tsx)    | Ctrl K or ⌘ K. It only opens what the app has anyway, and it is never animated                                                                                       |
| List to choose from    | [`PickList.tsx`](../apps/web/src/ui/PickList.tsx)                | Says how many are chosen. From nine entries on it can be searched                                                                                                    |

## 6. Adding something

1. Look in the table above first. A second part that does almost the same is a mistake.
2. Use tokens. If a value is missing, add it to `tokens.css` with both themes and, if it is a colour, its pair to the contrast test.
3. Put hover styles inside `@media (hover: hover) and (pointer: fine)`.
4. Look at it in both themes, at 320 px, with the keyboard only and with a very long name.

## 7. Tests

| Test                                  | What it checks                                                                                                                         |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/test/design-tokens.test.ts` | Contrast of every pair in both themes, no colours outside `tokens.css`, no token that does not exist, the colour of the browser's bars |
| `apps/web/e2e/design.e2e.ts`          | Dialogs at three sizes, tooltips, more contrast, forced colours, and pictures of five views in both themes                             |
| `apps/web/e2e/interface.e2e.ts`       | axe on every screen in both themes, wide and on a phone, no sideways scrolling                                                         |

The pictures are in `apps/web/e2e/design.e2e.ts-snapshots`. Letters look different on every system, so they are **only compared in Chrome on Windows** and skipped on GitHub.
Another Windows computer can also differ a little. After a change on purpose, look at the new pictures before keeping them:

```sh
npm run build
cd apps/web
npx playwright test design --update-snapshots
```

## 8. Decisions about the screens (part 2C)

The [screenshot review](AEGIS_UI_REVIEW.md) shows them.

- **One start for every page.** The title of a page beside the chats is always at the same place. From 1216 px on, the titles of sections stand on the left and what they are about on the
  right.
- **One filled button in the frame.** "Find" and "Find someone" are outlined, because the main action belongs to the open page.
- **Search and lookup stay apart.** The search field only looks at what this browser stores. "Find someone by username" asks the server. One field for both would tell the server what
  people search for.
- **Avatars:** round for people, with rounded corners for groups. There are six tones, and the name decides which one. The initials are never the only sign.
- **An icon has one meaning.** Logins, devices, keys, sessions and advice got icons of their own. The eye is for "Read", "Open photo" and the command "Privacy", all about seeing.
- **Red** in the menu of a message marks what deletes something.
- **Danger in the lab** is the red edge of the attacker's card, and the word "Attacker" below the name says the same.
- **A question before something is lost** (`ConfirmDialog`). The harmless answer comes first and has the focus. Nothing else asks.
- **A short message when something has worked**, only if the result cannot be seen anywhere else: `attempt(task, 'Copied')`. It leaves after 4 seconds, and is below the header, so that it never covers how a chat is protected.
- **First steps** are read from the real state. On phones they are under the chats, folded into one line as soon as there is one. They have no "skip" and no percentage, and disappear when everything is done.

Not done: the quiet button without a line of the plan. No place needed it.
