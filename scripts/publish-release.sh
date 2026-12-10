#!/usr/bin/env bash
set -euo pipefail
# Only artifacts from this workflow run are downloaded by the caller.
: "${GITHUB_SHA:?}" "${GITHUB_RUN_NUMBER:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_RUN_ID:?}"
tag="build-${GITHUB_RUN_NUMBER}-${GITHUB_SHA:0:7}"
mkdir -p release/assets
shopt -s nullglob
exe=(release/windows/*-setup.exe)
msi=(release/windows/*.msi)
dmg=(release/macos/*.dmg)
[[ ${#exe[@]} == 1 && ${#msi[@]} == 1 && ${#dmg[@]} == 1 ]] || { echo "Expected exactly one Windows EXE, MSI and Mac DMG" >&2; exit 1; }
(cd release/windows && sha256sum --check SHA256SUMS.txt)
cp "${exe[0]}" "${msi[0]}" "${dmg[0]}" release/assets/
printf '%s\n' "Commit: $GITHUB_SHA" "Workflow: https://github.com/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" > release/assets/BUILD.txt
(cd release/assets && sha256sum *.exe *.msi *.dmg BUILD.txt > SHA256SUMS.txt)
cat > release/notes.txt <<NOTES
Desynced built from commit $GITHUB_SHA.

Download the Windows setup EXE (or MSI) or the Mac DMG below. The DMG filename identifies its architecture. Both platforms passed the validation workflow before publication.

SHA256SUMS.txt verifies the installers; BUILD.txt identifies their source commit and workflow. These development installers are not publisher-signed/notarized releases.
NOTES
# A retry may resume an incomplete draft, but never replaces a published build.
if gh release view "$tag" --json isDraft --jq '.isDraft' > release/draft.txt 2>/dev/null; then
  [[ $(cat release/draft.txt) == true ]] || exit 0
else
  gh release create "$tag" --target "$GITHUB_SHA" --draft --title "Desynced $tag" --notes-file release/notes.txt
fi
gh release upload "$tag" release/assets/* --clobber
latest=false
if [[ $(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha) == "$GITHUB_SHA" ]]; then latest=true; fi
gh release edit "$tag" --draft=false --latest="$latest"
