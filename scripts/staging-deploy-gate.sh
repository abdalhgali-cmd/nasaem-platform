#!/usr/bin/env bash
# Refuses a staging deploy of a commit that is not fully tested.
#
#   scripts/staging-deploy-gate.sh <full-commit-sha>
#
# Passes (exit 0) only when, on exactly that commit, GitHub Actions reports:
#   - "Staging release gate" (backend + bridge + fares app + web + restore + E2E) = success
#   - every other completed check run is success/skipped/neutral (none failed)
#   - no check run is still queued or in progress
# Run it before any staging deploy (Railway source change + accept-deploy).
# Read-only: it calls the GitHub API with `gh`, never Railway.
set -euo pipefail

repo="${GATE_REPO:-abdalhgali-cmd/nasaem-platform}"
sha="${1:-}"
if [[ ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "usage: $0 <full 40-character commit sha>" >&2
  exit 2
fi

runs=$(gh api "repos/$repo/commits/$sha/check-runs?per_page=100" --jq '.check_runs[] | [.name, .status, (.conclusion // "-")] | @tsv')
if [[ -z "$runs" ]]; then
  echo "BLOCKED: no CI check runs on $sha" >&2
  exit 1
fi
echo "$runs" | tr '\t' ' '

fail=0
if ! echo "$runs" | awk -F'\t' '$1=="Staging release gate" && $2=="completed" && $3=="success" {ok=1} END {exit ok?0:1}'; then
  echo "BLOCKED: \"Staging release gate\" is not green on $sha" >&2
  fail=1
fi
pending=$(echo "$runs" | awk -F'\t' '$2!="completed" {print $1}')
if [[ -n "$pending" ]]; then
  echo "BLOCKED: still running: $(echo "$pending" | paste -sd, -)" >&2
  fail=1
fi
bad=$(echo "$runs" | awk -F'\t' '$2=="completed" && $3!="success" && $3!="skipped" && $3!="neutral" {print $1" ("$3")"}')
if [[ -n "$bad" ]]; then
  echo "BLOCKED: failed checks: $(echo "$bad" | paste -sd, -)" >&2
  fail=1
fi
[[ $fail -eq 0 ]] && echo "OK: $sha is fully tested and may be proposed for staging."
exit $fail
