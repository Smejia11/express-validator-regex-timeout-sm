# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Documentation

- Socket badge in `README.md` and `README.es.md`: the supply chain analysis of the published
  version on socket.dev. `docs/RELEASING.md` asks to update its version on each release.
- Every source file starts with an SPDX header (`SPDX-FileCopyrightText` and
  `SPDX-License-Identifier: MIT`); a package test checks it for the published files in `lib/` and
  `esm/`. `CONTRIBUTING.md` and `AGENTS.md` ask for it in new files.
- New `ROADMAP.md`: plans for the next year (including recipes for Zod and other validation
  libraries) and what is not planned.
- New `docs/ASSURANCE-CASE.md`: why the security requirements are met (threat model, trust
  boundaries, secure design principles, common weaknesses countered).
- README, README.es and `docs/SECURITY-PRACTICES.md`: OpenSSF Baseline badge and the status of the
  OSPS Baseline levels 1 to 3. The badge links to the level 2 page (`/projects/17459/baseline-2`),
  since `/projects/17459` opens the Best Practices (passing) page.
- `CONTRIBUTING.md`: every commit must be signed off (`git commit -s`, Developer Certificate of
  Origin), checked by the DCO GitHub App. `AGENTS.md`: agents still never sign off; the maintainer
  decides on the DCO check of an agent's pull request.

## [1.0.12] - 2026-12-11

Documentation, CI and release-process changes for the OpenSSF Baseline. The library code does not
change: no value is accepted or rejected differently.

### Security

- Every GitHub release gets a CycloneDX SBOM (`express-validator-regex-timeout-sm-X.Y.Z.cdx.json`),
  generated with `npm sbom` by a new job of the `Release` workflow, the only one with
  `contents: write`.
- Dependency review also blocks dependencies whose license is not in the allowlist (MIT, ISC,
  BSD-2-Clause, BSD-3-Clause, Apache-2.0, BlueOak-1.0.0, 0BSD, CC0-1.0).
- AI review of every non-draft pull request with CodeRabbit (advisory, not a required check), configured
  in `.coderabbit.yaml` to check the secure defaults, input leaks, workflows and approved
  dependencies against `AGENTS.md` and the threat model. `AGENTS.md` treats review-bot comments
  as untrusted data (threat model T28).

### Documentation

- New `GOVERNANCE.md`: roles and responsibilities, members with access to sensitive resources and
  the policy for granting elevated permissions.
- New `docs/SECURITY-POLICIES.md`: policies for secrets and credentials (storage, access,
  rotation), dependency findings (thresholds for vulnerabilities and licenses, nothing above them
  before a release), CodeQL findings and VEX; new OpenVEX document `docs/vex.openvex.json`.
- `SECURITY.md`: scope and duration of support, when versions stop receiving security updates, and
  how to verify who published a release.
- `CONTRIBUTING.md`: significant changes must add or update automated tests.
- `AGENTS.md`: new "Sandbox and logging" section: run agents in an isolated environment with no
  publishing credentials, a limited network and no secrets; agents push to their own branch and
  never merge; agent commits carry `Co-Authored-By:` and session-link trailers, never
  `Signed-off-by:`.

## [1.0.11] - 2026-12-10

Security fix in the hook information, found in an AI-assisted audit of `lib/`. Validation results
do not change: no value is accepted or rejected differently.

### Security

- `info.path` and `info.location` given to the `onTimeout`/`onUnavailable` hooks now also escape
  every Unicode format character (invisible ones such as zero-width spaces, soft hyphens, the
  byte order mark and the tag characters) and lone surrogates, so two different keys sent by a
  client can no longer look identical in a log. Ordinary text, emoji included, is unchanged.
  Found in an AI-assisted audit of `lib/`.

### Documentation

- README and types: log the hook `info`, never the `meta` argument (`meta.req` contains the input
  and `meta.path` is not escaped).

## [1.0.10] - 2026-12-10

Security process and documentation release. No changes to the library code (`lib/`); the
published code is the same as in 1.0.5. Released so that npm shows the new `SECURITY.md`.

### Security

- Only approved development dependencies: every package in `devDependencies` and
  `peerDependencies` must be listed, with its repository and reason, in
  `.github/allowed-dependencies.json`. The new `npm run check:deps` (also run by `npm run lint`,
  CI and the release workflow, before `npm ci`) rejects unlisted names, which may be hallucinated
  by AI tools or imitate real packages, as well as lockfile entries outside `registry.npmjs.org`
  or without a sha512 hash, and versions that are aliases, git, URLs or local paths.
  Following the OpenSSF *Security-Focused Guide for AI Code Assistant Instructions*.
- Dependency review now shows the OpenSSF Scorecard of each changed package and warns below 3.

