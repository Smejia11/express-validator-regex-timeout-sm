# Assurance case

This document argues why `express-validator-regex-timeout-sm` meets its security requirements. It
does not repeat the details: each part points to the document and the tests that hold the
evidence.

**Claim.** An application that validates untrusted input with this package, following its
documented use (patterns written by developers, as stated in the README), cannot have its event
loop blocked by a malicious value for longer than the configured limits, does not accept values
that the pattern rejects, and does not leak the input through the package; and the code users
install from npm is the code reviewed in this repository.

The argument has four parts, the ones the
[OpenSSF Best Practices badge](https://www.bestpractices.dev/en/criteria/1) asks
for.

## 1. Threat model

[THREAT-MODEL.md](THREAT-MODEL.md) describes the system context (section 1, with a diagram), the
assets (section 2), the actors and entry points (section 3), the assumptions (section 5) and 28
threats with their mitigations, evidence and status (section 6), plus what is deliberately out of
scope and why (section 8).

Security requirements derived from it:

| Requirement | Threats |
|---|---|
| **Availability**: a value cannot block the event loop for much longer than `timeoutMs`, or at all in async mode; resource use is bounded. | T1–T3, T12 |
| **Correctness**: only primitive strings within `maxLength` that fully match the pattern are accepted; sync and async modes agree. | T4–T11 |
| **Confidentiality**: the input never reaches error messages, hook information or logs through the package; request-derived metadata is escaped. | T15–T18 |
| **Integrity of the package**: only code reviewed in this repository reaches npm, through the release workflow and the maintainer's approval. | T19–T28 |

## 2. Trust boundaries

[THREAT-MODEL.md section 4](THREAT-MODEL.md#4-trust-boundaries) identifies six trust boundaries
and the controls at each one:

- **TB1** request → validator: type allowlist and `maxLength` before any regular expression runs;
- **TB2** main thread → regex engine: time limit (`node:vm` timeout or worker termination);
- **TB3** main thread ↔ worker: both sides validate messages; least-privilege workers;
- **TB4** library → application: generic errors, input length instead of input, isolated hooks;
- **TB5** pull request → `main`: ruleset with required checks (tests, lint, CodeQL code scanning
  results, Dependency review, DCO), pinned actions;
- **TB6** `main` → npm: release workflow only, manual approval, OIDC trusted publishing, provenance.

## 3. Secure design principles

[SECURITY-PRACTICES.md section 1](SECURITY-PRACTICES.md#1-secure-design-in-the-code) shows how each
principle of Saltzer and Schroeder (and those taught in the Linux Foundation course LFD121) is
applied: least privilege, fail-safe defaults, fail closed, complete mediation, economy of mechanism,
least common mechanism, input validation with allowlists, defense in depth and avoiding TOCTOU.
The same principles apply to the supply chain and CI/CD (sections 2 and 3 of that document):
least-privilege tokens, approved dependencies only, signed provenance and protected releases.

## 4. Common weaknesses countered

| Weakness | How it is countered | Evidence |
|---|---|---|
| CWE-1333 Inefficient regular expression complexity (ReDoS) | Time limit per evaluation; `maxLength` before the regex | T1; `test/unit/regex-timeout*.test.js`; fuzz tests with 10 families of catastrophic patterns |
| CWE-400 / CWE-770 Uncontrolled resource consumption | Bounded pool `size`, `maxQueue`, `maxWaitMs`; worker `resourceLimits` | T2, T3; `test/unit/pool.test.js` |
| CWE-20 Improper input validation, CWE-843 type confusion | Primitive strings only; full match by default; `m` flag rejected with full match | T4–T7; unit and fuzz tests |
| CWE-185 Incorrect regular expression | `fullMatch` wraps the pattern as `^(?:…)$`; patterns compiled before wrapping | T4, T6; `test/unit/options.test.js` |
| CWE-367 TOCTOU, CWE-1321 prototype pollution | Options read once into null-prototype objects; unknown keys rejected | T10; unit and fuzz tests |
| CWE-94 / CWE-95 Code injection | No `eval` or `new Function` (enforced by ESLint); constant `node:vm` script; string code generation disabled | T13; `eslint.config.js`, `lib/sync.js` |
| CWE-755 Improper handling of exceptional conditions | Every engine, worker or pool failure rejects the value (fail closed) | T12; `test/unit/pool-faults.test.js` |
| CWE-250 Execution with unnecessary privileges | Workers start with an empty environment, no arguments and no inherited flags | T14; `test/unit/pool-faults.test.js` |
| CWE-209 / CWE-532 Information exposure through errors and logs | Generic messages; hooks receive the input length, never the input | T15, T16; unit and fuzz tests |
| CWE-117 Log injection | Request-derived `path` and `location` escaped and length-capped before reaching hooks | T17; fuzz tests |
| CWE-506 / CWE-829 Malicious or untrusted code in the supply chain | Zero runtime dependencies; approved development dependencies; pinned actions; `ignore-scripts`; OIDC publishing with provenance; SBOM | T19–T27; [SECURITY-POLICIES.md](SECURITY-POLICIES.md) |

Static analysis (CodeQL, `security-extended`) runs on every pull request and blocks merging on
high-severity alerts; property-based fuzz tests run on every pull request and weekly with more
cases. `npm run test:coverage` (December 2026) reports 97–100% line coverage for every file in
`lib/` and `esm/` except `lib/worker.js`, which runs inside worker threads that the coverage tool
does not instrument; its behaviour is exercised by the async, pool and fault-injection tests.

## Residual risks

Accepted and open risks are listed with their reasons in
[THREAT-MODEL.md](THREAT-MODEL.md): sync mode can still block for up to `timeoutMs` per value
(T2), the maintainer is the only reviewer of changes (T24), and the items in section 9. This
document is reviewed together with the threat model.
