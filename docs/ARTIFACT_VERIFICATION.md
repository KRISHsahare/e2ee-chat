# Checking a release before you run it

For whoever runs a server. **Check first, then start.** If one step fails, do not use the release, and [report it](../SECURITY.md).

> No signed release exists yet. 1.0.0 has no signature. The commands below are the same that the workflow runs before it makes a draft, but they have not met a real signature yet.

You need [GitHub CLI](https://cli.github.com/) (`gh auth login`), Docker, and for the second way [cosign](https://docs.sigstore.dev/cosign/). The commands are for Linux, macOS or Git Bash.

```sh
TAG=v2.0.0-rc.1
REPO=KRISHsahare/e2ee-chat
SIGNER=https://github.com/$REPO/.github/workflows/release.yml@refs/tags/$TAG
```

## 1. The files

```sh
gh release download "$TAG" --repo "$REPO" --dir release
cd release
gh attestation verify SHA256SUMS --repo "$REPO" --cert-identity "$SIGNER" \
  --source-ref "refs/tags/$TAG" --deny-self-hosted-runners
sha256sum --check SHA256SUMS
```

The first check says who made the list, the second that the files are those on it. **The second alone proves nothing:** whoever changes a file can change the list too.

## 2. The image

```sh
IMAGE=$(cat image-digest.txt)
gh attestation verify "oci://$IMAGE" --repo "$REPO" --cert-identity "$SIGNER" \
  --source-ref "refs/tags/$TAG" --deny-self-hosted-runners
```

Or with cosign, without GitHub's own service:

```sh
cosign verify "$IMAGE" --certificate-identity "$SIGNER" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## 3. Start exactly that image

In the folder of the repository, at the same tag:

```sh
export IMAGE_DIGEST=${IMAGE#*@}
docker compose -f compose.yaml -f compose.release.yaml up --no-build -d --wait
```

Never use only a tag such as `:2.0.0`. It can point to another image tomorrow. A digest cannot. Put `IMAGE_DIGEST` in `.env`, so that it stays.

## 4. If you want to know more

**Is the page in the image the one from the list?**

```sh
docker run --rm -i --workdir /app/apps/web/dist "$IMAGE" sha256sum -c - < web.sha256
```

**Does a running server send that page to me?**

```sh
SITE=http://localhost:3001
while read -r hash file; do
  curl --silent "$SITE/$file" | sha256sum | grep -q "^$hash" || echo "different: $file"
done < web.sha256
```

It names nothing if all is well, or only `sw.js` with `OFFLINE_PAGES=off`. A bad server could send you the right page and someone else a wrong one, so this cannot clear a server that you do not trust.

**Does the code give this page?** [Build it yourself](REPRODUCIBLE_BUILDS.md#do-it-yourself).

**A known vulnerability?** Read `image.spdx.json` with a scanner such as Grype.

## Whom you trust

| If the checks pass, you know                                | You still trust                                                                    |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| The files and the image come from `release.yml` at that tag | GitHub, which ran it and vouches for it, and Sigstore, which wrote the certificate |
| Nobody changed them on the way                              | `gh`, `cosign` and Docker on your computer                                         |
| Which code they were built from                             | The owner's GitHub account. Whoever has it can make a release that passes          |
| Which packages are inside                                   | The makers of those packages, of Alpine and of Node.js                             |

**A valid signature does not mean that AEGIS is secure.** Nobody independent has reviewed it. And it is for you, who runs the server: the people who open your page have to trust you ([threat model](THREAT_MODEL.md#known-weaknesses)).