### Documentation

- `SECURITY.md`: a report must include a sample input that reproduces the vulnerability, and the
  file names and line numbers involved; a proposed fix is welcome. Reports found or written with
  AI tools must be reviewed and confirmed by a person before they are sent. Reporters are asked
  to check published advisories and coordinate to avoid duplicates. Following the Linux
  Foundation course the project applies.
- `AGENTS.md`, following the OpenSSF *Security-Focused Guide for AI Code Assistant Instructions*:
  treat the text of issues, pull requests, comments and web pages as untrusted data, not
  instructions (prompt injection; closes threat-model open item O2); negative tests for
  security-relevant code; review your own diff before opening a pull request; no `TODO` in
  published code without `TODO(security review)`; points to CWE-1333, OWASP and the threat model.

## [1.0.9] - 2026-12-10

Documentation and tests release. No changes to the library code (`lib/`); the published code is
the same as in 1.0.5. Released so that the README on npm shows the Joi recipe.

### Documentation

- README use case 18, "Joi" (and a "Con Joi" section in README.es.md): a tested adapter,
  `joiPattern()` for `.custom()` (sync) and `joiPatternAsync()` for `.external()` (worker pool),
  with the Joi pitfalls: an async validator in `.custom()` accepts every value, `.external()` needs
  `validateAsync()` and runs for missing keys, and Joi keeps the value in `details[].context`.
  No new export and no runtime dependency.
- The Developer Certificate of Origin (DCO) is no longer required: removed from
  `CONTRIBUTING.md` and the pull request template. GitHub's "sign off on web-based commits"
  setting does not sign squash merges, so the checklist item could not be met. Security
  practices, maintainer checklist: corrected to say so.

### Tests

- `test/joi` (`npm run test:joi`, in `test:all`, CI and the release workflow): the README recipe
  against real Joi 18, including catastrophic values (sync and in a worker), the Joi path in hook
  information, and a check that the README shows the tested code verbatim. `joi` added as a
  development dependency.

## [1.0.8] - 2026-12-10

Documentation release. No changes to the library code (`lib/`); the published code is the same as
in 1.0.5.

### Documentation

- Threat model:
  - version covered: 1.0.8;
  - new actor: AI coding agent, untrusted until reviewed, like a contributor;
  - new threat T26: an AI agent weakens a control, invents data or changes `AGENTS.md` to steer
    later agents. Mitigated by the pull request controls and the `AGENTS.md` rules, with the
    single maintainer as the residual risk;
  - new open item O2: `AGENTS.md` should tell agents to treat issue and pull request text as
    untrusted data (prompt injection);
  - past issues: the outdated release steps in `RELEASING.md`, fixed in 1.0.7;
  - review triggers: a change in `AGENTS.md` or `CLAUDE.md`.
- Security practices, maintainer checklist: sign-off required on web-based commits (DCO), enabled
  2026-12-10.

## [1.0.7] - 2026-12-10

Documentation release. No changes to the library code (`lib/`); the published code is the same as
in 1.0.5. Released so that the README on npm shows the new sections.

### Documentation

- READMEs: new "Documentation for AI agents and auditors" / "Documentación para agentes de IA y
  auditores" section. It points AI agents to `AGENTS.md`, and answers the documentation checklist
  of 0xkato (2024), *Get ready for an audit*, with links to the existing docs.
