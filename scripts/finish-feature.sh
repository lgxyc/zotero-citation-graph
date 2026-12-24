#!/usr/bin/env bash
set -euo pipefail
stop() { echo "Stopped: $*" >&2; exit 1; }
[[ $# == 1 && $1 =~ ^[1-9][0-9]*$ ]] || stop "Usage: bash scripts/finish-feature.sh PR_NUMBER"
pr=$1
cd "$(git rev-parse --show-toplevel)"
[[ $(git symbolic-ref --short HEAD) == main ]] || stop "Run from the main worktree"
origin=$(git remote get-url origin)
[[ $(git remote get-url --push --all origin) == "$origin" ]] || stop "Different fetch and push destinations"
GH_REPO=$(gh repo view "$origin" --json nameWithOwner --jq .nameWithOwner)
export GH_REPO
[[ -n $GH_REPO ]] || stop "Cannot identify origin"

read_pr() {
    local data
    data=$(gh api "repos/$GH_REPO/pulls/$pr" --jq '[.merged,.base.ref,(.head.repo.id == .base.repo.id),.head.ref,.head.sha,.merge_commit_sha] | map(tostring) | join(" ")')
    read -r merged base same branch tip result <<< "$data"
    [[ $base == main && $same == true && $branch =~ ^feat/[a-zA-Z0-9_-]+$ && $tip =~ ^[0-9a-f]{40}$ ]] ||
        stop "Expected a same-repository feat/<slug> PR targeting main"
}
clean() {
    local changes
    changes=$(git -C "$1" status --porcelain --untracked-files=all --ignore-submodules=none)
    [[ -z $changes ]] || stop "Uncommitted changes in $1: $changes"
}
check_local() {
    [[ $(git symbolic-ref --short HEAD) == main ]] || stop "Main worktree switched branches"
    clean "$PWD"
    [[ $(git rev-parse "refs/heads/$branch") == "$tip" ]] || stop "Local $branch differs from PR #$pr"
    [[ -d $wt && ! -L $wt && $(git -C "$wt" symbolic-ref --short HEAD) == "$branch" &&
       $(git -C "$wt" rev-parse --path-format=absolute --git-common-dir) == "$(git rev-parse --path-format=absolute --git-common-dir)" ]] ||
        stop "Cannot confirm worktree $wt for $branch"
    [[ $(git -C "$wt" rev-parse --show-toplevel) == "$wt" ]] || stop "Unexpected worktree path"
    clean "$wt"
}
read_pr
wt="$PWD/.agents/worktrees/${branch#feat/}"
check_local
if [[ $merged == false ]]; then
    expected="$branch $tip"
    gh pr checks "$pr" --required
    gh pr merge "$pr" --merge --match-head-commit "$tip" --delete-branch=false --subject "chore: merge $branch (#$pr)"
    read_pr
    [[ "$branch $tip" == "$expected" ]] || stop "PR head changed"
fi
[[ $merged == true && $result =~ ^[0-9a-f]{40}$ ]] || stop "PR #$pr is not confirmed merged"
git fetch origin refs/heads/main:refs/remotes/origin/main
git merge-base --is-ancestor "$result" origin/main || stop "Merge commit $result missing from origin/main"
git merge-base --is-ancestor main origin/main || stop "Local main has independent commits"
check_local
git merge --ff-only origin/main
[[ $(git rev-parse main) == "$(git rev-parse origin/main)" ]] || stop "main is out of sync"
git branch --no-merged main
if ! git merge-base --is-ancestor "$tip" main; then
    tree=$(git merge-tree --write-tree "$result^1" "$tip")
    [[ $tree == "$(git rev-parse "$result^{tree}")" ]] || stop "Cannot verify squash result $result"
    stop "Verified squash tree at $result. Retaining $branch, origin/$branch and $wt because the tip is not an ancestor of main"
fi
ref="refs/heads/$branch"
remote=$(git ls-remote --heads origin "$ref")
check_local
if [[ -n $remote ]]; then
    [[ $remote == "$tip"$'\t'"$ref" ]] || stop "Remote $branch differs from PR #$pr"
    # A lease makes deletion conditional on the server still seeing the reviewed tip.
    git push --force-with-lease="$ref:$tip" origin ":$ref"
fi
check_local
git worktree remove "$wt"
git branch -d "$branch"
remote=$(git ls-remote --heads origin "$ref")
trees=$(git worktree list --porcelain)
[[ -z $remote && ! -e $wt && $trees != *"worktree $wt"$'\n'* ]] || stop "Remote branch or worktree remains"
if git show-ref --verify --quiet "$ref"; then stop "Local $branch remains"; fi
echo "Verified main and removal of $branch, origin/$branch and $wt"
