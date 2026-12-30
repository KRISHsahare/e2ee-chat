# The Security Lab online: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One link opens the Security Lab in any browser, without an install or an account.

**Architecture:** The existing Vite setup gets a mode `lab`, which builds only the Lab into `dist/lab` at the top of the repository, with relative addresses and the security policy inside the page. A separate workflow publishes that folder to GitHub Pages after CI has passed on `main`.

**Tech Stack:** Vite 8, React 19, Playwright, GitHub Actions and Pages. No new packages.

**Spec:** [2026-12-29-lab-online-design.md](../specs/2026-12-29-lab-online-design.md)

## Global constraints

- Public address: `https://krishsahare.github.io/e2ee-chat/`. Repository: `https://github.com/KRISHsahare/e2ee-chat`.
- The app that people run themselves does not change: same pages, same headers, same Lab with "Open AEGIS".
- One source for the policy: `contentSecurityPolicy()` in `apps/server/src/security-headers.ts`.
- The warning "educational project and has not been audited" stays in the README above the link, and in the Lab.
- Actions are pinned to a commit. Only the publishing job may write to Pages.
- Work happens on the branch `feat/lab-online` from `origin/main`, in a folder of its own under `D:\aegis-work`, because the owner's app is running from the project folder.
- **Commit, push, pull request, merge and repository settings only when the owner says so.** The commit steps below wait for that.

## Review focus

1. Somebody opens a link to one attack (`…/e2ee-chat/#attacks/replay`): that attack opens. Test in task 1.
2. An old CI run is started again after `main` has moved on: it must not replace the newer page. Condition in task 2, checked by reading, because it only runs on GitHub.
3. Somebody opens the README on a phone: the link is plain text and not a wide table. Looked at in task 3.
4. Somebody has the old page open or in the browser's memory while a new one is published: GitHub lets browsers keep files for some minutes. A reload solves it. Written down as a limit, no code.

## Task 1: A build with only the Lab

**Files:**

- Create: `apps/web/e2e/lab-online.e2e.ts`
- Modify: `apps/web/vite.config.ts`, `apps/web/src/lab/main.tsx`, `apps/web/package.json`

**Interfaces:** Produces `npm run build:lab -w @e2ee-chat/web` (`vite build --mode lab`), which writes `dist/lab/index.html`, `dist/lab/assets/`, `dist/lab/licenses.md` and the files of `public/`.

- [ ] **Step 1: Write the failing tests.** Before the tests, the file runs `build:lab` once and serves `dist/lab` under `/e2ee-chat/` with a small `node:http` server on a free port. That server sends only a content type, and 404 for everything else. The file runs in one worker. Each test collects failed answers, console errors, page errors and requests to other origins, and expects none.

  - `the online lab runs under its own address`: open `/e2ee-chat/`; "Replay": press "Deliver the message", then "Deliver the same message again"; the status contains `Rejected on attempt 2`. "Man in the middle": check "swaps in its own keys"; `The numbers differ` is visible. `has not been audited` is visible. The link `AEGIS on GitHub` has the repository's address, and there is no link `Open AEGIS`.
  - `a link to one attack opens that attack`: open `/e2ee-chat/#attacks/replay`; the heading of that attack is visible.
  - `the online lab keeps the security policy`: the policy in the page equals `contentSecurityPolicy()` without `frame-ancestors 'none'`. After `script.append('window.injected = true')` and adding that script to the page, `window.injected` is undefined.
  - `only the lab is published`: `dist/lab` has `index.html` and `licenses.md`, and has no `lab.html`, no `sw.js`, no `sw-off.js` and no `assets/index-*`.

