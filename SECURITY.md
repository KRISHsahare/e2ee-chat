# Security policy

**This is an educational project and has not been audited. Do not use it for real secrets.**

## Reporting a vulnerability

Please report it privately, not in a public issue:
[open a private report](../../security/advisories/new).

Describe what an attacker can do, and how to reproduce it. A failing test is ideal. This is a hobby project, so
there is no guaranteed response time and no reward.

Only the newest version on the `main` branch is supported.

## What was done so far

The authors reviewed and attacked their own code, and wrote down what is [still open](docs/THREAT_MODEL.md#known-weaknesses). Tests check the published
vectors of the building blocks, and a second implementation written from the documents. **Nobody independent has reviewed the protocol or the code**, so none of this is a
certificate. For somebody who wants to, there is a [package](docs/EXTERNAL_SECURITY_REVIEW_PACKAGE.md), and a list of [open findings](docs/OPEN_SECURITY_FINDINGS.md).

## What counts

Please report anything that breaks a promise in the [threat model](docs/THREAT_MODEL.md), such as:

- The server, or someone who copies its database, can read a message
- A changed, repeated or forged message is accepted
- Keys change without a warning, or messages are sent before the new keys are accepted
- Text in a message runs as code

The threat model also lists [known weaknesses](docs/THREAT_MODEL.md#known-weaknesses) and what is out of scope, such as
visible metadata. Those do not need a report, but ideas for fixing them are welcome as public issues.