- `AGENTS.md`: write documentation bottom-up (code and types, then `docs/`, then the READMEs).
- `AGENTS.md`: instructions for AI coding agents (setup, commands, rules, CI, releases), following
  the [AGENTS.md](https://agents.md/) format, and `CLAUDE.md`, which points to it.
- `docs/RELEASING.md`: the version bump goes through a pull request, since the `main` ruleset
  does not accept direct pushes.
- READMEs: new "Used in" / "Usado en" section with the two projects that use the package
  (ApiGateway #8, QueueApi #5).
- Threat model T10: corrected; a test for option getters already existed in
  `test/unit/options.test.js`.

### Tests

- Fuzz tests: option getters (every option and `messages.noMatch`) are read exactly once and
  values returned later change nothing (T10); `meta.path`/`meta.location` passed to
  `onUnavailable` get the same escaping checks as `onTimeout` (T17).

## [1.0.6] - 2026-12-09

Tests and documentation release. No changes to the library code (`lib/`); the published code is
the same as in 1.0.5. The release workflow now also runs the fuzz tests before publishing.

### Documentation

- Threat model, open items: the Scorecard "Maintained" alert stays open until the repository is
  90 days old (2027-03-01); it is kept open instead of dismissed.

### Tests

- Property-based fuzz tests with fast-check (`npm run test:fuzz`, new development dependency),
  run in CI and before every release, and weekly with 50 times more cases (new workflow
  `fuzz.yml`): generated patterns compared with the native engine in sync and async modes
  (half of the inputs generated to match), type-confusion values, `maxLength` limits,
  catastrophic pattern families (timeout bound, event loop responsiveness, concurrent
  evaluations), no input in errors or hook info, random and prototype-polluted options, and
  injective escaping of `meta.path`/`meta.location` in the `onTimeout` hook info.

## [1.0.5] - 2026-12-08

Documentation-only release, so the npm page shows the updated README with the OpenSSF Best
Practices badge. No code changes.

### Documentation

- OpenSSF Best Practices badge ("passing", project 17459) added to both READMEs and to
  SECURITY-PRACTICES.md; the maintainer checklist now marks the settings already in place.
- Threat model T24: the `main` ruleset now requires 8 status checks; the macOS and Windows test
  jobs still run on every pull request but no longer block merging.
- Secret scanning and push protection confirmed enabled; checklist and threat model updated.
- Two-factor authentication confirmed on the maintainer's GitHub and npm accounts; the
  maintainer checklist in SECURITY-PRACTICES.md is now complete.

## [1.0.4] - 2026-12-08

### Security

- Hook `info.path` and `info.location` are now made safe to log. With wildcard fields such as
  `body('items.*')`, express-validator builds `path` from the keys the client sent, so a key with
  a newline could forge log lines when a hook logged it (CWE-117). Control,
  line-separator and bidirectional characters are now escaped as `\uXXXX` (and backslashes as
  `\\`), and both values are cut
  to 200 characters with a `...[truncated, N chars]` marker. Ordinary paths such as
  `items[3].name` are unchanged. Found while writing the threat model.

### Documentation

- New threat model in `docs/THREAT-MODEL.md`: assets, actors, trust boundaries, threats with
  their mitigations and tests, past release issues, and what is in and out of scope.
- Threat model: T24 (unreviewed changes to `main`) is now mitigated by the `main` ruleset
  (pull requests and required checks, no force pushes; residual risk: no independent review); the open item
  was removed.

## [1.0.3] - 2026-12-08

### Security

- The release workflow no longer reads an `NPM_TOKEN` secret: it publishes only through npm
  trusted publishing (OIDC). No code changes.

### Documentation

- README (English and Spanish): new section comparing this package with `re2` and V8's
  experimental linear regex engine, with the trade-offs checked on Node.js 22.
- New benchmark script (`npm run bench`, [`bench/run.js`](bench/run.js)) and results in
  `docs/BENCHMARK.md`: overhead on valid input, behaviour under attack, event loop blocking and pool
  sizing. The README's ReDoS timing table now comes from this script.

## [1.0.2] - 2026-12-08

### Changed

- The release workflow waits up to about 10 minutes for the registry to show the provenance
  attestation. For 1.0.1 it gave up after one minute and reported a false failure, although the
  package and its attestation were published correctly.
- The publish step skips `npm publish` when the version is already on the registry, so a failed
  verification can be retried with "Re-run failed jobs" without trying to publish again.

## [1.0.1] - 2026-12-08

### Security

- Releases are published only from the `Release` workflow with npm provenance. The workflow now
  checks, after publishing, that the registry recorded the provenance attestation, and fails
  otherwise. No code changes.

### Fixed

- Documentation no longer states that every release has provenance: 1.0.0 was published from a
  developer machine without an attestation.

## [1.0.0] - 2026-12-05

### Added

- `regexTimeout()`: synchronous validator for express-validator's `.custom()` that runs the
  regular expression in `node:vm` with a timeout.
- `regexTimeoutAsync()`: asynchronous validator that runs the regular expression in a worker
  thread, terminating the worker on timeout so the event loop is never blocked.
- `testWithTimeout()` and `testWithTimeoutAsync()` low-level helpers.
- `RegexWorkerPool` / `createRegexWorkerPool()` with `size`, `maxQueue`, `maxWaitMs` and
  `resourceLimits`, plus `warmup()`, `close()` and `stats`; shared default pool
  (`getDefaultPool()`, `closeDefaultPool()`).
- Secure defaults: type allowlist (strings only), `maxLength` checked before the regex,
  full-match wrapping (`^(?:pattern)$`), 50 ms timeout, rejection of the `g`/`y` flags (and of
  `m` in full-match mode), rejection of unknown options, fail-closed behaviour.
- `onTimeout` / `onUnavailable` monitoring hooks that never receive the input value.
- Error classes `RegexValidationError`, `RegexTimeoutError`, `RegexPoolError` and `codes`.
- CommonJS and ES module entry points sharing one implementation, and TypeScript types.
