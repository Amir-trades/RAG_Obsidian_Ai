#!/bin/zsh

cd "$(dirname "$0")" || exit 1

"./.venv/bin/python" -m src.backup
exit_code=$?

if [[ $exit_code -eq 0 ]]; then
    echo "Fertig! Deine Backups liegen unter: $HOME/Backups/Obsidian_Second_Brain"
fi
exit $exit_code
