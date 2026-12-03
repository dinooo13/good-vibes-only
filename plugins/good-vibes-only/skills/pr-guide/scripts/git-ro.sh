#!/bin/bash
# Read-only git wrapper for pr-guide investigation.
# Allows only `git diff`, `git log`, and `git show`, and blocks write flags
# such as `--output` / `-o` and external diff / config overrides.
#
# Usage: scripts/git-ro.sh <worktree-dir> <diff|log|show> [args...]
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: git-ro.sh <worktree-dir> <diff|log|show> [args...]

Read-only git wrapper for pr-guide investigation.
Allows only `diff`, `log`, and `show` inside <worktree-dir>, and refuses
write-capable or command-executing options (--output, -o, --ext-diff,
--textconv, -c, --config-env, --exec-path, --git-dir, --work-tree).
EOF
}

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  usage
  exit 0
fi

if [ "$#" -lt 2 ]; then
  usage >&2
  exit 2
fi

dir=$1
subcmd=$2
shift 2

if [ ! -d "$dir" ]; then
  echo "git-ro.sh: directory not found: $dir" >&2
  exit 2
fi

case "$subcmd" in
  diff|log|show) ;;
  *)
    echo "git-ro.sh: refused subcommand '$subcmd' (only diff, log, and show are allowed)" >&2
    exit 2
    ;;
esac

# Inspect all arguments prior to `--` and block output/config/exec flags.
after_dash=0
for arg in "$@"; do
  if [ "$after_dash" -eq 1 ]; then
    continue
  fi
  if [ "$arg" = "--" ]; then
    after_dash=1
    continue
  fi
  case "$arg" in
    --output|--output=*|-o|-o*)
      echo "git-ro.sh: refused write option '$arg'" >&2
      exit 2
      ;;
    --ext-diff|--textconv|--exec-path|--exec-path=*|--git-dir|--git-dir=*|--work-tree|--work-tree=*|--config-env|--config-env=*|-c)
      echo "git-ro.sh: refused option '$arg'" >&2
      exit 2
      ;;
  esac
done

exec git -C "$dir" --no-pager \
  -c core.hooksPath=/dev/null \
  -c diff.external= \
  -c core.fsmonitor=false \
  "$subcmd" --no-ext-diff --no-textconv --no-color "$@"
