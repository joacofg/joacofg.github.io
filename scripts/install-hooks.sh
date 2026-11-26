#!/usr/bin/env bash
# Installs git hooks that run scripts/check-public.sh: before every commit on
# the index, and before every push over the whole history (--history).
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
  local name=$1 args=$2 target="$hooks_dir/$1"
  if [[ -e "$target" ]] && ! grep -qF "$marker" "$target"; then
    echo "install-hooks: $target exists and was not written by this script; leaving it alone." >&2
    echo "install-hooks: add 'bash scripts/check-public.sh$args' to it by hand." >&2
    return 1
  fi
  cat >"$target" <<EOF
#!/usr/bin/env bash
$marker
# Keeps private material out of the public repository.
exec bash "\$(git rev-parse --show-toplevel)/scripts/check-public.sh"$args
EOF
  chmod +x "$target"
  echo "install-hooks: $target"
}

status=0
install_hook pre-commit '' || status=1
install_hook pre-push ' --history' || status=1
exit $status
