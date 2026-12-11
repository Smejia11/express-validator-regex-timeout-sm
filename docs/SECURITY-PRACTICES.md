# Security practices

This document explains how the project applies the secure-development practices recommended by the
[Open Source Security Foundation (OpenSSF)](https://openssf.org/), a Linux Foundation project, and
taught in the free Linux Foundation course
[Developing Secure Software (LFD121)](https://training.linuxfoundation.org/training/developing-secure-software-lfd121/).

It has four parts: what the **code** does, how the **supply chain** and **CI/CD** are protected,
how the project maps to the **OpenSSF Best Practices badge** and **OpenSSF Scorecard**, and a
**checklist of repository settings** that the maintainer must enable on GitHub and npm (they cannot
be stored in the repository). The rules and thresholds these controls enforce (secrets, SCA, SAST,
VEX) are in [SECURITY-POLICIES.md](SECURITY-POLICIES.md); who has access to what is in
[GOVERNANCE.md](../GOVERNANCE.md); the argument that the security requirements are met is in
[ASSURANCE-CASE.md](ASSURANCE-CASE.md).

## 1. Secure design in the code

| Practice (LFD121 / Saltzer & Schroeder) | How it is applied |
|---|---|
| Input validation with allowlists | Only strings are evaluated; length is checked before the regex; the whole value must match (`^(?:…)$`). |
| Fail-safe defaults | `timeoutMs: 50`, `maxLength: 1000`, `fullMatch: true`; secure behaviour does not depend on remembering an option. |
| Fail closed | Timeouts, full queues, queue timeouts, closed pools and worker or engine failures all *reject* the value. |
| Startup checks / fail fast | Patterns are compiled and every option is validated when a validator is created; unknown options, the stateful `g`/`y` flags and `m` with full match are rejected. |
| Least privilege | Workers start with an empty environment (`env: {}`), no CLI arguments or inherited `execArgv`, and memory/stack `resourceLimits`. The `node:vm` context has a null prototype and code generation from strings disabled. |
| Economy of mechanism | Small code base, zero runtime dependencies, no build step: the published code is the reviewed code. |
| Complete mediation | Every value goes through the same checks, in the same order, in both the sync and async validators. |
| Least common mechanism | Applications can give exposed endpoints a dedicated worker pool, so an attack on one endpoint does not slow down the others. |
| Avoid TOCTOU | Options objects are read exactly once into private copies (getters cannot change values after validation). |
| Availability (DoS) | Time limit per evaluation; bounded parallelism (`size`), bounded queue (`maxQueue`) and bounded waiting (`maxWaitMs`); idle workers never keep the process alive. |
| No information leakage | Error messages are generic and configurable; they never contain the input or the pattern. Hooks receive the input length, never the input; the request-derived `path` and `location` are escaped (control, format, line-separator characters and lone surrogates) and length-capped before reaching them; the docs warn not to log the raw `meta` argument. The library never writes to the console. |
| Robust error handling | Monitoring hooks cannot break validation: sync throws and async rejections are caught and reported once as a process warning (no log flooding, no unhandled rejections). |
| Defense in depth | The worker re-validates every message it receives and refuses stateful flags, even though only the pool talks to it. |
| Dangerous constructs avoided | No `eval`, `new Function` or dynamic code (enforced by ESLint). Patterns must come from developers, never from users (documented). |
| Safe module design | `import` and `require` share one implementation (no dual-package hazard), and the `exports` map hides internal files. |

## 2. Supply chain

| Practice | How it is applied |
|---|---|
| Minimal dependencies | Zero runtime dependencies (checked by a test). Development dependencies: `eslint`, `express`, `express-validator`, `fast-check`, `joi`, `typescript`. |
| Approved dependencies only | Every package in `devDependencies` and `peerDependencies` must be listed, with its repository and reason, in `.github/allowed-dependencies.json` after the maintainer checks it on npmjs.com; this guards against names that do not exist or imitate real packages (hallucinated by AI tools, typosquatting). `npm run check:deps` enforces it, and also requires every `package-lock.json` entry to come from `registry.npmjs.org` with a sha512 hash and every version to be a registry range (no aliases, git, URLs or local paths). CI and the release workflow run it before `npm ci`. Following the OpenSSF *Security-Focused Guide for AI Code Assistant Instructions* ("Do not add dependencies that may be malicious or hallucinated"). |
| No install scripts | The package defines none (checked by a test), and `.npmrc` sets `ignore-scripts=true` so dependencies cannot run scripts during development or CI. |
| Reproducible installs | `package-lock.json` is committed and CI uses `npm ci` (OpenSSF npm Best Practices Guide). |
| Only intended files are published | The `files` allowlist in `package.json`, checked by a test that runs `npm pack --dry-run`. |
| Registry signatures | CI runs `npm audit signatures` after installing development dependencies. |
| Automated updates | Dependabot for npm and GitHub Actions (weekly, grouped). |
| Dependency review | Pull requests that add vulnerable dependencies (moderate severity or higher) or dependencies with a license outside the allowlist are blocked by `dependency-review-action`, which also shows the OpenSSF Scorecard of each changed package and warns below 3. Thresholds and suppressions: [SECURITY-POLICIES.md](SECURITY-POLICIES.md#2-dependencies-sca-vulnerabilities-and-licenses). |
| SBOM | Every GitHub release has a CycloneDX SBOM attached, generated by `npm sbom` in the `Release` workflow. |
| VEX | Vulnerabilities that do not affect the package are declared in the OpenVEX document [`vex.openvex.json`](vex.openvex.json). |
| Signed provenance | From 1.0.1, releases are published from GitHub Actions with [npm provenance](https://docs.npmjs.com/generating-provenance-statements) (a signed SLSA attestation linking the package to this repository and workflow), and the workflow checks that the registry recorded it. 1.0.0 was published manually and has no attestation. |
| No long-lived publish tokens | The release workflow is ready for [npm trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC), which removes the need for an npm token. |

## 3. CI/CD hardening

| Practice | How it is applied |
|---|---|
| Actions pinned by commit SHA | Every third-party action is referenced by its full commit SHA (with the version in a comment); Dependabot keeps them up to date. |
| Least-privilege tokens | Every workflow sets `permissions: contents: read` at the top; jobs only add what they need (`security-events: write` for SARIF uploads, `id-token: write` for publishing). |
| No credential persistence | `actions/checkout` uses `persist-credentials: false`. |
| No dangerous triggers | No `pull_request_target` or `workflow_run`; untrusted code never runs with secrets. |
| Bounded jobs | `timeout-minutes` on every job and `concurrency` to cancel outdated runs. |
| Protected releases | The publish job runs only for published GitHub releases, checks that the tag matches `package.json`, runs the tests first and uses the `Npm` environment (which can require manual approval). |
| Static analysis (SAST) | CodeQL with the `security-extended` query suite on every push, pull request and weekly. Thresholds: [SECURITY-POLICIES.md](SECURITY-POLICIES.md#3-static-analysis-sast). |
| AI review of every pull request | CodeRabbit (GitHub App) reviews each pull request that is not a draft (`auto_review.drafts: false`) with path instructions from `.coderabbit.yaml` (secure defaults, no input in errors or hooks, pinned actions, approved dependencies). Advisory only: not a required check, and its comments are verified before acting on them (T28). |
| Security health metrics | OpenSSF Scorecard runs weekly and on pushes to `main`; results are published (badge) and uploaded to code scanning. |

## 4. Verification

- **Unit tests** for every option, error path and limit, including timeouts, queue limits,
  pool closing and the process lifecycle (idle workers must not keep the process alive).
- **Fault-injection tests** with a fake `Worker`: workers that cannot be created, crash at
  start-up, exit while busy, never come online or send malformed replies. Every case must fail
  closed and the pool must recover. They also check the least-privilege worker options.
- **Differential tests**: thousands of seeded random inputs check that the protected evaluation
  gives exactly the same result as the native engine, in sync and async modes.
- **Property-based fuzz tests** (`test/fuzz/`, [fast-check](https://fast-check.dev/)) run in CI
  on every pull request and before every release, and weekly with 50 times more cases
  (`.github/workflows/fuzz.yml`; Scorecard: Fuzzing). Each property names the threat it covers:
  - same result as the native engine for generated patterns, with half of the inputs generated
    to match the pattern so both outcomes are exercised (T11);
  - any non-string value, including values whose coercion would match (`['x']`, boxed strings,
    objects with `toString`, `Buffer`), rejected with `ERR_VALUE_NOT_STRING`; values over
    `maxLength` rejected before any regex runs, and values exactly at the limit accepted (T7);
  - 10 families of catastrophic patterns cut off within `timeoutMs` plus a margin, the event
    loop kept running in async mode, and timeouts never affecting concurrent evaluations (T1);
  - errors and hook information never containing the input (T15, T16);
  - random options building a validator or throwing `TypeError`/`RangeError`/`SyntaxError`,
    options read once through getters with later changes ignored, and options inherited from a
    polluted `Object.prototype` ignored (T10);
  - `meta.path`/`meta.location` escaped, recoverable, capped and injective in both `onTimeout`
    and `onUnavailable`, so a literal `\u000a` sent by a client cannot pass for an escaped newline (T17).

  The suite was checked against deliberately broken copies of the library (type coercion,
  off-by-one on `maxLength`, options read through the prototype, unescaped backslashes):
  each one made a property fail.
- **Integration tests** with a real HTTP server (no dependencies), with Express + express-validator,
  with Joi (the README recipe, which a test keeps identical to the tested code), and against the
  published entry points (`require` and `import` by package name).
- **Type tests** for both entry points with `tsc --strict`.
- **Package tests**: published files, no install scripts, no runtime dependencies.
- **CI matrix**: Node.js 20, 22, 24 and 26 on Linux, plus Node.js 24 on macOS and Windows.

## 5. OpenSSF Best Practices badge ("passing" level)

[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/17459/badge)](https://www.bestpractices.dev/projects/17459)

The [OpenSSF Best Practices badge](https://www.bestpractices.dev/) is a self-certification. This
table shows where each group of criteria is met, to make filling in the questionnaire easy.

| Criteria | Where |
|---|---|
| Basics: description, how to obtain, contribute, license (FLOSS), documentation | [README](../README.md), [CONTRIBUTING](../CONTRIBUTING.md), [LICENSE](../LICENSE) (MIT) |
| Change control: public version control, unique version numbers, SemVer, release notes | GitHub repository, `package.json` version, [CHANGELOG](../CHANGELOG.md) |
| Reporting: bug-reporting process, vulnerability-reporting process, response times | GitHub issues, [SECURITY.md](../SECURITY.md) |
| Quality: working build, automated test suite, tests for new functionality, warning flags | `npm test`, CI workflow, rule 2 of CONTRIBUTING, ESLint |
| Security: secure development knowledge, good cryptographic practices (N/A: no cryptography), secured delivery, publicly known vulnerabilities fixed | This document, npm over HTTPS with provenance (from 1.0.1), SECURITY.md timelines |
| Analysis: static code analysis, dynamic analysis | CodeQL; the test suite exercises timeouts and malicious inputs |

The project is registered as [project 17459](https://www.bestpractices.dev/projects/17459) and
reached 100% of the "passing" criteria on 2026-12-08. When a change affects a criterion (for
example the test policy, the reporting process or the release process), update the answers there.

### OpenSSF Baseline

[![OpenSSF Baseline](https://www.bestpractices.dev/projects/17459/baseline)](https://www.bestpractices.dev/projects/17459/baseline-2)

The same project also answers the [Open Source Project Security Baseline](https://baseline.openssf.org/)
(OSPS Baseline) levels 1 to 3. As of 2026-12-11 every level 1 control is met; the only unmet
controls are OSPS-LE-01.01 at level 2 (a Developer Certificate of Origin sign-off on every commit:
the DCO GitHub App is installed, and the control is met once its check is required in the `main`
ruleset, see section 6) and OSPS-QA-07.01 at level 3 (a non-author approval before merging, which needs a
second maintainer, see T24 in [THREAT-MODEL.md](THREAT-MODEL.md)). The policies that the level 2
and 3 controls ask for are in [SECURITY-POLICIES.md](SECURITY-POLICIES.md) and
[GOVERNANCE.md](../GOVERNANCE.md).

## 6. Maintainer checklist (settings outside the repository)

These settings live on GitHub or npm and must be enabled by the maintainer:

- [x] **Two-factor authentication** on the GitHub and npm accounts (confirmed 2026-12-08).
- [x] **Private vulnerability reporting** enabled in the repository's security settings (used by SECURITY.md).
- [x] **Dependency graph** enabled (the *Dependency review* workflow needs it), plus
      **Dependabot alerts** and **Dependabot security updates**.
- [x] **Secret scanning** and **push protection** enabled (Secret Protection, confirmed 2026-12-08).
- [x] **Branch ruleset for `main`**: require a pull request, require the CI status checks to pass,
      block force pushes and deletions (Scorecard: Branch-Protection). Required approvals stay at 0
      while there is a single maintainer, who cannot approve their own pull requests; raise it to 1
      when a second maintainer joins (Scorecard: Code-Review). Optionally require signed commits.
- [x] **Environment `Npm`** (Settings → Environments) with required reviewers, so every
      publication needs a manual approval.
- [x] **npm trusted publisher** for this package: GitHub Actions, repository
      `Smejia11/express-validator-regex-timeout-sm`, workflow `release.yml`, environment `Npm`.
      Then, in the package settings on npmjs.com, require two-factor authentication and disallow
      tokens. See [RELEASING.md](RELEASING.md).
- [x] **Sign-off on web-based commits** required (Settings → General → Commits; enabled
      2026-12-10). It does not add a sign-off to squash merges (the 1.0.8 merge commit has none).
- [x] **DCO GitHub App** installed on the repository (2026-12-11): it checks that every commit of
      a pull request carries a `Signed-off-by:` line (CONTRIBUTING.md).
- [ ] **DCO as a required check**: add the `DCO` status check to the `main` ruleset, so pull
      requests with commits that are not signed off cannot be merged (OSPS-LE-01.01).
- [ ] **Code scanning merge protection**: in the `main` ruleset, add *Require code scanning
      results* with tool **CodeQL**, security alerts **High or higher** and alerts **Errors**, so
      CodeQL alerts at those levels block merging ([SECURITY-POLICIES.md](SECURITY-POLICIES.md#3-static-analysis-sast)).
- [ ] **No repository or environment secrets**: Settings → Secrets and variables → Actions lists no
      secrets, as [SECURITY-POLICIES.md](SECURITY-POLICIES.md#1-secrets-and-credentials) expects.
- [ ] **Default workflow permissions** read-only: Settings → Actions → General → Workflow
      permissions → *Read repository contents and packages permissions*.
- [x] **OpenSSF Best Practices badge** (section 5).
- [x] Commit `package-lock.json` (run `npm install` once) so CI can run lint, type tests,
      the Express integration tests and `npm audit signatures`.

## References

- OpenSSF, [Concise Guide for Developing More Secure Software](https://best.openssf.org/Concise-Guide-for-Developing-More-Secure-Software)
- OpenSSF, [Correctly Using Regular Expressions for Secure Input Validation](https://best.openssf.org/Correctly-Using-Regular-Expressions)
- OpenSSF, [npm Best Practices Guide](https://github.com/ossf/package-manager-best-practices/blob/main/published/npm.md)
- OpenSSF, [Scorecard](https://github.com/ossf/scorecard) and [Best Practices badge](https://www.bestpractices.dev/)
- Linux Foundation, [Developing Secure Software (LFD121)](https://training.linuxfoundation.org/training/developing-secure-software-lfd121/)
- MITRE, [CWE-1333: Inefficient Regular Expression Complexity](https://cwe.mitre.org/data/definitions/1333.html)
- npm, [Trusted publishing](https://docs.npmjs.com/trusted-publishers) and [provenance](https://docs.npmjs.com/generating-provenance-statements)
