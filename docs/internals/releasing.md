# Releasing gradescope-mcp

For the maintainer cutting a release, and anyone changing `.github/workflows/`.

Releases are cut by merging a version bump to `main`. GitHub Actions publishes to npm with trusted publishing (OIDC). There is no `NPM_TOKEN` secret anywhere.

## One-time setup (the maintainer does this once)

On npmjs.com, open the package `gradescope-mcp`, then Settings, then Trusted Publisher, choose GitHub Actions, and enter:

| Field | Value |
| --- | --- |
| Organization or user | `RohanMuppa` |
| Repository | `gradescope-mcp` |
| Workflow filename | `publish.yml` |
| Environment name | leave blank |

Save. The workflow filename must stay exactly `publish.yml`, because npm matches it against the workflow that requests the token. Nothing needs to be added under the repository's GitHub secrets.

## Cutting a release

1. On a branch, bump `version` in `package.json` and in `package-lock.json` (both the top-level `version` and `packages[""].version`). `npm version <patch|minor|major> --no-git-tag-version` does both.
2. Add a line to `CHANGELOG.md`.
3. Open a PR. CI runs the build and tests on Ubuntu, macOS and Windows with Node 22 and 24.
4. Merge to `main`. The `Publish to npm` workflow runs CI again, then publishes.

A prerelease version such as `1.1.0-rc.1` is published under the `next` dist-tag and never touches `latest`.

## Test the new-user flow

Before a release that changes `setup`, `login`, `doctor` or `LLMs.md`, try the install as a brand-new user on your own computer. Use your own terminal, not an AI app's: `fresh-user` refuses to run in an AI agent's shell. From a checkout, run `npm run build` and use `node build/index.js` in place of `gradescope-mcp`.

1. Run `gradescope-mcp fresh-user --dry-run` and read what it would set aside.
2. Run `gradescope-mcp fresh-user` and type `reset`. To test only the sign-in step, add `--sign-in-only`.
3. Fully quit and reopen your AI app.
4. Paste the prompt from [Set it up](../../README.md#set-it-up) into the app. Check each step against [LLMs.md](../../LLMs.md): what the agent says, the command it gives you, and the `doctor` result.
5. Run `gradescope-mcp fresh-user --restore` and type `restore`. Then restart your AI apps.

If you signed in during the test, `--restore` keeps both logins ([how](../reference/cli.md#fresh-user)).

## How the publish job decides

`.github/scripts/npm-release.sh` compares `package.json` with what npm serves:

- Version equals npm `latest` and the tag `v<version>` exists: nothing to do.
- Version equals npm `latest` but no tag exists (the hand-published `1.0.0` baseline, or a run that stopped early): no publish. The GitHub release is created, unless npm records a different commit than this run's.
- Version is newer than `latest` by full semver precedence: `npm publish --provenance --access public`, wait until npm serves the tarball, check that `latest` reads the new version, then create the tag and GitHub release.
- Version is older than or equal to `latest` otherwise: skipped, so a late run for an old commit never overwrites a newer release.
- Prerelease: published with `--tag next` if newer than `latest` and not already on npm.

The semver comparison treats the placeholder `0.0.0-stage` as older than every release, so a placeholder `latest` cannot block or confuse a publish. The baseline is `1.0.0`.

Other rules:

- Publishing needs the CI matrix to pass first (`verify` job, `needs: verify`).
- Runs are serialized (`concurrency: publish-npm`, no cancel), so two quick merges cannot publish out of order.
- Re-runs are safe. A version already on npm is never published twice.
- The GitHub release is created from that run's commit with generated notes, and a release that already exists is left alone.

## Why latest moves at publish time

A safer order would publish to a `staged` tag and move `latest` only once the tarball downloads. That needs `npm dist-tag add`, and trusted publishing authorises only `npm publish`, not dist-tag changes.

So a stable version goes straight to `latest`, and the job then waits for the tarball before the GitHub release is created. In the short window before npm serves the tarball, `npx gradescope-mcp@latest` can fail to download. Re-running the job after a timeout waits again and finishes the release.

If a newer version ever sits on npm under a non-`latest` tag, the job fails with the exact command to run by hand: `npm dist-tag add gradescope-mcp@<version> latest`. Then re-run the job.

## Workflow setup notes

- `actions/setup-node` has no `registry-url`. That option writes an `.npmrc` that reads `NODE_AUTH_TOKEN`, which can stop npm from using the OIDC exchange. npm defaults to the public registry.
- The publish job uses Node 24 and installs `npm@^11.5.1` if the bundled npm is older, since trusted publishing needs npm 11.5.1 or newer.
- Provenance needs `repository.url` in `package.json` to match the GitHub repository. It does.
- `npm publish` also runs `prepublishOnly` (build and tests) as a last check.

## Why OIDC and not a token

npm is deprecating publish tokens that bypass 2FA (GitHub changelog, 2026-07-07). Trusted publishing replaces a long-lived secret with a short-lived credential tied to this repository and workflow.

## A release that is stuck

- Published but the GitHub release is missing: re-run the failed `Publish to npm` run. It sees `latest` equals the version with no tag and finishes the release.
- Tag or release for an old version wanted by hand: `gh release create v<version> --target <commit> --generate-notes`.

## TODO

- MCP Registry listing: a `registry` job could mirror each release into registry.modelcontextprotocol.io with `mcp-publisher login github-oidc`. That needs a `server.json` and an `mcpName` in `package.json`, and neither exists yet.
