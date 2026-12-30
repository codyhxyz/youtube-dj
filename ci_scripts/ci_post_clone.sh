#!/bin/bash
# Xcode Cloud runs this after cloning. Its Macs come with Homebrew but not Node.
set -euo pipefail
cd "$CI_PRIMARY_REPOSITORY_PATH"
brew install node
npm ci
