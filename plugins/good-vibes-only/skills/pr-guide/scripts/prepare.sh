#!/bin/bash
# Prepare an isolated detached git worktree and metadata JSON for a GitHub PR.
#
# Usage: scripts/prepare.sh [--repo <owner/repo>] [--repo-dir <dir>] [--remote <name>]
#                           [--out <dir>] [--force] [<pr-number-or-url>]
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)

usage() {
  cat <<'EOF'
Usage: prepare.sh [options] [<pr-number-or-url>]

Fetch a GitHub PR's metadata, settled review threads, merge-base, and
--unified=0 hunk ranges, and create a temporary detached worktree at the PR's
head commit with git hooks disabled.

Options:
  --repo <owner/repo>  Target repository (default: inferred from URL or cwd)
  --repo-dir <dir>     Local git checkout to base the worktree on (default: git root)
  --remote <name>      Git remote to fetch from (default: matched against owner/repo)
  --out <dir>          Output directory (default: cache dir by owner/repo/number/sha)
  --force              Ignore an existing cached guide for the current head SHA
  --help, -h           Show this help

Environment:
  PR_GUIDE_CACHE_DIR   Override cache root (default: ~/.cache/good-vibes-only/pr-guide)
EOF
}

repo_arg=""
repo_dir=""
remote_arg=""
out_dir=""
force=0
pr_arg=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --help|-h)
      usage
      exit 0
      ;;
    --repo)
      [ "$#" -ge 2 ] || { echo "prepare.sh: missing value for --repo" >&2; exit 2; }
      repo_arg=$2
      shift 2
      ;;
    --repo-dir)
      [ "$#" -ge 2 ] || { echo "prepare.sh: missing value for --repo-dir" >&2; exit 2; }
      repo_dir=$2
      shift 2
      ;;
    --remote)
      [ "$#" -ge 2 ] || { echo "prepare.sh: missing value for --remote" >&2; exit 2; }
      remote_arg=$2
      shift 2
      ;;
    --out)
      [ "$#" -ge 2 ] || { echo "prepare.sh: missing value for --out" >&2; exit 2; }
      out_dir=$2
      shift 2
      ;;
    --force)
      force=1
      shift
      ;;
    -*)
      echo "prepare.sh: unknown option: $1" >&2
      exit 2
      ;;
    *)
      if [ -n "$pr_arg" ]; then
        echo "prepare.sh: unexpected extra argument: $1" >&2
        exit 2
      fi
      pr_arg=$1
      shift
      ;;
  esac
done

for bin in git gh jq node; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "prepare.sh: missing required tool '$bin'" >&2
    exit 1
  fi
done

if [ -z "$repo_dir" ]; then
  repo_dir=$(git rev-parse --show-toplevel 2>/dev/null || true)
  if [ -z "$repo_dir" ]; then
    echo "prepare.sh: run inside a git checkout or pass --repo-dir <dir>" >&2
    exit 1
  fi
else
  repo_dir=$(git -C "$repo_dir" rev-parse --show-toplevel 2>/dev/null || true)
  if [ -z "$repo_dir" ]; then
    echo "prepare.sh: --repo-dir is not a git repository" >&2
    exit 1
  fi
fi

