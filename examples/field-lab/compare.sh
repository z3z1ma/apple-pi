#!/usr/bin/env bash
# One fresh notebook per run. The CLI handles local authentication.
set -euo pipefail
if (( $# < 4 || $# > 11 )); then
  echo 'Usage: compare.sh TASK_DIR ZONE UTC PEER_ID [up to 7 more peer IDs]' >&2
  exit 2
fi
dir=$1
params=$(jq -nc --arg zone "$2" --arg utc "$3" '{zone:$zone,utc:$utc}')
shift 3
for peer in "$@"; do
  [[ $peer =~ ^[a-zA-Z0-9_-]{1,64}$ ]] || { echo 'Use roster IDs.' >&2; exit 2; }
done
here=$(dirname "$0")
revision=sha256:$(shasum -a 256 < "$here/clock-probe.sh" | cut -d ' ' -f1)
mkdir "$dir/samples"
mkdir -p "$dir/instruments"
cp -n "$here/clocks.json" "$dir/instruments/"

sample() {
  local peer=$1 file=$dir/samples/$2
  # Pin what we reviewed here, never a digest supplied by the peer.
  apple-pi operations clock-probe --host "$peer" |
    jq -e --arg rev "$revision" '.revision == $rev' >/dev/null
  apple-pi operation clock-probe --host "$peer" --revision "$revision" "$params" |
    jq -e --arg peer "$peer" --arg revision "$revision" --argjson input "$params" '
      .text | fromjson | {offset,node,tzdb} | select(all(.[]; type == "string" and length < 64))
      | . + $input + {peer:$peer,revision:$revision}' > "$file.tmp"
  mv "$file.tmp" "$file.json"
}

pids=()
for peer in "$@"; do
  sample "$peer" "${#pids[@]}" &
  pids+=("$!")
done
failed=0
for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
if (( failed )); then echo 'Incomplete experiment; kept successful samples.' >&2; exit 1; fi
jq -s 'group_by(.offset) | map({offset:.[0].offset, peers:map(.peer)})' "$dir"/samples/*.json
