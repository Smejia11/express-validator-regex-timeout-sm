# Security Policy

This package exists to make input validation safer, so security reports are very welcome.

## Supported versions

| Version | Supported |
|---|---|
| 1.x (latest minor) | ✅ |
| < 1.0 | ❌ |

**Scope of support.** Only the latest minor version of the latest major line (today 1.x) receives
fixes: bug fixes and security fixes are released as a new patch or minor version of that line, and
users upgrade within the major version to get them, which SemVer keeps backwards compatible.

**Duration and end of security updates.**

- An older minor or patch version stops receiving security updates as soon as a newer minor or
  patch version of the same major line is published.
- When a new major version is published, the previous major line keeps receiving fixes for
  critical and high severity vulnerabilities for **6 months**, and stops receiving any update after
  that. The end date is announced in the release notes of the new major version and in this table.
- A version that is no longer supported and has a known vulnerability is deprecated on npm with a
  message that names the fixed version (see [RELEASING.md](docs/RELEASING.md#if-something-goes-wrong)).

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions or pull
requests.**

Report them privately through GitHub's private vulnerability reporting:
<https://github.com/Smejia11/express-validator-regex-timeout-sm/security/advisories/new>

A report must include:

- the affected version(s) and the Node.js version;
- a description of the issue and its impact;
- **evidence**: a sample input that demonstrates the vulnerability, with the pattern and options
  it needs, so the problem can be reproduced. Reports without a reproducible example may be
  closed without further evaluation;
- the **file names and line numbers** of the code involved (for example `lib/validators.js:136`),
  since the source code is public;
- if possible, a proposed fix. It may not be used as is, but it helps to understand what you
  believe the problem is.

### Reports found or written with AI tools

AI tools are welcome for finding issues, but **a person must review and confirm the report before
it is sent**: check that the sample input really reproduces the problem and that the file names
and line numbers exist. Unreviewed AI-generated reports may be closed without evaluation.

### Avoid duplicates

Before reporting, check the
[published security advisories](https://github.com/Smejia11/express-validator-regex-timeout-sm/security/advisories).
If you know that other people are reporting the same issue, please coordinate with them and send
one report.

These requirements follow the guidance for maintainers in the Linux Foundation secure software
development course that this project applies (see [SECURITY-PRACTICES.md](docs/SECURITY-PRACTICES.md)).

## What to expect

- **Acknowledgement** within 7 days.
- **Initial assessment** (confirmed or not, severity) within 14 days.
- **Fix**: we aim to release a fix within 30 days for critical/high severity issues and within
  60 days for the rest. Publicly known vulnerabilities are prioritised.
- **Disclosure**: once a fix is available we publish a GitHub Security Advisory (requesting a CVE
  when appropriate) and credit the reporter, unless they prefer to stay anonymous.

Please give us a reasonable time to release a fix before any public disclosure.

## Scope

In scope, for example:

- a way to make a validator block the event loop for (much) longer than `timeoutMs`, or to make
  `regexTimeoutAsync()` block it at all;
- a value accepted when it should be rejected (bypass of the type check, `maxLength` or the
  full-match wrapping);
- input data leaking into error messages or hook information;
- a crash of the host process caused by input data;
- problems in the published package or in the release pipeline (supply chain).

Out of scope:

- patterns supplied by an attacker: patterns must be written by developers (see
  "Security model and limitations" in the README);
- denial of service that only consumes the resources allowed by the documented limits
  (`timeoutMs`, pool `size`, `maxQueue`, `maxWaitMs`).

The full threat model, including the reasons for each out-of-scope item, is in
[docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

## Verifying releases

Starting with 1.0.1, releases are published from GitHub Actions with npm provenance, and the
release workflow fails if the registry does not record the attestation. Version 1.0.0 was
published from a developer machine and has **no** provenance attestation.

You can verify the registry signatures and provenance attestations of your installed
dependencies with:

```sh
npm audit signatures
```

### Verifying who published a release

A genuine release is published by the `Release` workflow of this repository, never by a person
from their machine. To check the identity behind a version (1.0.1 or later):

1. Read the provenance attestation:

   ```sh
   npm view express-validator-regex-timeout-sm@<version> dist.attestations --json
   ```

   or open the **Provenance** section of the version on npmjs.com.
2. Check that it names the source repository `github.com/Smejia11/express-validator-regex-timeout-sm`,
   the workflow `.github/workflows/release.yml`, the tag `v<version>` and a commit on `main`.
3. Open the linked GitHub Actions run: it must be a run of the `Release` workflow for that tag,
   approved in the `Npm` environment by a maintainer listed in [GOVERNANCE.md](GOVERNANCE.md).

A version without an attestation, or whose attestation names another repository or workflow, was
not published by this project's release process; please report it as described above.

Each GitHub release also has a CycloneDX SBOM attached
(`express-validator-regex-timeout-sm-<version>.cdx.json`) that lists the package and its
dependencies.
