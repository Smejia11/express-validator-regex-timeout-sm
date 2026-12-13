# Contributing

Thanks for your interest in improving `express-validator-regex-timeout-sm`! Please read and follow
the [Code of Conduct](CODE_OF_CONDUCT.md).

- **Bugs and feature requests:** open a [GitHub issue](https://github.com/Smejia11/express-validator-regex-timeout-sm/issues).
- **Security vulnerabilities:** do **not** open an issue; follow [SECURITY.md](SECURITY.md).
- **Roles, access and how to become a maintainer:** see [GOVERNANCE.md](GOVERNANCE.md).

## Development setup

Requirements: Node.js 20 or newer, npm 10 or newer.

```sh
git clone https://github.com/Smejia11/express-validator-regex-timeout-sm.git
cd express-validator-regex-timeout-sm
npm ci            # installs the exact versions from package-lock.json, without install scripts
npm run test:all  # unit, integration, Express, type and fuzz tests
npm run lint
```

`npm test` runs the unit and integration tests and needs no dependencies at all.
`npm run test:express` (Express + express-validator), `npm run test:joi` (the Joi recipe in the
README), `npm run test:types` (TypeScript),
`npm run test:fuzz` (property-based fuzz tests with fast-check) and `npm run lint` need the
development dependencies. `FUZZ_RUNS_FACTOR=10 npm run test:fuzz` searches longer; when a
property fails, fast-check prints a seed, and `FUZZ_SEED=<seed> npm run test:fuzz` replays it.

The repository's `.npmrc` sets `ignore-scripts=true`, so dependencies never run install scripts.

## Rules for changes

1. **No runtime dependencies.** The package has zero runtime dependencies and must stay that way.
   Development dependencies need a good reason and are reviewed like code.
2. **Tests are required.** Every bug fix comes with a test that fails without the fix, and every
   new feature or other significant change to the published code adds or updates tests in the
   automated test suite. Keep tests deterministic (no real network, generous timing margins).
3. **Keep the secure defaults.** Do not weaken defaults (timeout, `maxLength`, full match, type
   checks, fail-closed behaviour) without discussing it in an issue first.
4. **Never leak input.** Error messages and hook information must not contain user input.
5. **Keep everything in sync:** update the TypeScript types (`lib/index.d.ts`), the README and
   `CHANGELOG.md` (under `[Unreleased]`) together with the code.
6. **License header.** Every new source file starts with the SPDX header used in the other files:
   `// SPDX-FileCopyrightText: 2026 Santiago Mejía Oquendo` and `// SPDX-License-Identifier: MIT`
   (contributions are accepted under the MIT license, see the sign-off below). A test checks it for
   the published files.
7. **Lint must pass** (`npm run lint`) and the code must not use `eval`, `new Function` or similar.

## Commits and pull requests

- Use clear commit messages in the imperative mood ("Add maxWaitMs option").
- **Sign off every commit** with `git commit -s`. The `Signed-off-by:` line certifies the
  [Developer Certificate of Origin](https://developercertificate.org/): that you wrote the change
  or otherwise have the right to submit it under the project's license. The DCO check (GitHub
  App) fails on pull requests with commits that are not signed off; fix them with
  `git rebase --signoff main` and push again.
- Open a pull request against `main`. All CI checks must pass and at least one maintainer review
  is required before merging.
- Keep pull requests focused: one logical change per pull request.

## Release process

Maintainers publish releases as described in [docs/RELEASING.md](docs/RELEASING.md).
