# AEGIS: motion in the navigation

This report looks at how people move around in AEGIS: the sidebar, the main sections, side panels, menus
and dialogs. It only contains suggestions. It changes no code itself.

- **Checked:** commit `7393b97`, on the branch `feat/swipe-to-reply`. Paths start at `apps/web/src/`.
- **Built since then:** corrections A to C and suggestion 1 (dialogs), with browser tests. Their descriptions show
  the state before.
- **Method:** Emil Kowalski's rules. An idea has to pass four questions: how often people see it, why it
  moves, whether it stays fast, and whether motion helps there.
- **See also:** [AEGIS_ANIMATION_OPPORTUNITIES.md](AEGIS_ANIMATION_OPPORTUNITIES.md) for the whole app and
  [ANIMATION_AUDIT_CHAT.md](ANIMATION_AUDIT_CHAT.md) for the chat. Where I changed my advice since then, this
  report says so.

## Result

**The navigation is already fast, and it should stay as it is.** A section is on the screen about 10 ms
after the click. Only two additions are worth it: dialogs that also _leave_ softly, and the details column on
wide screens. No library is needed. CSS does both.

**Three corrections matter more than any animation.** I found them while measuring, and the first one is a
real bug: the chat loses your place when you close the details.

### Half of the list does not exist in AEGIS

| You asked about         | What AEGIS has                                                                                                             | Advice                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 1. Sidebar collapse     | **Nothing collapses.** The sidebar is 272 to 320 px wide. Below 768 px it is a page of its own (`styles/layout.css:91-99`) | No motion                    |
| 2. Main sections        | Links that change the address. Wide: at once. Phones: a fade of 180 ms                                                     | **Keep both**                |
| 3. Drawers              | **No drawer.** The details are the closest thing: a column, or a page on small screens                                     | **Add** on wide screens only |
| 4. Contextual menus     | **No dropdown.** "More" opens a dialog in the centre                                                                       | Keep the short fade          |
| 5. Profile popover      | **None.** The account at the bottom of the sidebar is plain text beside a settings link (`ui/Sidebar.tsx:167-181`)         | No motion                    |
| 6. Modals               | Native `<dialog>` elements in 9 places. They fade in and vanish in one frame                                               | **Add** an exit              |
| 7. Settings navigation  | **One long page** without its own navigation. Security has three tabs                                                      | No motion                    |
| 8. Devices and security | **The same page.** "Devices" is the panel "Logins" on the security page (`ui/Security.tsx:395`)                            | No motion, but mark the goal |

