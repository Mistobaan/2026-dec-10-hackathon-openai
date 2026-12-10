#!/bin/sh

read -rs 'codex_key?OpenAI Platform API key: '; echo
printf '%s' "$codex_key" | codex login --with-api-key
unset codex_key
codex login status