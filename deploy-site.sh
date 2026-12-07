#!/usr/bin/env bash
# Publish the explorer page to the public GitHub Pages repo.
#
# The code repo stays private; only the committed contents of
# robinson-matrix/web (minus unused data) go to the public site repo, as a
# single commit without history. Served at
#   https://ande812a.github.io/github-collaborations/
#
# Usage: ./deploy-site.sh   (commit your changes first: uncommitted edits
#                            are not deployed)
set -euo pipefail

SITE_REPO="https://github.com/ande812a/github-collaborations.git"
ROOT="$(git rev-parse --show-toplevel)"
REV="$(git -C "$ROOT" rev-parse --short HEAD)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# the committed web folder only
git -C "$ROOT" archive HEAD robinson-matrix/web | tar -x -C "$TMP"
SITE="$TMP/robinson-matrix/web"
rm -f "$SITE/data/matrices.json"   # old per-quarter export, not loaded by the page
touch "$SITE/.nojekyll"            # serve the files as they are

cd "$SITE"
git init -q -b main
git add -A
git -c user.name="$(git -C "$ROOT" config user.name)" \
    -c user.email="$(git -C "$ROOT" config user.email)" \
    commit -q -m "Deploy explorer from datavis@$REV"
git push -q --force "$SITE_REPO" main
echo "Deployed datavis@$REV to $SITE_REPO"
