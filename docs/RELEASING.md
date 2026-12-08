# Releasing

Releases are published to npm **only** from the [`release.yml`](../.github/workflows/release.yml)
GitHub Actions workflow, never from a developer machine. This gives every version a signed
[provenance attestation](https://docs.npmjs.com/generating-provenance-statements) that links it to
this repository, the exact commit and the workflow run.

## One-time setup

1. Enable two-factor authentication on your npm account.
2. In the repository settings, create an environment called **`Npm`** and add yourself as a
   required reviewer. Every publication will then wait for your approval.
3. Configure the npm **trusted publisher** (OIDC, no tokens): on npmjs.com, open the package
   settings → *Trusted publishing* → *GitHub Actions*, and enter:
   - organization or user: `Smejia11`
   - repository: `express-validator-regex-timeout-sm`
   - workflow filename: `release.yml`
   - environment: `Npm` (same case as the GitHub environment)

   Trusted publishing needs npm CLI 11.5.1 or newer; the workflow uses Node.js 24, which ships with
   a recent npm, and checks the version before publishing.

### First publication

If npm does not let you configure a trusted publisher before the package exists, publish the first
version from the workflow with a short-lived token instead:

1. Create a **granular access token** on npmjs.com with read and write access to packages, limited
   to this package name if possible, and the shortest expiration available.
2. Save it as the repository secret `NPM_TOKEN` (Settings → Secrets and variables → Actions).
3. Publish the first release (see below). The workflow uses the token when the secret exists.
4. Configure the trusted publisher (step 3 above), then **delete the `NPM_TOKEN` secret and revoke
   the token**. In the package settings, require two-factor authentication and disallow tokens.

## Publishing a version

1. Make sure `main` is green in CI.
2. Update `CHANGELOG.md`: rename the `[Unreleased]` section to the new version and today's date,
   following [Semantic Versioning](https://semver.org/):
   - patch (`1.0.1`): bug fixes and security fixes that keep the API;
   - minor (`1.1.0`): new features that keep the API;
   - major (`2.0.0`): breaking changes, including stricter defaults.
3. Bump the version and create the tag (this creates a commit and a `vX.Y.Z` tag):

   ```sh
   npm version patch   # or minor / major
   git push --follow-tags
   ```

4. On GitHub, create a **release** from the `vX.Y.Z` tag, with the changelog entry as its notes,
   and publish it.
5. The `Release` workflow then:
   - checks that the tag matches the version in `package.json`;
   - runs the test suite (and, when `package-lock.json` exists, `npm ci`, `npm audit signatures`
     and the Express tests);
   - waits for approval in the `Npm` environment;
   - runs `npm publish --provenance --access public`;
   - checks that the registry recorded the provenance attestation for the new version, and fails
     otherwise.

Do not run `npm publish` from your machine: that version would have no provenance. 1.0.0 was
published that way, which is why it has no attestation.

## Verifying a release

- The package page on npmjs.com shows a **Provenance** section that links to the workflow run.
- `npm view express-validator-regex-timeout-sm --json` shows the published versions and the
  `dist` metadata.
- In any project that installs the package, `npm audit signatures` verifies the registry
  signatures and provenance attestations.

## If something goes wrong

- Never edit or force-push a published tag. Fix the problem and release a new patch version.
- If a version with a security problem was published, release a fix, then deprecate the affected
  versions with `npm deprecate express-validator-regex-timeout-sm@"<x.y.z" "Security fix in x.y.z"`
  and publish a GitHub Security Advisory (see [SECURITY.md](../SECURITY.md)).