I did not invent motion for parts that do not exist. If you want to build one of them later, the exact
values are in ["If you build it later"](#if-you-build-it-later).

## Correct these first

These are not animations. They are about **layout continuity** and **focus**, and motion cannot hide them.

### A. The chat jumps to its oldest message

**What happens.** Scroll up in a chat, open the details and close them again. The chat is then at the
**oldest** loaded message, not where you were:

| Window                   | Before opening the details | After closing them |
| ------------------------ | -------------------------- | ------------------ |
| Phone, 40 messages       | "Text 29"                  | "Text 0"           |
| 900 px wide, 40 messages | "Text 26"                  | "Text 0"           |
| 1440 px wide             | "Text 26"                  | "Text 26", correct |

It happens in windows below 1216 px, because the conversation gets `display: none` there
(`styles/layout.css:85-89`). If you were at the newest message, you stay there. I saw it in Chrome with real
clicks. Firefox and Safari were not tested.

**Suggestion.** Remember the scroll position while the details are open, and restore it before the
conversation is painted. No smooth scrolling: the chat has to look as if it had never been away.

### B. The focus is lost on the way back

On phones, and in any window below 768 px, "Back to the chats" on the pages Settings and Security leaves the
focus on `BODY`. The link that had it is gone. Someone with a keyboard starts at the top of the page again. A
page that is zoomed to 400 % is that narrow too, so this also affects people with low vision on a computer.

A conversation already does it right: the focus returns to its row in the list (`ui/ChatScreen.tsx:88-94`).
**Suggestion:** do the same for the links to Settings, Security, Contacts and New group. They all use the same
page layout. I tested the first two.

### C. "Go to backup" does not show where you landed

On the security page, buttons such as "Go to backup" jump to a panel (`ui/Security.tsx:188-193`). The jump was
1259 px, in one frame. **Nothing marks the target**, not even for the keyboard, because headings never show
their focus (`styles/base.css:95`). The panels can stand in two columns, and at the end of the page the title
does not reach the top: it stopped at 165 px. So you have to search.

- **Suggestion:** a still outline around the panel while its title has the focus, as a message that you jump to
  already has (`styles/message.css:51-54`): `3px solid var(--focus)`, offset 2 px.
- **No smooth scrolling.** Over 1259 px nobody can read what passes, and it would be slower.
- **No flash.** It is over before the eye arrives. An outline that stays is better.

## Recommended motion

| #   | Where                                  | Today                                   | Purpose                     | How often  | Suggested motion                                                        |
| --- | -------------------------------------- | --------------------------------------- | --------------------------- | ---------- | ----------------------------------------------------------------------- |
| 1   | Dialogs, `styles/controls.css:209-227` | Fade in, 180 ms. Gone in one frame      | Preventing a jarring change | Occasional | In: opacity and scale from 0.97, 200 ms. Out: the same way back, 150 ms |
| 2   | Details from 1216 px, `layout.css:75`  | A column of 304 px appears in one frame | Spatial consistency         | Occasional | In: opacity and 1rem from the right, 200 ms. Out: nothing               |

Both use `--ease-out`, which is `cubic-bezier(0.23, 1, 0.32, 1)` (`styles/tokens.css:68`).

### 1. Dialogs: entry and dismissal

The first report already proposed this, but it was not built at the time. New are the two exceptions and the
keyboard rule.

| Detail             | Value                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------- |
| **Enter**          | From `opacity: 0; scale: 0.97`, 200 ms `--ease-out`                                       |
| **Exit**           | Back to the same values, 150 ms `--ease-out`. Faster, because the decision is made.       |
| **Background**     | Only `opacity`, with the same times                                                       |
| **Origin**         | The centre. A dialog blocks the whole page and does not belong to one button.             |
| **Tool**           | CSS transition with `@starting-style`, instead of the keyframes in `controls.css:220-223` |
| **Interruption**   | Opened again while it closes, it continues from where it is. Keyframes would start again. |
| **Clicks**         | `pointer-events: none` as soon as it closes, so the page below works at once              |
| **Focus**          | Stays native: it returns to the button in the frame of the closing, not after the motion  |
| **Reduced motion** | Only the fade. Drop `scale`.                                                              |

This is the CSS I tried. It worked in Chrome:

```css
dialog,
dialog::backdrop {
  opacity: 0;
  transition:
    opacity 150ms var(--ease-out),
    scale 150ms var(--ease-out),
    display 150ms allow-discrete,
    overlay 150ms allow-discrete;
}

dialog {
  scale: 0.97;
  pointer-events: none;
}

dialog[open] {
  scale: 1;
  pointer-events: auto;
}

dialog[open],
dialog[open]::backdrop {
  opacity: 1;
  transition-duration: 200ms;
}

@starting-style {
  dialog[open] {
    opacity: 0;
    scale: 0.97;
  }

  dialog[open]::backdrop {
    opacity: 0;
  }
}

/* Opened or closed with the keyboard: at once. */
:root:has(:focus-visible) dialog,
:root:has(:focus-visible) dialog::backdrop {
  transition-duration: 0s;
}
```

**The keyboard rule** needs no JavaScript, because the browser already knows whether the focus came from the
keyboard:

| Tried in Chrome                                 | Motion |
| ----------------------------------------------- | ------ |
| Opened and closed with the mouse                | Yes    |
| Opened with the mouse after typing in a message | Yes    |
| Opened with Enter                               | No     |
| Closed with Escape                              | No     |

If it ever guesses wrong, the dialog is simply there at once, as its closing is today.

**Two exceptions:**

- **The photo viewer (`.viewer`) must not scale.** The photo already grows out of its preview
  (`useGrowth` in `ui/motion.ts`), and that code measures the photo. A dialog that scales at the same time would
  give it wrong numbers, and two entrances would run at once. Keep the plain fade there. I did not try the two
  together.
- **The message actions (`.message-actions`)** open many times a day. Keep their fade, without the scale.

**Limits:**

- The exit needs `overlay`, which only Chrome and Edge support
  ([MDN's data](https://github.com/mdn/browser-compat-data/blob/main/css/properties/overlay.json)). Put it inside
  `@supports (overlay: auto)`. In Firefox and Safari, dialogs then close at once, as today.
- React removes the message actions, the timer, the files to send and the photo viewer as soon as they close.
  They will keep vanishing at once. I would accept that, because delaying React needs more code than it is worth.

**Why it deserves to exist.** Today the page flashes from dark to light in one frame when a dialog closes. That
happens after serious questions, such as deleting an account.

### 2. Details: a column from the right

| Detail             | Value                                                                                                                |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| **Enter**          | From `opacity: 0; transform: translateX(1rem)`, 200 ms `--ease-out`                                                  |
| **Exit**           | None. People want the chat back, and at its full width at once.                                                      |
| **Origin**         | The right side, below the button that opens it                                                                       |
| **Tool**           | CSS transition with `@starting-style`, inside `@media (width >= 76rem)`                                              |
| **Not animated**   | `grid-template-columns`. The chat jumps from 1120 to 816 px once, instead of wrapping its text again in every frame. |
| **Also needed**    | `overflow-x: clip` on `.chat`, or the page is wider than the window for a moment                                     |
| **Keyboard**       | The same rule as for dialogs: no motion with `:root:has(:focus-visible)`. Not tried here.                            |
| **Focus**          | Stays on the button, which is still there. Nothing changes.                                                          |
| **Reduced motion** | Only the fade                                                                                                        |

**I changed my advice.** The first report wanted this from 768 px upwards. Between 768 and 1216 px the
details do not come in beside the chat, they **replace** it. That is a surface of 580 px in a window of 900 px, and
it does not come from the side. A slide would tell a wrong story there. It should stay at once.

**Why it deserves to exist.** A new column pushes the chat to the left. 16 px of motion are enough to say where
it came from.

## What should stay still

### Main sections

| From and to                 | Measured                                                          |
| --------------------------- | ----------------------------------------------------------------- |
| Any section, visited before | Complete in the first frame, 8 to 13 ms after the address changed |
| Settings, first visit       | The page after 13 ms, all its parts after 69 ms                   |
| Security, first visit       | Complete after 35 ms                                              |
| Phones, any page            | A fade of 180 ms. The page already works during it.               |
| Phones, back to the list    | At once                                                           |

- **Wide screens: no crossfade.** This is the main navigation, tens of times a day, and often with the
  keyboard. At 10 ms, every animation makes it slower. The highlighted icon already shows where you are
  (`styles/controls.css:116-119`).
- **Phones: keep the fade forward and nothing on the way back.** One page replaces the whole screen, so a short
  bridge helps. Coming back should be faster than going in.
- **No direction-aware slide.** On phones, "forward" and "back" would have a direction. But it would move the
  largest surface of the app, and iPhones add their own movement when you swipe back. Two at once look
  broken. On wide screens, Settings is not "to the right of" Contacts, so a direction would be invented.
- **No View Transitions.** The browser can crossfade two states of a page by itself. But it does so with pictures
  of the page, and clicks do not reach the page below while they are shown. For a navigation of 10 ms that is a
  bad trade.

### Security tabs

"Overview", "Events" and "Report" have an order (`ui/Security.tsx:34-38`), so this is the one place where a
**direction-aware** transition or a sliding line under the tabs would be logical. I still advise against it:

- The content is up to 2159 px high and consists of data that people want to read or compare.
- The three pages differ a lot in height (at least 1472 and 2159 px for two of them), so a slide has nothing that
  stays in place.
- A row that arrives late could hide a warning.

The change takes 10 to 13 ms, the page starts at its top, and the focus moves to the heading
(`ui/Security.tsx:52-57`). That is right.

### Settings, devices and security

- **Settings has no inner navigation**, so there is no transition to design. The page is 2488 px high at 1440 px
  width. If it ever needs help, a list of links to its parts would help more than motion. Those links should
  jump at once and mark the goal as in correction C.
- **From Settings to Security** is a normal change of the section (`ui/Settings.tsx:64-67`). Same rule: at once.
- **Devices are not a page.** Linking a second device is not built, and the app says so
  (`ui/Security.tsx:413-415`). A "device connected" animation would promise something that does not exist.
- **Ending a login** should remove its row at once. For a security action, the result matters more than a soft
  exit.

### Sidebar

It never collapses. Its columns also change only once when the window crosses 768 px, and people see
that when they resize a window, not when they work.

The highlighted chat changes its background within 120 ms (`styles/sidebar.css:67`). That is the upper limit for
something this frequent. Do not add a highlight that slides from row to row: the list is sorted by time, so
rows move by themselves, and the highlight would travel for no reason.

The archived chats use the browser's own `<details>` (`ui/Sidebar.tsx:159`). Opening them should stay at once,
because an animated height moves the whole list in every frame.

### Contextual menus

"More" at a message, "Manage" at a member and the timer open dialogs in the centre. In my test, the button of
the message was at x = 920, y = 648. The dialog was 384 px wide and **617 px high**, in a window 800 px high.

A dropdown has to grow out of its trigger. This is not a dropdown, and it is far too high to stand beside the
button. If it grew out of "More", it would show a connection that its position does not keep. So the centre
is correct, and the fade that exists is enough.

### The rejected ideas in short

| Idea                                    | Stopped by | Reason                                                         |
| --------------------------------------- | ---------- | -------------------------------------------------------------- |
| Crossfade between sections              | Frequency  | Tens of times a day, and now 10 ms                             |
| Pages that slide on phones              | Function   | Largest surface, and it collides with the swipe of the browser |
| Sliding line under the security tabs    | Frequency  | People switch the tabs in quick succession                     |
| Smooth scrolling to a panel             | Speed      | 1259 px, and the browser decides how long it takes             |
| Icons in the sidebar that move on hover | Purpose    | Decoration on the most used buttons                            |

## If you build it later

None of this exists today, and I do not suggest building it for the sake of motion. If one of these parts gets
a real reason, use these values. All curves are `--ease-out`, unless the table says something else.

| Part                    | Enter                                                       | Exit                      | Origin and tool                                                                                              |
| ----------------------- | ----------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Collapsible sidebar** | Width at once. Only the labels fade in, 120 ms `ease`       | Labels gone at once       | CSS. The icons must keep their exact place, so the eye has something that stays.                             |
| **Dropdown menu**       | `opacity: 0; transform: scale(0.97)`, 150 ms                | 100 ms, only `opacity`    | `transform-origin` at the corner next to its button. Native `popover`. The rows appear together.             |
| **Profile popover**     | The same as the dropdown                                    | 100 ms, only `opacity`    | Bottom left, because the account is at the bottom of the sidebar                                             |
| **Drawer on phones**    | `transform: translateY(100%)`, 400 ms with the drawer curve | 250 ms, the same way back | From the edge that it is dragged to. The dark background fades with it. Use a tested component for the drag. |

- **Drawer curve:** `cubic-bezier(0.32, 0.72, 0, 1)`. It is steep at the start, so 400 ms still feel quick.
- **Keyboard:** a menu opened with Enter or the arrow keys appears at once. The focus goes to its first entry,
  Escape closes it, and the focus returns to the button. None of this may wait for the motion.
- **Reduced motion:** only the fade in every row.
- **Placing a popover at its button** with CSS alone (`anchor-name`) needs Chrome 125, Firefox 147 or Safari 26.
  Older browsers need a fallback. `popover` itself needs Chrome 114, Firefox 125 or Safari 17.

**Why the width of the sidebar should not animate.** I tried it with 60 messages on a computer slowed down
6 times. When the columns changed over 200 ms, **4 of 16 to 20 frames were late**. When they changed once, it
was 1 of 22 to 24. The chat wraps its text again in every frame.

## Shared values

| Value                                             | State                                                        |
| ------------------------------------------------- | ------------------------------------------------------------ |
| `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`      | Exists (`styles/tokens.css:68`)                              |
| `--fast` 120 ms, `--normal` 180 ms                | Exist (`styles/tokens.css:65-66`)                            |
| 200 ms in, 150 ms out for dialogs, 200 ms details | From Emil's range for dialogs and side panels. No new token. |

With reduced motion, `--fast` and `--normal` become 0 ms. The 200 and 150 ms above are not tokens, so
`scale` and `translateX` need their own rule there, as the reply bar has (`styles/conversation.css:352-356`).

## Measured and not measured

I measured the finished app frame by frame in Chrome, in a separate copy with an empty database.

- **Tried and working:** the dialogs in and out with the keyboard rule, and the details at 1440 and 900 px. With
  `overflow-x: clip` the page did not get wider at either width.
- **Not tried:** corrections A to C, both suggestions with reduced motion, the photo viewer together with a
  scaling dialog, and everything in "If you build it later" except the width of the sidebar.
- **Not tested:** Firefox, Safari, real phones and screen readers. The support of the browsers comes from
  [MDN's data](https://github.com/mdn/browser-compat-data).
- **My estimate:** how often people do something. The app collects no usage data.

How motion feels cannot be judged from numbers. Slow it down in the browser's Animations panel, try it on a
real phone, and look again the next day.

## Where to start

1. **Correction A.** It is a bug. It hits everyone who opens the details while reading older messages in a narrow window.
2. **Corrections B and C.** Both are small and help people who use the keyboard.
3. **Suggestion 1**, the dialogs. It is the only motion here that the whole app would notice.
4. **Suggestion 2**, the details. Optional.

After that, the navigation needs nothing more.