- [ ] **Step 2: See them fail.** `npx playwright test lab-online` in `apps/web`. Expected: fails, because the script `build:lab` is missing.
- [ ] **Step 3: Add the mode in `vite.config.ts`.** With `mode === 'lab'`: `base: './'`, `build.outDir` is `../../dist/lab`, `build.emptyOutDir` is true, the only input is `lab.html`, and `compress` is left out, because Pages does not use those files. A small plugin `online` renames `lab.html` to `index.html` in the bundle, and puts the policy at the start of `<head>` as `<meta http-equiv="Content-Security-Policy">`. It leaves out `frame-ancestors`, which browsers ignore there and report as an error.
- [ ] **Step 4: Change the link in `lab/main.tsx`.** If `import.meta.env.MODE === 'lab'`, it is `AEGIS on GitHub` with the repository's address. Otherwise it stays `<a href="/">Open AEGIS</a>`.
- [ ] **Step 5: See them pass,** in Chrome, then with `TEST_BROWSER=firefox` and `TEST_BROWSER=webkit`. Take the policy out of the built page once by hand: the policy test must fail.
- [ ] **Step 6: Check that the app is the same.** `npm run build -w @e2ee-chat/web` before and after the change gives the same list of files. `npx playwright test lab.e2e interface design` passes.
- [ ] **Step 7: Commit when asked:** `feat(web): build the security lab as a page of its own`

## Task 2: Publish after the checks

**Files:** Create `.github/workflows/pages.yml`

**Interfaces:** Uses `npm run build:lab -w @e2ee-chat/web` and `dist/lab` from task 1.

- [ ] **Step 1: Write the workflow.**

  - Starts on `workflow_run` of `CI`, `completed`, branch `main`. Permissions at the top: `contents: read`. Concurrency group `pages`, without cancelling.
  - Job `build`, only if `conclusion == 'success'`, `event == 'push'` and `workflow_run.head_sha == github.sha`. In this event, `github.sha` is the newest commit of `main`, so an old run publishes nothing. Checks out that commit with `persist-credentials: false`, then Node 24 without a cache, `npm ci`, `build:lab`, and `actions/upload-pages-artifact@184611a949513b20f61dfa428290541c8711cfdf # v5.0.1` with `path: dist/lab`.
  - Job `publish`, needs `build`, permissions `pages: write` and `id-token: write` only, environment `github-pages` with the address from the step, and `actions/deploy-pages@368f82528645a54fb793d4d04e342629a3f51346 # v5.0.1`.

- [ ] **Step 2: Check it.** Prettier reads the file without an error. Run the build job's commands in a fresh clone; `dist/lab/index.html` exists. The workflow itself can only be tried after the merge.
- [ ] **Step 3: Commit when asked:** `ci: publish the security lab after the checks`

## Task 3: README and documents

**Files:** Modify `README.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY_ASSUMPTIONS.md`, `docs/AEGIS_PROGRESS.md`, `docs/AEGIS_ACCEPTANCE_MATRIX.md`

- [ ] **Step 1: README,** between the warning and the moving picture: `**[Try the Security Lab in your browser](https://krishsahare.github.io/e2ee-chat/)**, with no install and no account.` The section "Security Lab" names the same address beside `/lab.html`.
- [ ] **Step 2: Documents.** Architecture: the second build and why the workflow is separate. Assumptions: GitHub delivers this page and sees visitors' addresses, `frame-ancestors` and the other headers are missing there, and why that is accepted. Progress: a row for this part.
- [ ] **Step 3: Matrix,** new row `LAB-06`, "The Lab is online, without an install", status `BLOCKED` with "built, not published". It becomes `COMPLETE` only after task 4. The dated audit (65 of 95) stays as it is.
- [ ] **Step 4: Check.** The scripts for links and for the matrix report nothing new. Look at the README in a narrow window.
- [ ] **Step 5: Run everything:** lint, types, unit tests, Prettier, the secrets check, `npm audit`, and the whole browser suite in Chrome.
- [ ] **Step 6: Commit when asked:** `docs: link to the security lab online`

## Task 4: Make it public

- [ ] **Step 1:** With the owner's word: push, and open the pull request.
- [ ] **Step 2:** With the owner's word: turn on Pages with the source "GitHub Actions", before the merge.
- [ ] **Step 3:** With the owner's word: merge when all checks are green. **This makes the page public.**
- [ ] **Step 4:** Open the public address: run one experiment and one attack, and look for errors in the console. Only then set the website field and mark `LAB-06` as complete.

If the page fails there, turn Pages off and revert the pull request. The link in the README leads nowhere from the merge until the first publishing has finished, which takes one full CI run.
