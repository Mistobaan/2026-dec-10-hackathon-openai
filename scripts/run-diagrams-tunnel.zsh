#!/bin/zsh
set -eu
unsetopt xtrace

client=/tmp/diagram-assets.fHcoOE/client/tunnel-client
node=/opt/homebrew/bin/node
server=/Users/fmilo/workspace/projects/2026-dec-10-hackathon-openai/diagrams/src/server.js
export CONTROL_PLANE_TUNNEL_ID=tunnel_6b1aeb518c588191bd5d54a24106fb8c

[[ -x "$client" && -x "$node" && -r "$server" ]] || {
  print -u2 'Missing tunnel client, Node executable, or diagram server.'
  exit 1
}

if [[ -z ${CONTROL_PLANE_API_KEY:-} ]]; then
  IFS= read -rs 'CONTROL_PLANE_API_KEY?Tunnel runtime key: ' </dev/tty
  print -u2
fi
[[ -n "$CONTROL_PLANE_API_KEY" ]] || { print -u2 'A runtime key is required.'; exit 1; }
export CONTROL_PLANE_API_KEY

"$client" doctor --mcp-command "$node $server" --explain
exec "$client" run --mcp-command "$node $server"
