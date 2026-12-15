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

4. In the package settings on npmjs.com, under *Publishing access*, select **Require two-factor
   authentication and disallow tokens**. The workflow does not use any npm token, so no
   `NPM_TOKEN` secret is needed in the repository.

## Publishing a version

1. Make sure `main` is green in CI, and that there is no open finding above the thresholds of
   [SECURITY-POLICIES.md](SECURITY-POLICIES.md): no CodeQL alert of medium severity or higher, and
   no Dependabot alert or Dependency review finding that has not been fixed or declared in the VEX
   document (`docs/vex.openvex.json`). Check the repository's *Security* tab.
2. Update `CHANGELOG.md`: rename the `[Unreleased]` section to the new version and today's date,
   following [Semantic Versioning](https://semver.org/):
   - patch (`1.0.1`): bug fixes and security fixes that keep the API;
   - minor (`1.1.0`): new features that keep the API;
   - major (`2.0.0`): breaking changes, including stricter defaults.
3. Bump the version in a pull request (the `main` ruleset does not accept direct pushes):

   ```sh
   git switch -c release-X.Y.Z
   npm version X.Y.Z --no-git-tag-version   # updates package.json and package-lock.json
   git commit -am "chore(release): X.Y.Z"
   ```

   Also update "Version covered" in `docs/THREAT-MODEL.md` and the version in the Socket badge URL
   of `README.md` and `README.es.md`, open the pull request and merge it.

4. On GitHub, create a **release** with a new `vX.Y.Z` tag on the merge commit in `main`, with the
   changelog entry as its notes, and publish it.
5. The `Release` workflow then:
   - checks that the tag matches the version in `package.json`;
   - runs the test suite (and, when `package-lock.json` exists, `npm ci`, `npm audit signatures`,
     lint, the type tests, the Express tests and the fuzz tests);
   - waits for approval in the `Npm` environment;
   - runs `npm publish --provenance --access public`;
   - checks that the registry recorded the provenance attestation for the new version, and fails
     otherwise;
   - attaches a CycloneDX SBOM (`express-validator-regex-timeout-sm-X.Y.Z.cdx.json`) to the GitHub
     release (the only job with `contents: write`).

Do not run `npm publish` from your machine: that version would have no provenance. 1.0.0 was
published that way, which is why it has no attestation.

## Verifying a release

- The package page on npmjs.com shows a **Provenance** section that links to the workflow run.
- `npm view express-validator-regex-timeout-sm --json` shows the published versions and the
  `dist` metadata.
- In any project that installs the package, `npm audit signatures` verifies the registry
  signatures and provenance attestations.
- To check who published a version, follow "Verifying who published a release" in
  [SECURITY.md](../SECURITY.md#verifying-who-published-a-release).
- The SBOM attached to the GitHub release lists the package and its runtime dependencies.

## If something goes wrong

- Never edit or force-push a published tag. Fix the problem and release a new patch version.
- If a version with a security problem was published, release a fix, then deprecate the affected
  versions with `npm deprecate express-validator-regex-timeout-sm@"<x.y.z" "Security fix in x.y.z"`
  and publish a GitHub Security Advisory (see [SECURITY.md](../SECURITY.md)).
