# Can the build be repeated?

The state on 27 December 2026.

**In short:** two builds of the same code gave exactly the same page and server files, on Windows and on Linux. **Both ran on one computer of one person, so we do not call AEGIS reproducible yet.** The image is not reproducible, and that is not planned.

## Why it matters

A signature says who built something, not that it was built from the code you can read. If others get the same hashes from the same code, a changed build machine would be noticed.

It does **not** protect users from a server that sends them another page. A browser does not compare it with anything ([threat model](THREAT_MODEL.md#known-weaknesses)).

## What was compared

| Build A                     | Build B                                                           | Page and server files |
| --------------------------- | ----------------------------------------------------------------- | --------------------- |
| Windows 11, Node.js 24.22.3 | Same, in a longer path with a space, other time zone and language | The same              |
| Windows 11, Node.js 24.22.3 | Alpine Linux in Docker, Node.js 24.24.0                           | The same              |
| The image                   | The image, built again without a cache                            | **Different digest**  |

| Not compared yet                       | Who can do it                                                           |
| -------------------------------------- | ----------------------------------------------------------------------- |
| Computers of GitHub, Linux and Windows | `release.yml`, at its first run. It stops if they differ                |
| Another person on another computer     | **Anyone, and this is what is missing.** Then we may say "reproducible" |

## Why the image differs

Its files carry the time of the build, and `apk upgrade` takes the security updates of that day. Updates are worth more here than equal digests. So the image is named by its digest and signed, and the **page inside it** is compared with the list.

## What keeps the build the same

- `package-lock.json` has the version and a hash of every package, and `npm ci` accepts nothing else.
- The base images are named by digest, and the actions on GitHub by commit.
- The names of the page's scripts come from their content. No time, path or computer name is in them.
- Git gives every computer the same line endings (`.gitattributes`).

The compressed files (`.br`) depend on the Brotli in Node.js. With another major version of Node.js they may differ while the scripts are the same.

## Do it yourself

With Node.js 24, Git and the `web.sha256` of a [checked](ARTIFACT_VERIFICATION.md) release:

```sh
git clone --branch v<version> https://github.com/KRISHsahare/e2ee-chat
cd e2ee-chat
npm ci
npm run build --workspaces
node scripts/release.ts verify apps/web/dist <path to web.sha256>
```

It says `All files are as in the list`, or names every file that was changed, is missing, or was added. Please report a difference as an issue, with your system and `node --version`.
