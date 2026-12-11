# Roadmap

What the project plans to do, and not to do, over the next year (December 2026 to December 2027).
Plans can change; the maintainer reviews this document at least every six months and with each
minor or major release. Proposals are welcome as GitHub issues (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## Direction

`express-validator-regex-timeout-sm` stays a small, focused library: regular expressions with a
time limit, secure defaults and zero runtime dependencies. Stability and security come before new
features.

## Planned

### Maintenance (continuous)

- Security fixes within the deadlines of [SECURITY.md](SECURITY.md) and the thresholds of
  [docs/SECURITY-POLICIES.md](docs/SECURITY-POLICIES.md).
- Development dependencies and GitHub Actions kept up to date through Dependabot.
- The threat model reviewed whenever one of its triggers happens
  ([docs/THREAT-MODEL.md](docs/THREAT-MODEL.md#10-when-to-review-this-document)).

### Node.js support

- Follow the [Node.js release schedule](https://github.com/nodejs/release#release-schedule): test
  every active and maintenance LTS line in CI, and add each new major version to the CI matrix when
  it is released.
- Node.js 20 reached its end of life in April 2026, but the package still supports it
  (`engines: >=20`) and tests it. Dropping a Node.js version is a breaking change, so it waits for
  the next major version of the package (2.0.0), which will raise the minimum to an LTS line that
  is still supported at that time. No date is set for 2.0.0: it will only be published when there
  is a reason for it, and the previous major line will then keep receiving critical and high
  severity fixes for 6 months ([SECURITY.md](SECURITY.md#supported-versions)).

### Other validation libraries

The validators are plain functions, so they already work outside express-validator (README use
cases 15 and 18). The plan is to document and test them with more libraries, the same way as the
Joi recipe: a short adapter in the README that users copy, tested in CI against the real library
installed as a development dependency, never a runtime dependency or a separate package.

1. **Zod**: a sync rule with `.refine()` and an async one for `parseAsync()`, with messages that
   never contain the value.
2. **Yup** and **Valibot**, if users ask for them in issues.

Each new library is added to `.github/allowed-dependencies.json` only after the maintainer checks
it on npmjs.com.

### Security and project health

- **OpenSSF Best Practices silver level**: provide the remaining evidence (continuity of access
  if the maintainer becomes unavailable, this roadmap and the assurance case).
- **OSPS Baseline level 3 and OpenSSF Best Practices gold level**: both need a second maintainer,
  so that every change gets a review from someone other than its author (OSPS-QA-07.01, threat
  model T24). The project will look for one among regular contributors, following
  [GOVERNANCE.md](GOVERNANCE.md#granting-elevated-permissions).
- **OpenSSF Scorecard**: close the open *Maintained* alert once the repository is old enough for the
  check to score it (from 2027-03-01; open item O1 in the threat model).

## Not planned

- **Runtime dependencies.** The package will keep zero runtime dependencies.
- **Patterns from untrusted users.** Running patterns written by attackers stays out of scope:
  patterns are code written by developers ([docs/THREAT-MODEL.md](docs/THREAT-MODEL.md#8-what-we-care-about-and-what-we-do-not)).
- **A regular expression engine of its own.** For guaranteed linear time, use RE2 or V8's linear
  engine, as the README explains ("Alternatives: RE2 and V8's linear engine"); this package keeps
  using the native engine with a time limit.
- **Weaker defaults.** The timeout, `maxLength`, full match, type checks and fail-closed behaviour
  stay as they are unless an issue shows a strong reason to change them.
