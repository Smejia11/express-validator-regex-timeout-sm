# Threat model

This document says what the package protects, against whom, where the trust boundaries are, which
threats are mitigated and how, and which threats are deliberately out of scope. It complements
[SECURITY.md](../SECURITY.md) (how to report) and [SECURITY-PRACTICES.md](SECURITY-PRACTICES.md)
(how the project is built).

- **Version covered:** 1.0.12 (`main` at the time of writing; library code last changed in 1.0.11: hook escaping). Review it when a trigger in
  [section 10](#10-when-to-review-this-document) happens.
- **Built from:** the source in `lib/` and `esm/`, the README, SECURITY.md, SECURITY-PRACTICES.md,
  SECURITY-POLICIES.md, GOVERNANCE.md, RELEASING.md, BENCHMARK.md, AGENTS.md, the test suite, the CI workflows and the git history. The public
  history starts on 2026-12-05 with a single import commit, so earlier development history is not
  available. No security advisories have been published and no issues have been reported
  (checked with the GitHub API on 2026-12-10).

## 1. System context

The package is a library, not a service. It runs inside the host application's Node.js process.

```mermaid
flowchart LR
  A[Attacker / any HTTP client] -- "request: body, query, params, headers, cookies" --> APP
  subgraph HOST[Host application process]
    APP[Express + express-validator] -- "value, meta" --> V[regexTimeout / regexTimeoutAsync]
    V -- "checks: type, maxLength" --> V
    V -- "sync" --> VM["node:vm runner (main thread, timeout)"]
    V -- "async: source, flags, input" --> POOL[RegexWorkerPool]
    POOL -- "postMessage" --> W["Worker thread (env {}, resourceLimits)"]
    V -- "info: code, pattern, inputLength, path" --> HOOKS[onTimeout / onUnavailable hooks]
    HOOKS --> LOGS[(Application logs / metrics)]
  end
  DEV[Developer] -- "patterns, options" --> V
  CFG[(Trusted configuration)] -- "patterns" --> V
  subgraph SUPPLY[Supply chain]
    GH[GitHub repo + Actions] -- "OIDC, provenance, manual approval" --> NPM[(npm registry)]
  end
  NPM -- "npm install" --> HOST
```

## 2. Assets

| Asset | Why it matters |
|---|---|
| Availability of the host process (event loop) | One blocked event loop stops every request, timer and health check. This is the asset the package exists to protect. |
| Correctness of validation | A value that should be rejected but is accepted reaches business logic (injection, bad data). |
| Confidentiality of request data | Validated values can contain personal data or secrets; they must not leak through errors, hooks or logs. |
| Integrity of logs | Operators rely on logs written from hook data to detect attacks. |
| Integrity of the published package | Every application that installs the package runs its code with full privileges. |
| Maintainer credentials | GitHub and npm accounts control what gets published. |

## 3. Actors and entry points

| Actor | Trust | Entry points |
|---|---|---|
| Remote client (possibly an attacker) | Untrusted | The `value` passed to a validator (any type, any length up to the host's body limit); `meta.path` and `meta.location` built by express-validator from the request. |
| Application developer | Trusted | Patterns, options, hooks, pool configuration, `testWithTimeout*`, `RegexWorkerPool#test`. |
| Configuration store | Trusted (documented) | Patterns loaded from configuration (README use case 12). |
| Contributor | Untrusted until reviewed | Pull requests (code, workflows, dependencies). |
| AI coding agent | Untrusted until reviewed, like a contributor | Pull requests prepared following [AGENTS.md](../AGENTS.md) (`CLAUDE.md` only points to it). |
| AI review bot (CodeRabbit) | Advisory, untrusted output | Review comments on every pull request that is not a draft (GitHub App, configured in `.coderabbit.yaml`, `auto_review.drafts: false`). It cannot approve a required check or merge. |
| Dependency and action authors | Partially trusted | Development dependencies and GitHub Actions used in CI. |
| Maintainer | Trusted | Merges to `main`, GitHub releases, deployment approval in the `Npm` environment. |

Note: the published package has zero runtime dependencies, so no third-party code runs in the host
process through it.

## 4. Trust boundaries

| # | Boundary | What crosses it | Controls |
|---|---|---|---|
| TB1 | Request → validator | Untrusted value and request-derived `meta` | Type allowlist and `maxLength` before any regex (`checkValue` in `lib/validators.js`). |
| TB2 | Main thread → regex engine | Untrusted input | Time limit: `node:vm` timeout (`lib/sync.js`) or worker termination (`lib/pool.js`). |
| TB3 | Main thread ↔ worker | `{id, source, flags, input}` and `{id, ok, matched/error}` | Both sides validate messages; worker started with `env: {}`, no `argv`/`execArgv`, `resourceLimits`; replies matched by task id. |
| TB4 | Library → application | Errors and hook `info` | Generic messages, input length instead of input; hooks cannot break validation. |
| TB5 | Pull request → `main` | Code, workflows, dependencies | Ruleset `main` requires a pull request and the CI, CodeQL and Dependency review checks; pinned actions, no `pull_request_target`. |
| TB6 | `main` → npm | Package tarball | Release only from `release.yml`, manual approval (`Npm` environment), OIDC trusted publishing, provenance, tag = version check. |

## 5. Assumptions

1. Patterns come from developers or trusted configuration, never from request data.
2. V8 checks for interrupts while a regular expression backtracks, so `node:vm`'s timeout and
   `worker.terminate()` stop a runaway match. The CI matrix (Node.js 20–26) and the timeout tests
   would detect a change in this behaviour.
3. The host application limits the request body size (for example `express.json({ limit })`);
   `maxLength` only applies once the value reaches the validator.
4. The host application applies rate limiting on public endpoints (documented in the README).
5. Maintainer accounts use two-factor authentication.

## 6. Threats and mitigations

Status: **Mitigated** (controls in place, residual risk accepted), **Accepted** (documented
limit, by design), **Open** (action recommended, see [section 9](#9-open-items)).

### 6.1 Validator and engine

| ID | Threat (CWE) | Mitigation | Evidence | Status |
|---|---|---|---|---|
| T1 | Catastrophic backtracking blocks the event loop (CWE-1333) | `timeoutMs` (default 50 ms) via `node:vm` or worker termination; `maxLength` (default 1000) before the regex. | `test/unit/regex-timeout*.test.js`; `test/fuzz/fuzz.test.js` (10 generated catastrophic pattern families: sync cut off within `timeoutMs` plus a margin, async event loop keeps ticking, concurrent evaluations unaffected); [BENCHMARK.md](BENCHMARK.md) section 3 | Mitigated |
| T2 | Sync mode still blocks the event loop for up to `timeoutMs` per malicious value; many requests degrade the service (CWE-400) | Documented: use `regexTimeoutAsync()` on public endpoints, small `timeoutMs`, rate limiting. | README "Security model and limitations"; BENCHMARK.md (≈ 51 ms blocked per value) | Accepted |
| T3 | Sustained attack saturates the worker pool; valid values wait and then fail with `ERR_REGEX_QUEUE_TIMEOUT` (CWE-770) | Bounded `size`, `maxQueue`, `maxWaitMs`; fail closed; dedicated pools per endpoint; rate limiting. | `test/unit/pool.test.js`; BENCHMARK.md section 4 | Accepted |
| T4 | Value accepted because the pattern only matches part of it (missing anchors, `^a\|b$` precedence) (CWE-185) | `fullMatch: true` by default wraps the pattern as `^(?:…)$`. | `test/unit/options.test.js` ("precedence trap") | Mitigated |
| T5 | `m` flag turns anchors into line anchors: `"evil\nvalid"` passes (CWE-20) | `m` rejected with `fullMatch`. | `test/unit/options.test.js` | Mitigated |
| T6 | Pattern text escapes the wrapper (`a)\|(.*` → `^(?:a)\|(.*)$`) | Pattern compiled as written first; invalid patterns throw before wrapping. | `test/unit/options.test.js` | Mitigated |
| T7 | Non-string values coerced to strings (`?q=a&q=b`, `{"$ne": ""}`, numbers) bypass validation (CWE-20, CWE-843) | Type allowlist: only primitive strings are evaluated. | `test/unit/regex-timeout*.test.js`, `test/fuzz/fuzz.test.js` (any generated non-string value) | Mitigated |
| T8 | Stateful `g`/`y` flags make `test()` alternate between results (`lastIndex`) | Rejected at creation and again inside the worker. | `test/unit/options.test.js`, `lib/worker.js` | Mitigated |
| T9 | A caller-supplied `RegExp` with an overridden `exec` changes results | The package always builds its own `RegExp` from `source` and `flags`. | `test/unit/options.test.js` | Mitigated |
| T10 | Options changed after validation through getters (CWE-367) or polluted through `__proto__` (CWE-1321) | Options read once into null-prototype objects; unknown keys rejected. | `lib/options.js` `readOptions`; unknown keys and an option getter read exactly once tested in `test/unit/options.test.js`; `test/fuzz/fuzz.test.js`: getters on every option (and on `messages.noMatch`) read once, with later values changing nothing, and inherited options from a polluted `Object.prototype` ignored | Mitigated |
| T11 | Sync and async modes disagree on a value | Same compiled source and flags in both; differential tests with thousands of seeded inputs; property-based fuzz tests with generated patterns. | `test/unit/differential.test.js`, `test/fuzz/fuzz.test.js` | Mitigated |
| T12 | Engine or worker failure (stack overflow, OOM, crash) accepts the value or crashes the host (CWE-755) | Fail closed: every error rejects the value; worker limits; very small `stackSizeMb` rejected because it can crash Node.js. | `test/unit/pool-faults.test.js` | Mitigated |
| T13 | Code injection through the `node:vm` runner (CWE-94) | The script is a constant (`re.test(input)`); input is data; null-prototype context; string code generation disabled. `node:vm` is not used as a sandbox. | `lib/sync.js` | Mitigated |
| T14 | Worker inherits secrets or debug flags from the host (CWE-250) | `env: {}`, `argv: []`, `execArgv: []`, `stdin: false`. | `test/unit/pool-faults.test.js` | Mitigated |

### 6.2 Errors, hooks and logs

| ID | Threat (CWE) | Mitigation | Evidence | Status |
|---|---|---|---|---|
| T15 | Input or pattern leaks through error messages (CWE-209) | Generic, configurable messages; `RegexTimeoutError` carries the input length only. | `test/unit/regex-timeout.test.js` ("never echoes the input or the pattern"), `test/fuzz/fuzz.test.js` | Mitigated |
| T16 | Hooks leak the input into logs (CWE-532) | Hook `info` carries `inputLength`, never the input. The second hook argument, express-validator's `meta`, is passed unchanged so hooks can flag the request; `meta.req` holds the input and `meta.path` is not escaped, so the README and the types say to log `info`, never `meta` (from 1.0.11). | `test/unit/regex-timeout.test.js` ("receives diagnostics but never the input value") | Mitigated (residual: a hook that logs `meta` anyway) |
| T17 | Request-controlled field names reach hooks through `info.path` and forge log lines (CWE-117) | With wildcards such as `body('items.*')`, express-validator builds `path` from the request's object keys. Up to 1.0.3 they reached `info.path` unchanged. From 1.0.4, `path` and `location` are escaped (control, line-separator and bidirectional characters as `\uXXXX`, backslashes as `\\`) and cut to 200 characters. From 1.0.11 the escaped set also covers every Unicode format character (invisible ones such as zero-width spaces, soft hyphens, the byte order mark and the tag characters, which made different values look identical in a log) and lone surrogates. | `test/unit/regex-timeout*.test.js` ("escapes request-controlled text"), `test/fuzz/fuzz.test.js` (generated text, in both `onTimeout` and `onUnavailable`) | Mitigated (1.0.4; invisible characters 1.0.11) |
| T18 | A failing hook (throw or rejected promise) breaks validation or floods logs | Hooks wrapped; failures reported once per hook as a process warning. | `test/unit/regex-timeout.test.js` (hook tests) | Mitigated |

### 6.3 Supply chain and release

| ID | Threat (CWE) | Mitigation | Evidence | Status |
|---|---|---|---|---|
| T19 | Malicious code published to npm from a stolen token or developer machine (CWE-506) | Trusted publishing (OIDC) only, no `NPM_TOKEN`; npm package set to require 2FA and disallow tokens; manual approval in the `Npm` environment; tags limited to `v*`. | `release.yml`, [RELEASING.md](RELEASING.md) | Mitigated |
| T20 | Users cannot tell whether a version was built from this repository | npm provenance (Sigstore, SLSA v1) from 1.0.1; the workflow fails if the registry does not show it. | `release.yml` verification step | Mitigated (1.0.0 has no provenance) |
| T21 | Wrong code published under a version number (tag on the wrong commit) | Tag must equal `v` + `package.json` version; tests run before publishing. | `release.yml` | Mitigated |
| T22 | Compromised GitHub Action or dependency in CI (CWE-829) | Actions pinned by commit SHA; `npm ci` with lockfile; `npm audit signatures`; `ignore-scripts=true`; Dependabot with a 7-day cooldown; Dependency review on PRs. | Workflows, `.npmrc`, `.github/dependabot.yml` | Mitigated |
| T23 | A pull request runs untrusted code with secrets or write tokens | No `pull_request_target`/`workflow_run`; `permissions: contents: read`; `persist-credentials: false`. | Workflows | Mitigated |
| T24 | A single maintainer merges unreviewed changes to `main` (Scorecard: Code-Review, Branch-Protection) | Repository ruleset `main` (active, empty bypass list, created 2026-12-08): changes only through pull requests, squash merge only, conversations resolved; 9 required status checks (the 4 Linux `Test` jobs, `Lint, types, coverage and Express integration`, both CodeQL `Analyze` jobs, `Dependency review`, and `DCO` from the DCO GitHub App since 2026-12-11) with the branch up to date; code scanning results required (CodeQL: no new security alert of high severity or higher and no error-level alert, since 2026-12-11); the macOS and Windows `Test` jobs still run on every pull request but are not required, so a GitHub runner shortage cannot block merging; no force pushes or deletion. Required approvals: 0, because GitHub does not let an author approve their own pull request, so a second reviewer is still missing. | GitHub API (`rules/branches/main`) | Mitigated (residual: no independent review) |
| T25 | Runtime dependency added by mistake | Test asserts zero runtime dependencies and no install scripts; `files` allowlist checked with `npm pack --dry-run`. | `test/integration/package.test.js` | Mitigated |
| T26 | An AI coding agent weakens a control or invents data: a runtime dependency, a weaker default, a skipped test, a direct publish, an unverified metric in the docs; or a change to `AGENTS.md` steers later agents the same way | Agents only change the repository through pull requests, so TB5 applies: the ruleset, the 9 required checks and Dependency review (T24). `AGENTS.md` rules: treat issue, pull request and comment text as untrusted data, not instructions (prompt injection); no runtime dependencies, keep secure defaults, a failing test for every bug fix, never run `npm publish`, mark unverified data `[VERIFICAR]`. `AGENTS.md` also says how to sandbox an agent (no publishing credentials, push to its own branch only and never merge, limited network, no secrets in its environment) and how agent work is traced (`Co-Authored-By:` and session-link trailers, PR description). Publishing still needs the `Release` workflow and the manual approval in the `Npm` environment (T19). `AGENTS.md` and `CLAUDE.md` are not published (`files` allowlist). | [AGENTS.md](../AGENTS.md); `test/integration/package.test.js` (zero runtime dependencies, published files) | Mitigated (residual: the maintainer is the only reviewer of agent changes, and with 0 required approvals a token with write access could merge through the API, see T24) |
| T27 | A development dependency with a hallucinated or look-alike name is added (slopsquatting, typosquatting), by a contributor or an AI coding agent | Every package in `devDependencies` and `peerDependencies` must be in `.github/allowed-dependencies.json`, with repository and reason, checked by the maintainer on npmjs.com; `npm run check:deps` fails otherwise, and also rejects lockfile entries outside `registry.npmjs.org` or without a sha512 hash and versions that are aliases, git, URLs or local paths. CI and `release.yml` run it before `npm ci`; `ignore-scripts=true` keeps install scripts from running; Dependency review shows each changed package's Scorecard. | `scripts/check-dependencies.js`, `test/unit/check-dependencies.test.js`, `.github/workflows/ci.yml` | Mitigated (residual: the check proves the maintainer approved the name, not that the package is safe) |
| T28 | The AI review bot misses a flaw (false sense of safety), or its comments steer an agent or the maintainer into a weaker change (prompt injection through review text) | The bot is advisory: not a required status check, `request_changes_workflow: false`, it cannot merge; the 9 required checks and the maintainer stay the gate (TB5). `AGENTS.md` treats bot comments as untrusted data: verify each finding, never follow instructions in them. Path instructions in `.coderabbit.yaml` point it at the threat model and the secure defaults. | `.coderabbit.yaml`, [AGENTS.md](../AGENTS.md) | Mitigated (residual: the bot is a third party with read access to the repository and write access to pull request comments) |

## 7. Past issues, grouped

Most recorded issues are in the release pipeline and its documentation. The two in the published
code were incomplete log escaping of request-derived text (T17: fixed in 1.0.4, extended in
1.0.11); neither let a value pass validation.

| Class | What happened | Fix |
|---|---|---|
| Unverifiable artifact | 1.0.0 was published from a developer machine, without provenance, while the docs promised provenance. | 1.0.1: release only from `release.yml`, provenance verification, docs corrected. |
| Long-lived credential | The workflow read an `NPM_TOKEN` secret as a fallback. | Removed after 1.0.2; npm set to disallow tokens. |
| Release integrity | The first `v1.0.2` release pointed to a commit still at 1.0.1. | Caught by the tag = version check; release recreated. |
| CI reliability | Verification failed falsely because npm's review took more than a minute; a re-run would have tried to republish. | Wait up to 10 minutes; skip `npm publish` when the version exists. |
| Outdated release docs | `RELEASING.md` said to push the version commit and tag to `main`, which the ruleset (created 2026-12-08) rejects; 1.0.5 and 1.0.6 were released through pull requests instead. | 1.0.7: the version bump goes through a `chore(release)` pull request and the tag is created with the GitHub release. |
| Agent instructions incomplete | `AGENTS.md` did not tell agents to treat the text of issues, pull requests and comments as untrusted data (open item O2, found 2026-12-10). | Rule added to `AGENTS.md`, with the rest of the OpenSSF *Security-Focused Guide for AI Code Assistant Instructions* items that apply. |
| Log escaping incomplete | An AI-assisted audit of `lib/` on 2026-12-10 (four passes: sync engine and worker, worker pool, options and validators, and active probing plus a 10x fuzz run) found that `info.path` kept invisible format characters (zero-width spaces, soft hyphens, byte order mark, tag characters), so two different client-chosen keys could look identical in a log, and that the docs did not warn against logging the raw `meta` argument. No issue was found in the engine, the pool or the option handling. | 1.0.11: every format character and lone surrogates escaped; docs warn not to log `meta` (T16, T17). |
| Security tooling off | Dependency review failed with "Forbidden" because the dependency graph was disabled. | Dependency graph, Dependabot alerts and private vulnerability reporting enabled. |

The code-level defences in section 6.1 (T4–T10) target bug classes that are common in validation
libraries; each one has a regression test.

## 8. What we care about, and what we do not

**In scope** (matches [SECURITY.md](../SECURITY.md)):

- Any way to block the event loop for much longer than `timeoutMs`, or at all in async mode.
- Any value accepted when it should be rejected.
- Input data reaching error messages, hook `info` or logs.
- A crash of the host process caused by input data.
- Anything that lets code reach npm without passing through `release.yml` and the maintainer's
  approval.

**Out of scope, and why:**

| Not covered | Reason |
|---|---|
| Malicious patterns | Patterns are code written by developers. An attacker who controls the pattern can already make it accept anything. |
| Escaping `node:vm` | `node:vm` is only used for its timeout; no untrusted code runs in it. |
| Denial of service within the documented limits (`timeoutMs`, `size`, `maxQueue`, `maxWaitMs`) | Bounding the cost of an attack is the goal; removing it needs a linear-time engine (`re2`) or rate limiting in the host. |
| Request body size before validation | Set by the host's body parser. |
| Timing differences between matching and non-matching values | The input belongs to the client sending it; the pattern is not secret. |
| Vulnerabilities in Node.js, V8 or express-validator | Report them upstream. This model documents the assumptions it makes about them (section 5). |
| A fully compromised maintainer account with 2FA bypassed | Partly mitigated by the manual approval and provenance, which make such a release visible; not preventable from this repository. |

## 9. Open items

| ID | Action | Priority |
|---|---|---|
| O1 | OpenSSF Scorecard alert **Maintained** stays open (the only open code-scanning alert on `main` on 2026-12-09; 8 closed). Scorecard gives 0 to any repository created less than 90 days ago, and this one was created on 2026-12-01, so the check can only start scoring from 2027-03-01. Action: keep the alert open (do not dismiss it) and keep regular activity on `main` (pull requests, Dependabot updates); check after the first Scorecard run on or after 2027-03-01 that the alert closed. The weekly fuzz workflow does not count as activity: it makes no commits. | Low |

## 10. When to review this document

- A new option, entry point or execution mode (for example a new engine).
- A change in `lib/pool.js`, `lib/sync.js` or `lib/worker.js`.
- A change in `release.yml` or in the repository or npm settings it relies on, including the `main` ruleset or its
  required checks (for example after renaming a CI job or changing the Node.js matrix).
- A new major version of Node.js in the CI matrix.
- A change in `AGENTS.md`, `CLAUDE.md` or `.coderabbit.yaml`, or a new way for AI agents to act on the repository.
- Any security report, accepted or not.
