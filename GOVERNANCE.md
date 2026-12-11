# Governance

This document says who runs the project, what each role may do, who has access to sensitive
resources and how someone gets more access. It complements [CONTRIBUTING.md](CONTRIBUTING.md) (how
to contribute) and [SECURITY.md](SECURITY.md) (how to report vulnerabilities).

## Roles and responsibilities

| Role | Who | Responsibilities | Permissions |
|---|---|---|---|
| **Maintainer** | Santiago Mejía Oquendo ([@Smejia11](https://github.com/Smejia11)) | Reviews and merges pull requests, triages issues, handles vulnerability reports (SECURITY.md), keeps the threat model and security practices up to date, prepares and approves releases (docs/RELEASING.md), manages repository and npm settings. | Owner of the GitHub repository and of the npm package; required reviewer of the `Npm` environment. |
| **Contributor** | Anyone who opens an issue or a pull request | Follows CONTRIBUTING.md and the Code of Conduct; reports vulnerabilities privately. | None on the repository: changes reach `main` only through pull requests reviewed and merged by a maintainer. |
| **AI coding agent** | Agents working on behalf of the maintainer | Follows [AGENTS.md](AGENTS.md): pushes to its own branch and opens pull requests; never merges, never publishes. | Treated as a contributor: its pull requests go through the same checks and review. |
| **Automation** | GitHub Actions, Dependabot, CodeRabbit (GitHub App) | Run the checks and propose updates or review comments. | Least-privilege tokens defined in `.github/workflows/`; none of them can merge or publish without the maintainer. |

Decisions are made by the maintainer, in public issues and pull requests whenever possible.
Security-sensitive discussions happen in private security advisories (SECURITY.md).

## Members with access to sensitive resources

| Resource | Who has access | Level |
|---|---|---|
| GitHub repository settings, rulesets and secrets | @Smejia11 | Owner (admin) |
| Merging into `main` | @Smejia11 | Through pull requests only; the `main` ruleset has an empty bypass list |
| Publishing to npm | Only the `Release` workflow, through npm trusted publishing (OIDC), after the approval of @Smejia11 in the `Npm` environment | No person publishes from a machine; the package disallows tokens |
| npm package settings | @Smejia11 | Owner, with two-factor authentication |
| Private vulnerability reports and security advisories | @Smejia11 | Owner |

There are no other collaborators. Update this table in the same pull request that changes who has
access, so the list is always current.

## Granting elevated permissions

Before anyone gets write, maintain or admin access to the repository, approval rights in the `Npm`
environment, or access to the npm package, the maintainer reviews the candidate:

1. **Track record.** Several merged pull requests over at least three months, of good quality and
   following CONTRIBUTING.md and AGENTS.md, with no unresolved conduct issues.
2. **Identity and account security.** A GitHub account with history, two-factor authentication
   enabled on GitHub and npm, and an agreement to keep it enabled.
3. **Need.** Access is granted only for a concrete responsibility, at the lowest level that serves
   it (for example *triage* before *write*); publishing and admin rights stay with the maintainer
   unless a second maintainer is appointed.
4. **Public record.** The change is proposed in a pull request that updates the tables above; the
   access is granted in GitHub or npm only after that pull request is merged.

New collaborators are added manually by invitation, with the role chosen explicitly. Access is
reviewed at least once a year and removed when it is no longer needed, when a person becomes
inactive for six months, or immediately if their account may be compromised.

When a second maintainer joins, the `main` ruleset will require one approving review from someone
other than the author (see T24 in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md)).
