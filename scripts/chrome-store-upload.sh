#!/usr/bin/env bash
# Sends the released Noti for Chrome to the Chrome Web Store and submits it for
# review. Run by the Release workflow after a release is public, with the tag in
# GITHUB_REF_NAME and these secrets in the environment: CWS_CLIENT_ID,
# CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN, CWS_EXTENSION_ID. Without them it does
# nothing, so forks and a release before setup still work.
set -euo pipefail

if [ -z "${CWS_REFRESH_TOKEN:-}" ] || [ -z "${CWS_CLIENT_ID:-}" ] || [ -z "${CWS_CLIENT_SECRET:-}" ] || [ -z "${CWS_EXTENSION_ID:-}" ]; then
    echo "No Chrome Web Store secrets are set, so nothing was uploaded."
    exit 0
fi

tag="${GITHUB_REF_NAME:?}"
previous="$(git tag --list 'v*' --sort=-v:refname | grep -v -x "$tag" | head -n 1 || true)"

# The extension rarely changes, and each upload is a review for the store, so
# send it only when something besides the version number changed.
if [ -n "$previous" ]; then
    changed="$(git diff --stat "$previous" "$tag" -- chrome-extension ':!chrome-extension/manifest.json')"
    manifest_other="$(git diff -U0 "$previous" "$tag" -- chrome-extension/manifest.json | grep -E '^[+-] ' | grep -v '"version"' || true)"
    if [ -z "$changed" ] && [ -z "$manifest_other" ]; then
        echo "Noti for Chrome did not change since $previous, so nothing was uploaded."
        exit 0
    fi
fi

work="$(mktemp -d)"
gh release download "$tag" --pattern 'noti-chrome-extension.zip' --dir "$work"
zip="$work/noti-chrome-extension.zip"
version="$(unzip -p "$zip" manifest.json | jq -r .version)"

token="$(curl -sS --fail-with-body https://oauth2.googleapis.com/token \
    -d client_id="$CWS_CLIENT_ID" -d client_secret="$CWS_CLIENT_SECRET" \
    -d refresh_token="$CWS_REFRESH_TOKEN" -d grant_type=refresh_token | jq -r .access_token)"
if [ -z "$token" ] || [ "$token" = null ]; then
    echo "Google did not give an access token. The refresh token may have expired." >&2
    exit 1
fi
echo "::add-mask::$token"

api="https://www.googleapis.com"
upload="$(curl -sS --fail-with-body -X PUT -H "Authorization: Bearer $token" -H 'x-goog-api-version: 2' \
    -T "$zip" "$api/upload/chromewebstore/v1.1/items/$CWS_EXTENSION_ID")"
state="$(echo "$upload" | jq -r .uploadState)"
if [ "$state" != SUCCESS ]; then
    echo "Upload to the Chrome Web Store did not succeed: $state" >&2
    echo "$upload" | jq -r '.itemError[]?.error_detail' >&2
    exit 1
fi
echo "Uploaded Noti for Chrome $version."

# Without --fail, the store's explanation of a refusal stays in the output.
publish="$(curl -sS -w '\n%{http_code}' -X POST -H "Authorization: Bearer $token" -H 'x-goog-api-version: 2' -H 'Content-Length: 0' \
    "$api/chromewebstore/v1.1/items/$CWS_EXTENSION_ID/publish")"
code="${publish##*$'\n'}"
publish="${publish%$'\n'*}"
if [ "$code" != 200 ]; then
    echo "The Chrome Web Store refused to submit it for review (HTTP $code): $publish" >&2
    exit 1
fi
echo "Submitted for review: $(echo "$publish" | jq -c '.status')"
