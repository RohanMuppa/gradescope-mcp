#!/usr/bin/env bash
# Publishes the version in package.json to npm using trusted publishing (GitHub
# Actions OIDC, no stored token). Run from the repo root by the `publish` job of
# .github/workflows/publish.yml. Rules and reasons: docs/internals/releasing.md.
#
# Writes to $GITHUB_OUTPUT:
#   version    the version in package.json
#   published  true when the release is finished on npm (tarball downloadable),
#              so the GitHub release job should run
#
# Trusted publishing only authorises `npm publish`. It cannot move dist-tags, so
# a stable version is published straight to `latest` and this script then waits
# until npm serves the tarball before reporting success.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
VERIFY_ATTEMPTS=${NPM_VERIFY_ATTEMPTS:-15}
VERIFY_INTERVAL=${NPM_VERIFY_INTERVAL:-20}

NAME=$(node -p "require('./package.json').name")
CURRENT=$(node -p "require('./package.json').version")
echo "version=$CURRENT" >> "$GITHUB_OUTPUT"

# Prints one field npm has for a spec, nothing when npm answers E404 (never
# published) or has no such field, and fails on any other error: a registry
# hiccup must not read as "never published".
npm_view() {
  local out err
  err=$(mktemp)
  if out=$(npm view "$1" "$2" 2>"$err"); then
    rm -f "$err"
    printf '%s' "$out"
  elif grep -q "E404" "$err"; then
    rm -f "$err"
  else
    echo "::error::npm view $1 $2 failed: $(cat "$err")" >&2
    rm -f "$err"
    return 1
  fi
}

# Full semver precedence, so prereleases (0.0.0-stage) and 1.10 against 1.9 compare correctly.
is_newer() {
  [ "$(node "$HERE/semver-newer.mjs" "$1" "$2")" = "true" ]
}

done_with() {
  echo "published=$1" >> "$GITHUB_OUTPUT"
  exit 0
}

# Fails the job unless npm serves the tarball of $CURRENT.
wait_for_tarball() {
  if ! bash "$HERE/wait-for-npm.sh" "$NAME" "$CURRENT"; then
    echo "::error::npm never served the tarball of $NAME@$CURRENT. It is published but the release is not finished. Re-run this job: it waits again and then finishes the release."
    exit 1
  fi
}

# Succeeds when the repository has the tag v$CURRENT, which the github-release
# job creates: the mark of a finished release. A failed lookup stops the step.
release_tag_exists() {
  local found
  if ! found=$(git ls-remote --tags origin "refs/tags/v$CURRENT"); then
    echo "::error::Could not ask the repository whether the tag v$CURRENT exists (git ls-remote failed). Re-run this job." >&2
    exit 1
  fi
  [ -n "$found" ]
}

# A release is finished only by the run for the commit it was built from, so
# the GitHub release never tags some later commit. npm records that commit as
# `gitHead`; when npm has none (a hand publish) there is nothing to compare.
PUBLISHED_FROM=
built_from_this_commit() {
  PUBLISHED_FROM=$(npm_view "$NAME@$CURRENT" gitHead) || exit 1
  [ -z "$PUBLISHED_FROM" ] || [ -z "${GITHUB_SHA:-}" ] || [ "$PUBLISHED_FROM" = "$GITHUB_SHA" ]
}

LATEST=$(npm_view "$NAME" version) || exit 1
ALREADY=$(npm_view "$NAME@$CURRENT" version) || exit 1
LATEST=${LATEST:-0.0.0}

# A prerelease goes to `next` and never touches `latest`.
case "$CURRENT" in
  *-*)
    if [ -n "$ALREADY" ]; then
      echo "Version $CURRENT is already on npm, skipping"
      done_with false
    elif is_newer "$CURRENT" "$LATEST"; then
      npm publish --provenance --access public --tag next
      wait_for_tarball
      echo "Published v$CURRENT as next"
      done_with true
    fi
    echo "Version $CURRENT is not newer than npm's latest $LATEST, skipping"
    done_with false
    ;;
esac

if [ "$CURRENT" = "$LATEST" ]; then
  # Already `latest`. Finished once the tag v$CURRENT exists; otherwise an
  # earlier run (or a hand publish) never got to the GitHub release.
  if release_tag_exists; then
    echo "Version $CURRENT is already npm's latest and tagged v$CURRENT, skipping"
    done_with false
  elif built_from_this_commit; then
    wait_for_tarball
    echo "Version $CURRENT is already \`latest\` but has no tag v$CURRENT: finishing its release"
    done_with true
  fi
  echo "::warning::$NAME@$CURRENT is on npm from commit $PUBLISHED_FROM, not this run's $GITHUB_SHA. Nothing was changed."
  done_with false
fi

# Only a version newer than npm's `latest`: a run for an older commit that
# finishes late must not publish over a newer release.
if ! is_newer "$CURRENT" "$LATEST"; then
  echo "Version $CURRENT is not newer than npm's latest $LATEST, skipping"
  done_with false
fi

if [ -n "$ALREADY" ]; then
  # On npm under another tag (a hand publish with --tag). OIDC cannot move
  # dist-tags, so a maintainer has to.
  echo "::error::$NAME@$CURRENT is on npm but \`latest\` is still $LATEST, and trusted publishing cannot change dist-tags. As a maintainer run: npm dist-tag add $NAME@$CURRENT latest. Then re-run this job to finish the release."
  exit 1
fi

npm publish --provenance --access public
wait_for_tarball
seen=
for i in $(seq 1 "$VERIFY_ATTEMPTS"); do
  seen=$(npm_view "$NAME" dist-tags.latest 2>/dev/null) || seen=
  if [ "$seen" = "$CURRENT" ]; then
    echo "Published v$CURRENT; npm reports latest = $CURRENT"
    done_with true
  fi
  echo "attempt $i of $VERIFY_ATTEMPTS: npm reports latest = ${seen:-nothing}, expected $CURRENT"
  if [ "$i" -lt "$VERIFY_ATTEMPTS" ]; then sleep "$VERIFY_INTERVAL"; fi
done
echo "::error::$NAME@$CURRENT was published but npm still reports latest = ${seen:-nothing}. Check: npm view $NAME dist-tags. Re-run this job once it reads $CURRENT."
exit 1
