#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
script=$root/scripts/finish-feature.sh
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
export GIT_CONFIG_GLOBAL="$sandbox/gitconfig" HOME="$sandbox" GIT_CONFIG_NOSYSTEM=1 GIT_ALLOW_PROTOCOL=file
export PATH="$sandbox:$PATH"
git config --global init.defaultBranch main
git config --global user.name Tester
git config --global user.email tester@example.invalid

cat >"$sandbox/gh" <<'STUB'
#!/usr/bin/env bash
set -eu
case "$1 $2" in
  "repo view") echo example/repo ;;
  "api repos/example/repo/pulls/42")
    merged=false
    if [[ -e "$fixture/merged" ]]; then merged=true; fi
    echo "$merged main true feat/demo $head $merge"
    ;;
  "pr checks")
    [[ $3 == 42 && $4 == --required ]]
    touch "$fixture/checked"
    if [[ $scenario == failed ]]; then echo "CI failed" >&2; exit 1; fi ;;
  "pr merge")
    [[ $3 == 42 ]]
    touch "$fixture/requested"
    if [[ $scenario != pending ]]; then
      git -C "$fixture/server" push -q origin main
      touch "$fixture/merged"
    fi
    ;;
  *) echo "Unexpected gh invocation: $*" >&2; exit 1 ;;
esac
STUB
chmod +x "$sandbox/gh"

# Exercise the same npm entry point used before a push, with a local-only origin.
(
  cd "$sandbox"
  git init -q -b main preflight
  cd preflight
  mkdir scripts
  cp "$root/package.json" .
  cp "$root/scripts/check-changes.mjs" scripts/
  git add .
  git commit -qm Base
  git remote add origin .
  git checkout -qb feat/check
  git commit -qm "fix: preserve selection" --allow-empty
  npm run feature:check
  git commit -qm "Invalid subject" --allow-empty
  invalid=$(git rev-parse HEAD)
  git commit -qm "test: cover selection" --allow-empty
  if npm run feature:check >../check.log 2>&1; then exit 1; fi
  grep -q "$invalid: Use a subject" ../check.log
)

for scenario in clean dirty pending failed advanced squash; do
  export scenario fixture="$sandbox/$scenario"
  mkdir "$fixture"
  cd "$fixture"
  git init -q --bare -b main origin.git
  git clone -q origin.git client
  cd client
  echo '.agents/worktrees/' >.gitignore
  git add .gitignore
  git commit -qm Base
  git push -q -u origin main
  tree=.agents/worktrees/demo
  git worktree add -q -b feat/demo "$tree"
  echo added >"$tree/feature"
  git -C "$tree" add feature
  git -C "$tree" commit -qm Feature
  git -C "$tree" push -qu origin feat/demo
  head=$(git rev-parse feat/demo)
  export head

  git clone -q ../origin.git ../server
  if [[ $scenario == squash ]]; then
    git -C ../server merge -q --squash origin/feat/demo
    git -C ../server commit -qm Squash
  else
    git -C ../server merge -q --no-ff -m Merge origin/feat/demo
  fi
  merge=$(git -C ../server rev-parse HEAD)
  export merge
  case $scenario in
    dirty) echo unsaved >"$tree/notes" ;;
    advanced)
      git -C ../server checkout -q feat/demo
      git -C ../server commit -qm Later --allow-empty
      git -C ../server push -q origin feat/demo ;;
  esac
  remote=$(git ls-remote origin refs/heads/feat/demo)
  if [[ $scenario != clean && $scenario != pending && $scenario != failed ]]; then
    git -C ../server push -q origin main
    touch ../merged
  fi

  status=0
  bash "$script" 42 >../log 2>&1 || status=$?
  cat ../log
  if [[ $scenario == clean ]]; then
    [[ $status == 0 && -f ../checked && -f ../requested && ! -e $tree ]]
    [[ $(git rev-parse main) == "$merge" ]]
    [[ -z $(git ls-remote origin refs/heads/feat/demo) ]]
    [[ -z $(git branch --list feat/demo) ]]
    [[ $(git worktree list --porcelain | grep -c '^worktree ') == 1 ]]
  else
    [[ $status != 0 && -s ../log && -f $tree/feature ]]
    [[ $(git rev-parse feat/demo) == "$head" ]]
    [[ $(git ls-remote origin refs/heads/feat/demo) == "$remote" ]]
    case $scenario in
      failed)
        grep -q 'CI failed' ../log
        [[ -f ../checked && ! -e ../requested ]] ;;
      dirty)
        grep -q 'Uncommitted changes' ../log
        [[ $(cat "$tree/notes") == unsaved ]] ;;
      pending)
        grep -q 'not confirmed merged' ../log
        [[ -f ../requested ]] ;;
      advanced) grep -q 'Remote feat/demo differs' ../log ;;
      squash) grep -q "Verified squash tree at $merge" ../log ;;
    esac
  fi
  echo "Passed: $scenario"
done