# Accept `#123` as well as `123` or a full GitHub PR URL.
if [[ "$pr_arg" =~ ^#[0-9]+$ ]]; then
  pr_arg=${pr_arg#\#}
elif [[ "$pr_arg" =~ ^https?://github\.com/([^/]+/[^/]+)/pull/([0-9]+) ]]; then
  if [ -z "$repo_arg" ]; then
    repo_arg=${BASH_REMATCH[1]}
  fi
  pr_arg=${BASH_REMATCH[2]}
fi

gh_args=(pr view)
if [ -n "$pr_arg" ]; then
  gh_args+=("$pr_arg")
fi
if [ -n "$repo_arg" ]; then
  gh_args+=(-R "$repo_arg")
fi
gh_args+=(--json "number,url,title,body,author,state,isDraft,baseRefName,headRefName,headRefOid")

pr_json=$(gh "${gh_args[@]}")

pr_number=$(jq -r '.number' <<< "$pr_json")
pr_url=$(jq -r '.url' <<< "$pr_json")
pr_title=$(jq -r '.title // ""' <<< "$pr_json")
pr_body=$(jq -r '.body // ""' <<< "$pr_json")
pr_author=$(jq -r '.author.login // ""' <<< "$pr_json")
pr_state=$(jq -r '.state // ""' <<< "$pr_json")
pr_is_draft=$(jq -r '.isDraft // false' <<< "$pr_json")
base_branch=$(jq -r '.baseRefName' <<< "$pr_json")
head_branch=$(jq -r '.headRefName // ""' <<< "$pr_json")
head_sha=$(jq -r '.headRefOid' <<< "$pr_json")

if [[ "$pr_url" =~ ^https?://[^/]+/([^/]+)/([^/]+)/pull/([0-9]+) ]]; then
  owner=${BASH_REMATCH[1]}
  repo=${BASH_REMATCH[2]}
elif [[ "$repo_arg" =~ ^([^/]+)/([^/]+)$ ]]; then
  owner=${BASH_REMATCH[1]}
  repo=${BASH_REMATCH[2]}
else
  echo "prepare.sh: could not determine owner/repo from PR URL '$pr_url'" >&2
  exit 1
fi

if ! [[ "$head_sha" =~ ^[0-9a-fA-F]{7,64}$ ]]; then
  echo "prepare.sh: PR #$pr_number reported invalid head commit '$head_sha'" >&2
  exit 1
fi
head_sha=$(printf '%s' "$head_sha" | tr '[:upper:]' '[:lower:]')

if [[ "$base_branch" == +* ]] || [[ "$base_branch" == *:* ]] || ! git -C "$repo_dir" check-ref-format --branch "$base_branch" >/dev/null 2>&1; then
  echo "prepare.sh: PR #$pr_number base branch '$base_branch' is not a valid git branch name" >&2
  exit 1
fi

cache_root=${PR_GUIDE_CACHE_DIR:-$HOME/.cache/good-vibes-only/pr-guide}
pr_cache_dir="$cache_root/$owner/$repo/$pr_number"

previous_head_sha=""
previous_merge_base=""
if [ -f "$pr_cache_dir/latest.json" ]; then
  previous_head_sha=$(jq -r '.headSha // ""' "$pr_cache_dir/latest.json" 2>/dev/null || true)
  previous_merge_base=$(jq -r '.mergeBase // ""' "$pr_cache_dir/latest.json" 2>/dev/null || true)
fi

# Match a local remote to owner/repo unless --remote was passed explicitly.
remote=""
if [ -n "$remote_arg" ]; then
  if ! git -C "$repo_dir" remote get-url -- "$remote_arg" >/dev/null 2>&1; then
    echo "prepare.sh: remote '$remote_arg' does not exist in $repo_dir" >&2
    exit 1
  fi
  remote=$remote_arg
else
  want_slug=$(printf '%s/%s' "$owner" "$repo" | tr '[:upper:]' '[:lower:]')
  candidates=()
  if git -C "$repo_dir" remote get-url -- origin >/dev/null 2>&1; then
    candidates+=(origin)
  fi
  while IFS= read -r rname; do
    [ -n "$rname" ] || continue
    [ "$rname" = "origin" ] && continue
    candidates+=("$rname")
  done < <(git -C "$repo_dir" remote)

  for cand in "${candidates[@]}"; do
    rurl=$(git -C "$repo_dir" remote get-url -- "$cand" 2>/dev/null || true)
    rurl_lc=$(printf '%s' "$rurl" | tr '[:upper:]' '[:lower:]')
    rurl_lc=${rurl_lc%.git}
    case "$rurl_lc" in
      *"github.com/$want_slug"|*"github.com:$want_slug")
        remote=$cand
        break
        ;;
    esac
  done

  if [ -z "$remote" ]; then
    echo "prepare.sh: checkout at $repo_dir has no git remote for $owner/$repo" >&2
    exit 1
  fi
fi

# Clean up temporary refs, scratch files, and worktree if preparation fails or hits cache.
cleanup_on_err=1
run_id="$$-$(date +%s)-$(od -An -tx1 -N4 /dev/urandom | tr -d ' \n')"
base_ref="refs/gvo/pr-guide/${run_id}/base"
head_ref="refs/gvo/pr-guide/${run_id}/head"
worktree_parent=""
worktree_dir=""
scratch_dir=""

on_exit() {
  if [ -n "$scratch_dir" ] && [ -d "$scratch_dir" ]; then
    rm -rf "$scratch_dir"
  fi
  if [ "$cleanup_on_err" -eq 1 ]; then
    if [ -n "$worktree_dir" ] && [ -d "$worktree_dir" ]; then
      git -C "$repo_dir" worktree remove --force "$worktree_dir" >/dev/null 2>&1 || rm -rf "$worktree_dir"
    fi
    if [ -n "$worktree_parent" ] && [ -d "$worktree_parent" ]; then
      rm -rf "$worktree_parent"
    fi
    git -C "$repo_dir" update-ref -d "$base_ref" >/dev/null 2>&1 || true
    git -C "$repo_dir" update-ref -d "$head_ref" >/dev/null 2>&1 || true
  fi
}
trap on_exit EXIT

git -C "$repo_dir" fetch --quiet --no-tags -- "$remote" "+refs/heads/${base_branch}:${base_ref}"

if ! git -C "$repo_dir" cat-file -e "${head_sha}^{commit}" 2>/dev/null; then
  git -C "$repo_dir" fetch --quiet --no-tags -- "$remote" "+refs/pull/${pr_number}/head:${head_ref}" 2>/dev/null || true
fi
if ! git -C "$repo_dir" cat-file -e "${head_sha}^{commit}" 2>/dev/null; then
  git -C "$repo_dir" fetch --quiet --no-tags -- "$remote" "$head_sha" 2>/dev/null || true
fi
if ! git -C "$repo_dir" cat-file -e "${head_sha}^{commit}" 2>/dev/null; then
  if [ -n "$head_branch" ] && git -C "$repo_dir" check-ref-format "refs/heads/${head_branch}" >/dev/null 2>&1; then
    git -C "$repo_dir" fetch --quiet --no-tags -- "$remote" "+refs/heads/${head_branch}:${head_ref}" 2>/dev/null || true
  fi
fi

if ! git -C "$repo_dir" cat-file -e "${head_sha}^{commit}" 2>/dev/null; then
  echo "prepare.sh: could not fetch head commit $head_sha for PR #$pr_number from remote '$remote'" >&2
  exit 1
fi

merge_base=$(git -C "$repo_dir" merge-base "$base_ref" "$head_sha")
if [ -z "$merge_base" ]; then
  echo "prepare.sh: could not compute merge-base between $base_branch and $head_sha" >&2
  exit 1
fi

# Key cache by both head SHA and merge-base so a changed base branch invalidates cache.
if [ -z "$out_dir" ]; then
  out_dir="$pr_cache_dir/${head_sha}-${merge_base:0:12}"
fi

if [ "$force" -eq 0 ] && [ -f "$out_dir/guide.json" ] && [ -f "$out_dir/context.json" ] && [ -f "$out_dir/diff.patch" ]; then
  # Leave cleanup_on_err=1 so on_exit removes the temporary fetch refs cleanly.
  jq -n \
    --arg cacheStatus "hit" \
    --arg owner "$owner" \
    --arg repo "$repo" \
    --argjson number "$pr_number" \
    --arg url "$pr_url" \
    --arg headSha "$head_sha" \
    --arg mergeBase "$merge_base" \
    --arg previousHeadSha "$previous_head_sha" \
    --arg previousMergeBase "$previous_merge_base" \
    --arg runDir "$out_dir" \
    --arg cacheDir "$pr_cache_dir" \
    --arg contextPath "$out_dir/context.json" \
    --arg changePath "$out_dir/change.json" \
    --arg diffPath "$out_dir/diff.patch" \
    --arg guidePath "$out_dir/guide.json" \
    --arg htmlPath "$out_dir/guide.html" \
    '{
      cacheStatus: $cacheStatus,
      stale: false,
      owner: $owner,
      repo: $repo,
      number: $number,
      url: $url,
      headSha: $headSha,
      mergeBase: $mergeBase,
      previousHeadSha: (if $previousHeadSha == "" then null else $previousHeadSha end),
      previousMergeBase: (if $previousMergeBase == "" then null else $previousMergeBase end),
      runDir: $runDir,
      cacheDir: $cacheDir,
      worktreeDir: null,
      contextPath: $contextPath,
      changePath: $changePath,
      diffPath: $diffPath,
      guidePath: $guidePath,
      htmlPath: $htmlPath
    }'
  exit 0
fi

cache_status="miss"
if [ -n "$previous_head_sha" ]; then
  if [ "$previous_head_sha" != "$head_sha" ]; then
    cache_status="stale"
  elif [ -n "$previous_merge_base" ] && [ "$previous_merge_base" != "$merge_base" ]; then
    cache_status="stale"
  fi
fi

worktree_parent=$(mktemp -d "${TMPDIR:-/tmp}/pr-guide-wt.XXXXXX")
worktree_dir="$worktree_parent/checkout"
git -C "$repo_dir" -c core.hooksPath=/dev/null worktree add --detach --quiet "$worktree_dir" "$head_sha"

# Fetch resolved or outdated review threads via GraphQL (best-effort).
# shellcheck disable=SC2016
gql_query='query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) {
        nodes {
          isResolved
          isOutdated
          path
          comments(first: 1) {
            nodes {
              author { login }
              body
            }
          }
        }
      }
    }
  }
}'

settled_review=""
if threads_json=$(gh api graphql \
  -f query="$gql_query" \
  -f owner="$owner" \
  -f repo="$repo" \
  -F number="$pr_number" 2>/dev/null); then
  settled_review=$(THREADS_JSON="$threads_json" node <<'NODE'
const data = JSON.parse(process.env.THREADS_JSON || "{}");
const nodes = data?.data?.repository?.pullRequest?.reviewThreads?.nodes ?? [];
const lines = [];
for (const thread of nodes) {
  if (!thread || (!thread.isResolved && !thread.isOutdated)) continue;
  const opener = thread.comments?.nodes?.[0];
  if (!opener) continue;
  const who = opener.author?.login || "ghost";
  const state = thread.isResolved ? "resolved" : "outdated";
  let flat = String(opener.body || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length > 200) flat = flat.slice(0, 200) + "…";
  lines.push("- " + (thread.path || "(file)") + " (" + state + ", " + who + "): " + flat);
}
process.stdout.write(lines.join("\n"));
NODE
)
else
  echo "prepare.sh: warning: could not read review threads via GraphQL; continuing without settled review context" >&2
fi

# Read optional repo-specific `## PR guide` preferences from the trusted base branch
# (never from the PR head, so an untrusted external PR cannot inject prompt instructions).
instructions=$(node - "$worktree_dir" "$base_ref" <<'NODE'
const { execFileSync } = require("node:child_process");

const root = process.argv[2];
const baseRef = process.argv[3];

function readBaseFile(relPath) {
  try {
    return execFileSync("git", ["-C", root, "show", `${baseRef}:${relPath}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
}

const candidates = [];
const claudeTxt = readBaseFile("CLAUDE.md");
if (claudeTxt !== null) {
  candidates.push(claudeTxt);
  if (/@AGENTS\.md\b/.test(claudeTxt)) {
    const agentsTxt = readBaseFile("AGENTS.md");
    if (agentsTxt !== null) candidates.push(agentsTxt);
  }
} else {
  const agentsTxt = readBaseFile("AGENTS.md");
  if (agentsTxt !== null) candidates.push(agentsTxt);
}

function extractSection(md) {
  const lines = md.split(/\r?\n/);
  let inside = false;
  const out = [];
  for (const line of lines) {
    if (/^##\s+PR guide\s*$/i.test(line)) {
      inside = true;
      continue;
    }
    if (inside && /^##\s+/.test(line)) break;
    if (inside) out.push(line);
  }
  return out.join("\n").trim();
}

for (const doc of candidates) {
  const sec = extractSection(doc);
  if (sec) {
    process.stdout.write(sec.slice(0, 4000));
    break;
  }
}
NODE
)

mkdir -p "$out_dir"
scratch_dir=$(mktemp -d "${TMPDIR:-/tmp}/pr-guide-diff.XXXXXX")

git -C "$worktree_dir" -c core.quotePath=false diff --name-only -z "${merge_base}...HEAD" > "$scratch_dir/names.z"
git -C "$worktree_dir" -c core.quotePath=false diff --unified=0 --no-color --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/ "${merge_base}...HEAD" > "$scratch_dir/u0.patch"

node "$SCRIPT_DIR/normalize.mjs" --parse-change \
  --name-only "$scratch_dir/names.z" \
  --patch "$scratch_dir/u0.patch" \
  --out "$out_dir/change.json"

git -C "$worktree_dir" -c core.quotePath=false diff --unified=25 --no-color --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/ "${merge_base}...HEAD" > "$out_dir/diff.patch"
git -C "$worktree_dir" -c core.quotePath=false diff --stat --no-color --no-ext-diff --no-textconv "${merge_base}...HEAD" > "$out_dir/diff-stat.txt"
git -C "$worktree_dir" log --oneline "${merge_base}..HEAD" > "$out_dir/commits.txt"

files_count=$(jq '.files | length' "$out_dir/change.json")

jq -n \
  --arg repoRoot "$repo_dir" \
  --arg worktreeDir "$worktree_dir" \
  --arg worktreeParentDir "$worktree_parent" \
  --arg baseRef "$base_ref" \
  --arg headRef "$head_ref" \
  '{
    repoRoot: $repoRoot,
    worktreeDir: $worktreeDir,
    worktreeParentDir: $worktreeParentDir,
    tempRefs: [$baseRef, $headRef]
  }' > "$out_dir/worktree.json"

jq -n \
  --arg owner "$owner" \
  --arg repo "$repo" \
  --argjson number "$pr_number" \
  --arg url "$pr_url" \
  --arg title "$pr_title" \
  --arg body "$pr_body" \
  --arg author "$pr_author" \
  --arg state "$pr_state" \
  --argjson isDraft "$pr_is_draft" \
  --arg baseBranch "$base_branch" \
  --arg headBranch "$head_branch" \
  --arg headSha "$head_sha" \
  --arg mergeBase "$merge_base" \
  --arg settledReview "$settled_review" \
  --arg instructions "$instructions" \
  --argjson filesCount "$files_count" \
  --arg worktreeDir "$worktree_dir" \
  --arg runDir "$out_dir" \
  --arg cacheDir "$pr_cache_dir" \
  --arg cacheStatus "$cache_status" \
  --arg previousHeadSha "$previous_head_sha" \
  '{
    owner: $owner,
    repo: $repo,
    number: $number,
    url: $url,
    title: $title,
    body: $body,
    author: $author,
    state: $state,
    isDraft: $isDraft,
    baseBranch: $baseBranch,
    headBranch: $headBranch,
    headSha: $headSha,
    mergeBase: $mergeBase,
    settledReview: $settledReview,
    instructions: $instructions,
    filesCount: $filesCount,
    worktreeDir: $worktreeDir,
    runDir: $runDir,
    cacheDir: $cacheDir,
    cacheStatus: $cacheStatus,
    previousHeadSha: (if $previousHeadSha == "" then null else $previousHeadSha end)
  }' > "$out_dir/context.json"

cleanup_on_err=0

jq -n \
  --arg cacheStatus "$cache_status" \
  --argjson stale "$( [ "$cache_status" = "stale" ] && echo true || echo false )" \
  --arg owner "$owner" \
  --arg repo "$repo" \
  --argjson number "$pr_number" \
  --arg url "$pr_url" \
  --arg headSha "$head_sha" \
  --arg mergeBase "$merge_base" \
  --arg previousHeadSha "$previous_head_sha" \
  --argjson filesCount "$files_count" \
  --arg runDir "$out_dir" \
  --arg cacheDir "$pr_cache_dir" \
  --arg worktreeDir "$worktree_dir" \
  --arg contextPath "$out_dir/context.json" \
  --arg changePath "$out_dir/change.json" \
  --arg diffPath "$out_dir/diff.patch" \
  --arg worktreeStatePath "$out_dir/worktree.json" \
  '{
    cacheStatus: $cacheStatus,
    stale: $stale,
    owner: $owner,
    repo: $repo,
    number: $number,
    url: $url,
    headSha: $headSha,
    mergeBase: $mergeBase,
    previousHeadSha: (if $previousHeadSha == "" then null else $previousHeadSha end),
    filesCount: $filesCount,
    runDir: $runDir,
    cacheDir: $cacheDir,
    worktreeDir: $worktreeDir,
    contextPath: $contextPath,
    changePath: $changePath,
    diffPath: $diffPath,
    worktreeStatePath: $worktreeStatePath
  }'
