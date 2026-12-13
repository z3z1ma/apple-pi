#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 3 || ! $2 =~ ^[a-zA-Z0-9_-]+/[0-9a-f-]{36}$ ]]; then
  echo 'Usage: handoff.sh RETRY_KEY PEER_ID/UUID QUESTION' >&2
  exit 2
fi
url=$APPLE_PI_URL/api/tools
auth=(-H "Authorization: Bearer $APPLE_PI_TOKEN" -H 'Accept: application/json')
receipt=$(jq -nc --arg id "$1" --arg request "$2" --arg message "$3" '{id:$id,request:$request,message:$message}' |
  curl -sS --fail-with-body "${auth[@]}" -d @- "$url/send") || { echo "$receipt" >&2; exit 1; }
echo "$receipt" >&2
# The request can already be accepted by the time we register this wait.
jq -ec 'select(.id | type == "string") | {any:[{delivery:{id:.id}}],timeout_ms:60000}' <<< "$receipt" |
  curl -sS --fail-with-body "${auth[@]}" -d @- "$url/select" |
  jq -e '.reason.any[0].event.delivery // error(.error // "Unconfirmed: check delivery before sleeping")
         | if .status == "accepted" then . else error(.status) end'
