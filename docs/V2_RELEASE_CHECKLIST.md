# Checklist for version 2.0

The state on 28 December 2026, after [part 13](AEGIS_RELEASE_READINESS.md). IDs are from the [acceptance matrix](AEGIS_ACCEPTANCE_MATRIX.md).

**Result: 2.0 must not be published yet. The release candidate is prepared on one computer, but not tagged, signed or uploaded.**

A box is checked only if it was done and seen.

## For a release candidate

- [x] The version is `2.0.0-rc.1` everywhere, with [notes](RELEASE_v2.0.0-rc.1.md) that name what is open
- [x] The page and server files are the same from Windows and Linux on one computer
- [x] Lists of packages, licences and hashes are made, and wrong files are found
- [x] The image starts by its digest, and a backup and a restore work in it
- [x] All tests and checks pass on this computer: 1,249 unit and integration tests (31 skipped), 201 browser tests in Chrome and 180 in Firefox (28 December 2026), types, ESLint, formatting, secrets, and no known vulnerability in the packages
- [ ] The work is committed and merged to `main`. PR 13 and the work on larger groups are still open
- [ ] All checks pass on GitHub, for that commit
- [ ] **Owner:** the environment `release` asks a person, and `main` and the tags `v*` are protected (SAFE-05)
- [ ] "Release" was started by hand on GitHub and passed: two systems, same page, scan, SBOM of the image
- [ ] The tag was pushed, and the draft has signatures that someone checked on another computer
- [ ] **Owner:** publishes it as a pre-release

## For 2.0, in addition

**Mandatory.** The [roadmap](AEGIS_IMPLEMENTATION_ROADMAP.md) asks for all of P0, SUP-01 and SUP-02.

- [x] SAFE-01: a system notification about changed keys has no name if names are switched off. Fixed on 28 December 2026
- [x] SAFE-02: outdated pages are told to reload
- [x] SAFE-03: the check of a backup notices changed content. Fixed on 28 December 2026, with a list of hashes
- [x] SAFE-04: CI proves that data came back after a restore. **Passed on GitHub on 28 December 2026** ([job](https://github.com/KRISHsahare/e2ee-chat/actions/runs/52251893397/job/161584869359))
- [ ] SAFE-05: `main` is protected. **Owner only.** It was not on 28 December 2026
- [ ] SUP-01: no update request older than a month. The digests are done, and three requests of Dependabot wait
- [ ] SUP-02: two builds on two **computers** give the same page
- [x] REL-02: accounts made with the published 1.0.0 open in 2.0. Done on 27 December 2026 with two real Chrome profiles, on one computer ([report](REAL_WORLD_VALIDATION_REPORT.md))
- [ ] A release candidate was used for some days, and no fault that loses data is open

**Not mandatory, if the notes say it clearly.** 2.0 is an educational project, not a product:

- [ ] REV-01: a review by someone independent ([package](EXTERNAL_SECURITY_REVIEW_PACKAGE.md), ready and not sent). **Without it, the word "secure" stays out of the notes,** and calls, several browsers and large groups stay switched off
- [ ] REV-02: real phones, Safari on Apple devices, and a screen reader
- [ ] REL-01: a public server with a domain

## Never in a release

- A switched-off feature switched on by default: `CALLS`, `PUSH`, `LARGE_GROUPS`, several devices
- "Reproducible", before someone else got the same hashes
- "Audited", "reviewed" or "certified"
- A private key, a token or a database. `npm run check:secrets` looks for them
