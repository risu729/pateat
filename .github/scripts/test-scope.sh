#!/bin/bash
# Skip the tests in jobs of their own only when the comparison proves that no
# file outside this list changed. Anything new counts as a file that they read.
set -euo pipefail
base="${1-}"
if [[ -n ${base} ]] && git cat-file -e "${base}^{tree}" 2>/dev/null &&
	git diff --quiet --no-ext-diff "${base}" HEAD -- . \
		':(exclude)apps/docs' ':(exclude)docs' \
		':(exclude)AGENTS.md' ':(exclude)CHANGELOG.md' \
		':(exclude)CONTRIBUTING.md' ':(exclude)README.ja.md' \
		':(exclude)README.md' \
		':(exclude).github/ISSUE_TEMPLATE' ':(exclude).github/arbitre.yaml' \
		':(exclude).github/renovate.json' \
		':(exclude).github/workflows/actions.lock' \
		':(exclude).github/workflows/codeql.yml' \
		':(exclude).github/workflows/mise-audit.yml' \
		':(exclude).github/workflows/pricing.yml' \
		':(exclude).github/workflows/release.yml' \
		':(exclude).oxlintrc.json' ':(exclude)hk.pkl' ':(exclude)tombi.toml'; then
	echo required=false
else
	echo required=true
fi
