#!/bin/bash
# Xcode Cloud runs this after cloning. Its Macs come with Homebrew but not Node.
# Node 24 matches development; the npm in newer versions rejects this lock file.
set -euo pipefail
cd "$CI_PRIMARY_REPOSITORY_PATH"
brew install node@24
brew link --force --overwrite node@24
npm ci
