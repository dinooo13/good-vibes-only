#!/bin/bash
# Read-only git wrapper for pr-guide investigation.
# Uses a strict allowlist of subcommands (`diff`, `log`, `show`) and read-only
# options prior to `--`, blocking write/exec flags such as `--output` / `-o`,
# `--ext-diff`, `--textconv`, `-c`, and any unknown options.
#
# Usage: scripts/git-ro.sh <worktree-dir> <diff|log|show> [args...]
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: git-ro.sh <worktree-dir> <diff|log|show> [args...]

Read-only git wrapper for pr-guide investigation.
Allows only `diff`, `log`, and `show` inside <worktree-dir> with an explicit
allowlist of read-only flags before `--`. Refuses `--output`, `-o`, `-c`,
`--ext-diff`, `--textconv`, and any unrecognized flag.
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

# Validate every option before `--` against an explicit per-subcommand allowlist.
after_dash=0
expect_int=0
for arg in "$@"; do
  if [ "$after_dash" -eq 1 ]; then
    continue
  fi
  if [ "$expect_int" -eq 1 ]; then
    if ! [[ "$arg" =~ ^[0-9]+$ ]]; then
      echo "git-ro.sh: expected non-negative integer argument, got '$arg'" >&2
      exit 2
    fi
    expect_int=0
    continue
  fi
  if [ "$arg" = "--" ]; then
    after_dash=1
    continue
  fi
  case "$arg" in
    -*)
      allowed=0
      case "$subcmd" in
        diff)
          case "$arg" in
            --stat|--numstat|--shortstat|--summary|--name-only|--name-status|--patch|-p|-u|--no-color|--no-ext-diff|--no-textconv|-w|--ignore-all-space|-b|--ignore-space-change|-M|-C|--find-renames|--find-copies|-z|--src-prefix=*|--dst-prefix=*)
              allowed=1 ;;
            *)
              if [[ "$arg" =~ ^(-U|--unified=)[0-9]+$ ]]; then
                allowed=1
              fi
              ;;
          esac
          ;;
        log)
          case "$arg" in
            --oneline|--stat|--numstat|--shortstat|--name-only|--name-status|--patch|-p|--no-color|--no-ext-diff|--no-textconv|--no-merges|--first-parent|--reverse|--graph|--decorate|--format=*|--pretty=*)
              allowed=1 ;;
            -n)
              allowed=1
              expect_int=1
              ;;
            *)
              if [[ "$arg" =~ ^(-n|--max-count=|-U|--unified=)[0-9]+$ ]] || [[ "$arg" =~ ^-[0-9]+$ ]]; then
                allowed=1
              fi
              ;;
          esac
          ;;
        show)
          case "$arg" in
            --stat|--numstat|--shortstat|--name-only|--name-status|--oneline|--no-patch|-s|--patch|-p|--no-color|--no-ext-diff|--no-textconv|--format=*|--pretty=*)
              allowed=1 ;;
            *)
              if [[ "$arg" =~ ^(-U|--unified=)[0-9]+$ ]]; then
                allowed=1
              fi
              ;;
          esac
          ;;
      esac
      if [ "$allowed" -ne 1 ]; then
        echo "git-ro.sh: refused option '$arg' for 'git $subcmd'" >&2
        exit 2
      fi
      ;;
  esac
done

if [ "$expect_int" -eq 1 ]; then
  echo "git-ro.sh: missing integer value after -n" >&2
  exit 2
fi

exec git -C "$dir" --no-pager \
  -c core.hooksPath=/dev/null \
  -c diff.external= \
  -c core.fsmonitor=false \
  "$subcmd" --no-ext-diff --no-textconv --no-color "$@"
