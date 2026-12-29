# The Security Lab online

Status: approved by the owner on 29 December 2026.

## Why

Employers find AEGIS on GitHub. Today they must install it to try it, so most see only pictures. One link should open the
Security Lab in their browser, with no install and no account.

## What a visitor gets

- The README has a link, "Try the Security Lab in your browser", above the moving picture. The warning that the project is
  not audited stays above it. The website field of the repository has the same link.
- The link opens the Lab as it is today, at `https://krishsahare.github.io/e2ee-chat/`.
- "Open AEGIS" is "AEGIS on GitHub" there, and leads to the repository. In the app itself, nothing changes.

## Not part of this

- The chat, accounts, or any server. No visitor counter and no new packages.
- New Lab content. "You are the server" would get its own design.
- A release. 2.0 stays a candidate, and its open points stay open.

It would be a failure if the page suggested that AEGIS is audited, or if publishing weakened the app that people run themselves.

## Approaches

| Way                                    | For                                   | Against                                                       |
| -------------------------------------- | ------------------------------------- | ------------------------------------------------------------- |
| **GitHub Pages (chosen by the owner)** | Free, beside the code, no new account | Cannot send our security headers                              |
| Vercel                                 | Can send all headers                  | A second service to look after                                |
| The whole app on a rented server       | Shows the real chat                   | Costs, upkeep, and strangers' data in an app without an audit |

## How it works

1. **A second build with only the Lab.** It uses the same source and the existing Vite setup in a mode of its own. Addresses
   are relative, because the page lives under `/e2ee-chat/`. The files of the chat page and its service worker are left out.
   The licence texts go along.
2. **Security rules inside the page.** The build writes the existing policy from `security-headers.ts` into a `<meta>` tag,
   so there is one source for both. Browsers ignore `frame-ancestors` there, so another site could show the Lab in a frame.
   That is accepted: the Lab has no login, no secrets, and stores nothing. The other headers cannot be set either.
3. **Publishing after the checks.** A separate workflow starts when CI has passed for a push to `main`, builds that exact
   commit, and publishes it. It cannot be a job in `ci.yml`: the release workflow calls that file with read-only rights.
   Only the publishing job may write to Pages, and every action is pinned to a commit, as elsewhere.

GitHub sees the address of each visitor, as with any page it hosts. The Lab itself sends nothing.

## Tests

- A new browser test serves the built folder under `/e2ee-chat/` from a plain file server, without our headers. It runs one
  experiment and one attack, and fails on a missing file, a request elsewhere, or a broken security rule. It also checks
  that an added inline script is blocked, and where the link leads.
- The existing Lab tests stay as they are, and prove that the app's own Lab did not change.
- After publishing, the public page is opened and checked once by hand. Until then it counts as built, not as done.

## Documents

README, `ARCHITECTURE.md`, `SECURITY_ASSUMPTIONS.md` (the missing headers), `AEGIS_PROGRESS.md`, and a new line in the
acceptance matrix.

## What needs the owner

- Turning on Pages for the repository, with "GitHub Actions" as the source, and filling in the website field.
- Merging the pull request. That merge is what makes the page public.

## Going back

Turn Pages off in the settings and revert the pull request. Nothing else depends on it.
