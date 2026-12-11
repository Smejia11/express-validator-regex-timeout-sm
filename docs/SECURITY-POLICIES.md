# Security policies

The policies the project follows for secrets, dependency analysis (SCA), static analysis (SAST) and
vulnerabilities that do not affect the package (VEX). [SECURITY-PRACTICES.md](SECURITY-PRACTICES.md)
describes the controls; this document sets the rules and thresholds those controls enforce.

## 1. Secrets and credentials

**Storage.**

- The project needs no long-lived secrets. npm publishing uses trusted publishing (OIDC): the
  `Release` workflow gets a short-lived token for each run, and the npm package disallows tokens.
  The workflows use only the `GITHUB_TOKEN` that GitHub Actions creates for each job.
- Secrets are never committed. GitHub secret scanning and push protection block pushes that
  contain known secret formats; `.gitignore` excludes local environment files.
- If a secret ever becomes necessary, it is stored as a GitHub **environment** secret (not a
  repository secret), in an environment with required reviewers, and only the job that needs it
  references that environment.

**Access.**

- Only the maintainers listed in [GOVERNANCE.md](../GOVERNANCE.md) can create or read repository
  and environment secrets, and their GitHub and npm accounts use two-factor authentication.
- Workflows that run code from pull requests never receive secrets: there is no
  `pull_request_target` or `workflow_run`, every workflow starts from `permissions: contents: read`,
  and `actions/checkout` uses `persist-credentials: false`.
- Secrets are never printed in logs, issues, pull requests or commit messages, and are never given
  to AI agents (see "Sandbox and logging" in [AGENTS.md](../AGENTS.md)).

**Rotation.**

- Any secret that is added must have the shortest expiration the service allows, no longer than 90
  days, and is rotated before it expires.
- Secrets are rotated immediately when a maintainer leaves, when a person's access is removed, or
  when a leak is suspected.
- **If a secret leaks:** revoke it at once, issue a new one, check the service's audit log for use
  of the old one, and, if a published version could be affected, follow
  [RELEASING.md](RELEASING.md#if-something-goes-wrong) and publish a security advisory.

## 2. Dependencies (SCA): vulnerabilities and licenses

The published package has zero runtime dependencies. The policy covers the development
dependencies in `package.json`/`package-lock.json` and the GitHub Actions used by the workflows.

**Automatic evaluation of every change.** Every pull request to `main` must pass these required
checks before it can be merged:

| Check | Blocks |
|---|---|
| `Dependency review` (`.github/workflows/dependency-review.yml`) | New or updated dependencies with a known vulnerability of **moderate** severity or higher, and dependencies whose license is not in the allowlist below. |
| `npm run check:deps`, in the `Lint, types, coverage and Express integration` job | Packages not approved in `.github/allowed-dependencies.json` (malicious, hallucinated or look-alike names), lockfile entries outside `registry.npmjs.org` or without a sha512 hash, and versions that are aliases, git, URLs or local paths. |
| `npm audit signatures`, in the same job | Packages whose registry signatures or provenance attestations do not verify. |

**License allowlist.** MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, BlueOak-1.0.0, 0BSD and
CC0-1.0: permissive licenses compatible with the project's MIT license. Any other license needs an
explicit decision in an issue before the dependency is added.

**Remediation thresholds** for findings in dependencies already in use (Dependabot alerts):

| Severity | Deadline |
|---|---|
| Malicious package | Remove at once, before any other work. |
| Critical or high | Fix within 14 days. |
| Moderate | Fix within 30 days. |
| Low | Fix with the next routine update, or dismiss with a written reason. |

A finding can only be suppressed when the vulnerable code is not reachable by the package or its
tests in a way that matters (for example, a development tool that never processes untrusted
input). The suppression is declared as a `not_affected` statement in the VEX document (section 4)
and, for Dependency review, as an `allow-ghsas` entry that references it.

**Before a release.** A version is not published while there is an open Dependabot alert or a
Dependency review finding above the thresholds that has not been fixed or declared in the VEX
document. This is step 1 of "Publishing a version" in [RELEASING.md](RELEASING.md).

## 3. Static analysis (SAST)

CodeQL analyzes the JavaScript/TypeScript code and the GitHub Actions workflows with the
`security-extended` query suite on every push and pull request to `main` and weekly
(`.github/workflows/codeql.yml`). Both `Analyze` jobs are required status checks of the `main`
ruleset, and the ruleset's *Require code scanning results* rule (tool CodeQL, security alerts
"High or higher", alerts "Errors") blocks merging a pull request that introduces an alert at or
above the "must fix before merging" level below (maintainer checklist in
[SECURITY-PRACTICES.md](SECURITY-PRACTICES.md#6-maintainer-checklist-settings-outside-the-repository)).

| CodeQL result | Policy |
|---|---|
| Security severity **critical** or **high**, or any alert of level *error* | Must be fixed before merging; blocked automatically. |
| Security severity **medium** | Fix before the next release. |
| Security severity **low**, or level *warning*/*note* | Triage within 30 days: fix, or dismiss with a written reason. |

An alert may be dismissed as a *false positive* or *used in tests* only with a comment that
explains why it is not exploitable; dismissing it as *won't fix* needs an issue that records the
decision. OpenSSF Scorecard results are uploaded to code scanning too; they are tracked as open
items in [THREAT-MODEL.md](THREAT-MODEL.md#9-open-items) rather than as code defects.

**Before a release.** A version is not published while there is an open CodeQL alert of medium
severity or higher on `main`.

## 4. Vulnerabilities that do not affect the package (VEX)

When a vulnerability is reported against a dependency, a GitHub Action, Node.js or this package
and the maintainer determines that it does **not** affect the package, it is recorded in the
[OpenVEX](https://openvex.dev/) document [`docs/vex.openvex.json`](vex.openvex.json):

- one statement per vulnerability (CVE or GHSA identifier), with status `not_affected` and an
  OpenVEX justification (for example `vulnerable_code_not_in_execute_path`), plus an
  `impact_statement` explaining why;
- the document's `version` and `timestamp` are updated in the same pull request;
- vulnerabilities that do affect the package are handled through SECURITY.md and published as
  GitHub Security Advisories, not in the VEX document.

The document is in the repository, so every release tag carries the VEX statements that were
current when it was published.
