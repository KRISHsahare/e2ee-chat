# Making a release

How AEGIS gets from the code to a signed release, who can do what, and how to go back. Written on 27 December 2026 for 2.0.

> **The signing part has not run yet.** It needs GitHub, and no tag was pushed. Everything before it was tried on one computer ([what was tried](#what-was-tried)). No release was published.

## The way

```mermaid
flowchart LR
  T["Tag v2.0.0-rc.1<br/>on main"] --> C["All checks of<br/>a pull request"]
  T --> B1["Build on Linux"]
  T --> B2["Build on Windows"]
  B1 & B2 --> I["Same page?<br/>Image, scan, SBOM"]
  C & I --> G{"A person<br/>approves"}
  G --> S["Upload, sign,<br/>check the signatures"]
  S --> D["Draft on GitHub"]
  D --> P["A person<br/>publishes"]
```

[`release.yml`](../.github/workflows/release.yml) does this. If one step fails, nothing after it happens. It never publishes.

## What a release has

| File                | What it is                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `RELEASE_NOTES.md`  | A copy of `docs/RELEASE_v<version>.md`                                                        |
| `web.sha256`        | A hash for every file of the page                                                             |
| `packages.csv`      | Every npm package, with version, licence, and whether it is shipped or only used for building |
| `packages.cdx.json` | The SBOM of the shipped npm packages (CycloneDX)                                              |
| `image.spdx.json`   | The SBOM of the whole image, with Alpine and Node.js (SPDX)                                   |
| `image-digest.txt`  | The exact name of the image, with its digest                                                  |
| `SHA256SUMS`        | A hash for each file above                                                                    |

The image is at `ghcr.io/krishsahare/e2ee-chat`. The licence texts of the packages in the page are at `/licenses.md`.

## Once, before the first tag

Only the owner can do this, on GitHub:

1. **Make the environment `release`** (Settings, Environments), add yourself under "Required reviewers", and allow only tags that match `v*`. **Without it, GitHub makes an environment without protection at the first run, and signs without asking.**
2. **Protect `main` and the tags `v*`** with rules (Settings, Rules), so that a tag cannot be moved or deleted.
3. Use a passkey or an app for the second factor of the account. Whoever has the account can make a release that passes every check.

## Each time

1. Everything for the release is merged to `main`, and [the checklist](V2_RELEASE_CHECKLIST.md) is complete for that kind of release.
2. Set the version in the four `package.json` files **and in the two lines that name `@e2ee-chat/crypto`**, then run `npm install --package-lock-only`. Do not use `npm version`: it changes only a part, and then asks npm
   for a package of ours that is not there.
3. Write `docs/RELEASE_v<version>.md`, and move the entries in the changelog below that version.
4. Try it: `npm run release:prepare`. It builds, and writes what can be made without GitHub to `release/`.
5. Start "Release" by hand on GitHub, on `main`. It does everything but sign and upload.
6. Tag: `git tag -a v<version> -m "AEGIS v<version>"`, then `git push origin v<version>`.
7. Approve the job, wait for the draft, and check it from another computer as in [ARTIFACT_VERIFICATION.md](ARTIFACT_VERIFICATION.md).
8. The first time, look at the package on GitHub: to be useful for others, the image has to be public. That cannot be taken back.
9. Publish the draft.

A version is used once. If something is wrong after the tag was pushed, make the next one (`-rc.2`).

If the Node.js version in the `Dockerfile` changes, change it in `release.yml` too.

## Keys

**There is no signing key, so none can be stolen or committed.** The job proves to [Sigstore](https://www.sigstore.dev/) with a token of GitHub that it is this workflow, gets a certificate for some minutes, signs, and throws the key away.

- Only the job `publish` may do that. It runs no code from this repository or from npm. The builds run before, without any right to write.
- Each signature is listed in a public log that nobody can delete from. It shows the repository, the workflow, the tag and the commit.
- `npm run check:secrets` refuses private keys in files and in the history.

## Going back

**Before every update:** make a [backup](DEPLOYMENT.md#by-hand), and note the digest that is running now.

| Case                                                      | What to do                                                                                                                        |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| The new version did not change stored data                | Set `IMAGE_DIGEST` to the old digest and start again                                                                              |
| It changed the server's database                          | Stop, [restore the backup](DEPLOYMENT.md#going-back-to-a-backup) with the old image, start it. What came after the backup is lost |
| It changed the data in the browsers, as from 1.0.0 to 2.0 | **There is no way back.** Repair it in a newer version. See below                                                                 |

```sh
export IMAGE_DIGEST=sha256:<the old one, checked before>
docker compose -f compose.yaml -f compose.release.yaml up --no-build -d --wait
```

**Why browsers cannot go back:** each opens its own data once with the new version and changes it. No server can undo that. 1.0.0 then fails to open it. Versions after 1.0.0 show that the chats were opened with a newer version, and touch nothing. Keys and chats stay in the browser, and a
repaired newer version opens them again.

**Never go back to 1.0.0** or another version without `OFFLINE_PAGES` once browsers keep the page ([why](DEPLOYMENT.md#removing-the-kept-page)).

**Taking back a published release:** write the reason at the top of its notes, mark it as a pre-release so that it is no longer "Latest", and publish a repaired one. Do not delete it or its image: people could then no longer check what they run. If it was a security fault, publish an
advisory on GitHub as well.

**If someone else had access to the GitHub account:** their release would pass every check here. Say publicly which digests are good, and make a new version after the account is safe.

## What was tried

On 27 December 2026, on Windows 11 with Docker Desktop:

| Tried                                                       | Result                                                          |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| Build on Windows and in Linux (Docker)                      | The same page and server files ([more](REPRODUCIBLE_BUILDS.md)) |
| A changed, a missing and an added file                      | Each is found                                                   |
| A wrong tag, an unknown licence, a package of ours from npm | Each stops the release                                          |
| The image started by its digest with `compose.release.yaml` | Healthy, and it serves the page from the list                   |
| Backup and restore in that image, without any account in it | Works                                                           |
| `compose.release.yaml` without a digest                     | Refuses to start                                                |
| `gh attestation verify` with a file that nobody signed      | Refuses it                                                      |

**Not tried:** the workflow itself, uploading, signing, checking a real signature, the SBOM of the image, and going back between two published images.
