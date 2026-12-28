# What is inside: packages and licences

An SBOM (software bill of materials) lists everything a release contains. With it, you can look up whether a newly found vulnerability concerns you. It does not say that the parts are safe.

## The lists

Each release has three. They are made new each time, so they are not kept in the repository.

| File                | Contents                                      | Made by                                                          | Format        |
| ------------------- | --------------------------------------------- | ---------------------------------------------------------------- | ------------- |
| `packages.cdx.json` | npm packages in the page and on the server    | `npm sbom`, from `package-lock.json`                             | CycloneDX 1.5 |
| `image.spdx.json`   | Everything in the image: Alpine, Node.js, npm | [Syft](https://github.com/anchore/syft), from the finished image | SPDX          |
| `packages.csv`      | All npm packages with licence and use         | [`scripts/release.ts`](../scripts/release.ts)                    | A plain table |

Make the first and the last with `npm run release:prepare`. They are then in `release/`. `packages.cdx.json` has a random number and the time in it, so two of them always differ.

**The SBOM of the image has not been made yet.** The first run of the workflow does it, and signs it together with the image.

## Packages on 27 December 2026

| Use     | Packages | Meaning                                                     |
| ------- | -------- | ----------------------------------------------------------- |
| shipped | 72       | In the page, or on the server                               |
| build   | 233      | Only for building and testing. Not in the image or the page |

In the page are five: `idb`, `react`, `react-dom`, `scheduler` and `uqr`. No package does cryptography. That comes from the browser and Node.js.

## Licences

| Licence         | shipped | build  |
| --------------- | ------- | ------ |
| MIT             | 66      | 173    |
| ISC             | 5       | 14     |
| BSD-3-Clause    | 1       | 2      |
| Apache-2.0      |         | 21     |
| MPL-2.0         |         | 14     |
| BSD-2-Clause    |         | 5      |
| BlueOak-1.0.0   |         | 2      |
| CC-BY-4.0, 0BSD |         | 1 each |

- AEGIS itself has the [MIT licence](../LICENSE).
- **A shipped package with another licence, or none, stops the release** until someone has looked at it. The allowed ones are in `scripts/release.ts`.
- These licences ask that their text goes along. The page has it at `/licenses.md`, and the server's packages keep their own files. **Before 2.0 it was missing for the page.**
- Licences are what each package says about itself. Alpine and Node.js have their own, listed in `image.spdx.json`. This is a list, not legal advice.

## One risk

Our own packages have names such as `@e2ee-chat/crypto`, and nobody has registered `@e2ee-chat` on npm. With a wrong version number, npm looks there. A stranger could have put something under that name. `npm ci` uses the lock file and is not
affected, and the release stops if the lock file names such a package. Registering the name would close this for good.
