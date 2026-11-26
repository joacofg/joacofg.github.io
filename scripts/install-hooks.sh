#!/usr/bin/env bash
# Installs git hooks that run scripts/check-public.sh: before every commit on
# the index, and before every push over the whole history of each ref being
# pushed (--history --rev), whichever branch is checked out.
# Honours core.hooksPath when it is set. Refuses to replace a hook it did not
# write; run it again at any time to refresh its own hooks.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
root=$(pwd)

hooks_dir=$(git config --get core.hooksPath || true)
if [[ -n "$hooks_dir" ]]; then
  case "$hooks_dir" in
    "~"/*) hooks_dir="$HOME/${hooks_dir#"~/"}" ;;
    /*) ;;
    *) hooks_dir="$root/$hooks_dir" ;;
  esac
else
  hooks_dir=$(git rev-parse --git-path hooks)
  case "$hooks_dir" in /*) ;; *) hooks_dir="$root/$hooks_dir" ;; esac
fi
mkdir -p "$hooks_dir"

marker='# installed by scripts/install-hooks.sh'

install_hook() {
  local name=$1 body=$2 target="$hooks_dir/$1"
  if [[ -e "$target" ]] && ! grep -qF "$marker" "$target"; then
    echo "install-hooks: $target exists and was not written by this script; leaving it alone." >&2
    echo "install-hooks: add a call to scripts/check-public.sh to it by hand." >&2
    return 1
  fi
  cat >"$target" <<EOF
#!/usr/bin/env bash
$marker
# Keeps private material out of the public repository.
guard="\$(git rev-parse --show-toplevel)/scripts/check-public.sh"
$body
EOF
  chmod +x "$target"
  echo "install-hooks: $target"
}

status=0
install_hook pre-commit 'exec bash "$guard"' || status=1
# git feeds a pre-push hook one line per ref: local ref, local sha, remote ref,
# remote sha. A deletion has an all-zero local sha and pushes nothing.
install_hook pre-push 'status=0
seen=0
while read -r _ref sha _rest; do
  case "$sha" in *[!0]*) ;; *) continue ;; esac
  seen=1
  bash "$guard" --history --rev "$sha" || status=1
done
if [[ $seen -eq 0 ]]; then bash "$guard" --history || status=1; fi
exit $status' || status=1
exit $status
