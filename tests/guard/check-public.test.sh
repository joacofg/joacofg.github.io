#!/usr/bin/env bash
# Tests scripts/check-public.sh against throwaway git repositories in a temp
# directory. Run: bash tests/guard/check-public.test.sh
# Fixtures are built at run time, so the repository's own guard never reads
# them as real hits.
set -euo pipefail

guard="$(cd "$(dirname "$0")/../.." && pwd)/scripts/check-public.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

passed=0
failed=0
ok() { passed=$((passed + 1)); echo "ok   $1"; }
not_ok() { failed=$((failed + 1)); echo "FAIL $1"; sed 's/^/     /' "$work/out"; }

g() { git -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"; }

# A fresh repository with one clean tracked file, committed. Prints its path.
new_repo() {
  local dir="$work/$1"
  mkdir -p "$dir/scripts"
  cp "$guard" "$dir/scripts/check-public.sh"
  printf 'A page about workflows and retries.\n' >"$dir/README.md"
  (cd "$dir" && g init -q && printf 'notes/\n.private-patterns\n' >>.git/info/exclude \
    && g add -A && g commit -q -m 'init')
  printf '%s' "$dir"
}

# Runs the guard in $1 with the rest as arguments. Sets $rc; output in $work/out.
run() {
  local dir=$1
  shift
  rc=0
  (cd "$dir" && bash scripts/check-public.sh "$@") >"$work/out" 2>&1 || rc=$?
}

# 1. A clean tree passes.
repo=$(new_repo clean)
run "$repo"
if [[ $rc -eq 0 ]] && grep -q 'check-public: ok' "$work/out"; then ok 'a clean tree passes'; else not_ok 'a clean tree passes'; fi

# 2. A tracked path that .git/info/exclude names fails, and is named.
repo=$(new_repo path)
mkdir -p "$repo/notes" && printf 'private\n' >"$repo/notes/plan.txt"
(cd "$repo" && g add -f notes/plan.txt)
run "$repo"
if [[ $rc -eq 1 ]] && grep -q 'notes/plan.txt' "$work/out"; then ok 'a tracked excluded path fails'; else not_ok 'a tracked excluded path fails'; fi

# 3. A pattern from .private-patterns fails, and its text is never printed.
repo=$(new_repo pattern)
secret=quuxvendor
printf '# a comment line\n\n%s\n' "$secret" >"$repo/.private-patterns"
printf 'We connect through %s here.\n' "$secret" >"$repo/page.txt"
(cd "$repo" && g add -A)
run "$repo"
if [[ $rc -eq 1 ]] && grep -q '.private-patterns:3' "$work/out" && grep -q 'page.txt' "$work/out" && ! grep -q "$secret" "$work/out"; then
  ok 'a pattern-file hit fails without echoing the pattern'
else
  not_ok 'a pattern-file hit fails without echoing the pattern'
fi

# 4. A count in digits next to a count word fails; a single digit and other
#    numbers pass.
repo=$(new_repo count)
printf 'It carries %s runs a day.\n' "$((1000 + 234))" >"$repo/page.txt"
(cd "$repo" && g add -A)
run "$repo"
if [[ $rc -eq 1 ]] && grep -q 'page.txt' "$work/out"; then ok 'a digit count fails'; else not_ok 'a digit count fails'; fi
printf 'Show all %s runs. Measured on %s prompts, %s tests.\n' 5 1,250 450 >"$repo/page.txt"
(cd "$repo" && g add -A)
run "$repo"
if [[ $rc -eq 0 ]]; then ok 'a single digit and other counted things pass'; else not_ok 'a single digit and other counted things pass'; fi

# 5. --history finds a hit that a later commit removed, and names the commit.
repo=$(new_repo history)
printf '%s\n' "$secret" >"$repo/.private-patterns"
printf 'Built on %s.\n' "$secret" >"$repo/page.txt"
(cd "$repo" && g add -A && g commit -q -m 'add page')
first=$(cd "$repo" && git rev-parse --short HEAD)
printf 'Built on a connector platform.\n' >"$repo/page.txt"
(cd "$repo" && g add -A && g commit -q -m 'reword page')
run "$repo"
if [[ $rc -eq 0 ]]; then ok 'the index passes once the hit is removed'; else not_ok 'the index passes once the hit is removed'; fi
run "$repo" --history
if [[ $rc -eq 1 ]] && grep -q "page.txt in $first" "$work/out" && ! grep -q "$secret" "$work/out"; then
  ok '--history names the first commit with the hit'
else
  not_ok '--history names the first commit with the hit'
fi

# 6. A tracked PDF with no pdftotext on the PATH stops the check (exit 2).
repo=$(new_repo pdf)
printf '%%PDF-1.4\n' >"$repo/cv.pdf"
(cd "$repo" && g add -A)
path_without=""
IFS=: read -r -a dirs <<<"$PATH"
for d in "${dirs[@]}"; do [[ -x "$d/pdftotext" ]] || path_without="${path_without:+$path_without:}$d"; done
rc=0
(cd "$repo" && PATH="$path_without" bash scripts/check-public.sh) >"$work/out" 2>&1 || rc=$?
if [[ $rc -eq 2 ]] && grep -q 'pdftotext is missing' "$work/out"; then ok 'a tracked PDF without pdftotext exits 2'; else not_ok 'a tracked PDF without pdftotext exits 2'; fi

# 7. --history --rev checks another branch's history while a clean one is checked out.
repo=$(new_repo rev)
printf '%s\n' "$secret" >"$repo/.private-patterns"
(cd "$repo" && g branch -q clean && g checkout -q -b dirty)
printf 'Built on %s.\n' "$secret" >"$repo/page.txt"
(cd "$repo" && g add -A && g commit -q -m 'add page' && g checkout -q clean)
run "$repo" --history
if [[ $rc -eq 0 ]]; then ok 'the clean branch passes --history'; else not_ok 'the clean branch passes --history'; fi
run "$repo" --history --rev dirty
if [[ $rc -eq 1 ]] && ! grep -q "$secret" "$work/out"; then
  ok '--history --rev fails on a branch that is not checked out'
else
  not_ok '--history --rev fails on a branch that is not checked out'
fi

# 8. The installed pre-push hook checks the refs being pushed, not HEAD.
cp "$(dirname "$guard")/install-hooks.sh" "$repo/scripts/install-hooks.sh"
git init -q --bare "$work/remote.git"
(cd "$repo" && bash scripts/install-hooks.sh >/dev/null && git remote add origin "$work/remote.git")
rc=0
(cd "$repo" && git push -q origin dirty:refs/heads/dirty) >"$work/out" 2>&1 || rc=$?
if [[ $rc -ne 0 ]] && ! git -C "$work/remote.git" rev-parse -q --verify refs/heads/dirty >/dev/null; then
  ok 'the pre-push hook refuses a dirty branch that is not checked out'
else
  not_ok 'the pre-push hook refuses a dirty branch that is not checked out'
fi
rc=0
(cd "$repo" && git push -q origin clean:refs/heads/clean) >"$work/out" 2>&1 || rc=$?
if [[ $rc -eq 0 ]]; then ok 'the pre-push hook lets a clean branch through'; else not_ok 'the pre-push hook lets a clean branch through'; fi

echo "$passed passed, $failed failed"
[[ $failed -eq 0 ]]
