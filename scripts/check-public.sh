#!/usr/bin/env bash
# Refuses to let private material into the public repository.
#
#   scripts/check-public.sh            check the git index (run it after staging)
#   scripts/check-public.sh --history  also check every commit reachable from HEAD
#   scripts/check-public.sh --history --rev <rev>   ...reachable from <rev> instead
#
# What counts as private:
# - Paths: every tracked path that matches a pattern in .git/info/exclude.
#   The list lives there so this public script does not name the files. A
#   clone with no such entries has nothing to compare and passes.
# - Content: the built-in patterns below, plus one extended regex per line
#   from .private-patterns at the repository root when that file exists (keep
#   it out of git through .git/info/exclude). A hit from that file is reported
#   by its line number, never by its text. Blank lines and lines starting with
#   '#' are skipped.
# - The text of every tracked PDF, extracted with pdftotext, against the same
#   content patterns.
# With --history the same checks run over every commit reachable from HEAD,
# commit messages included, and each hit names the first commit that has it.
#
# Exits 0 when clean, 1 on a hit, 2 when the check itself cannot run.
# Written for the bash 3.2 that macOS ships.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

history=0
tip=HEAD
while [[ $# -gt 0 ]]; do
  case "$1" in
    --history) history=1 ;;
    --rev)
      shift
      tip=${1:-}
      ;;
    *)
      echo "usage: scripts/check-public.sh [--history [--rev <rev>]]" >&2
      exit 2
      ;;
  esac
  shift
done
if ! git rev-parse -q --verify "$tip^{commit}" >/dev/null; then
  echo "check-public: not a commit: $tip" >&2
  exit 2
fi

exclude_file=$(git rev-parse --git-path info/exclude)
pattern_file=.private-patterns

# Built-in content patterns, written with bracket expressions so this script
# does not match itself.
builtin_patterns=(
  'getdarwin[.]ai'
  'ai-job[-]search'
  '[+]54[ ().-]*9?[ ().-]*[0-9]{2,4}[ ().-]*[0-9]{3,4}[ ().-]*[0-9]{4}'
  # A count in digits next to a word that counts work (runs, clients, PRs):
  # two digits or more, or any count with a thousands mark or a plus sign.
  # One bare digit stays allowed, since the page's own controls count runs.
  '([0-9][0-9,.]*[0-9][kKmM]?[+]?|[0-9][kKmM][+]?|[0-9][+]) *(r[u]ns|w[o]rkflows|c[o]mmits|P[R]s|a[u]tomations|c[l]ients|i[s]sues)([^A-Za-z]|$)'
)

# Every content pattern, and a label for each: built-in patterns are shown as
# written, pattern-file entries only as file:line.
patterns=()
labels=()
for p in "${builtin_patterns[@]}"; do
  patterns+=("$p")
  labels+=("/$p/")
done
if [[ -f "$pattern_file" ]]; then
  n=0
  while IFS= read -r line || [[ -n "$line" ]]; do
    n=$((n + 1))
    [[ -z "$line" || "$line" == \#* ]] && continue
    patterns+=("$line")
    labels+=("the pattern at $pattern_file:$n")
  done <"$pattern_file"
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

status=0

# Tracked paths that match .git/info/exclude. $1: empty for the index, else a
# commit, read into a scratch index.
excluded_paths() {
  [[ -f "$exclude_file" ]] || return 0
  if [[ -z "${1:-}" ]]; then
    git -c core.quotePath=false ls-files --cached --ignored --exclude-from="$exclude_file"
  else
    GIT_INDEX_FILE="$tmp/index" git read-tree "$1"
    GIT_INDEX_FILE="$tmp/index" git -c core.quotePath=false ls-files --cached --ignored --exclude-from="$exclude_file"
  fi
}

# Counts the owner approved for the public CV. Each exact phrase is taken out
# of a PDF's text before the patterns run, so any other figure beside the same
# word still fails. Bracket expressions keep this script from matching itself.
approved_pdf_counts=(
  '750[+] commits'
  '40[+] merged PRs'
  '60[+] automations'
  '700[+] in its first year'
  '700[+] automation issues'
)

# Writes the text of a PDF blob to $2 as one line, so a match that a line
# break splits is still found. $1: a blob name (":path" or "rev:path").
pdf_text() {
  local approved=()
  for a in "${approved_pdf_counts[@]}"; do approved+=(-e "s/$a//g"); done
  git cat-file blob "$1" >"$tmp/blob.pdf"
  { pdftotext -q -enc UTF-8 "$tmp/blob.pdf" - 2>/dev/null || true; } | tr '\n' ' ' | sed -E "${approved[@]}" >"$2"
}

# A scratch file name for a PDF's text.
text_file() { printf '%s/%s-%s.txt' "$tmp" "$1" "$(printf '%s' "$2" | tr '/' '_')"; }

need_pdftotext() {
  if ! command -v pdftotext >/dev/null 2>&1; then
    echo "check-public: a PDF is tracked and pdftotext is missing (install poppler)" >&2
    exit 2
  fi
}

# ---- the index ------------------------------------------------------------

paths=$(excluded_paths) || { echo "check-public: listing tracked paths failed" >&2; exit 2; }
if [[ -n "$paths" ]]; then
  echo "check-public: private paths are tracked:" >&2
  sed 's/^/  /' <<<"$paths" >&2
  status=1
fi

pdfs=$(git -c core.quotePath=false ls-files --cached -- '*.pdf' '*.PDF')
if [[ -n "$pdfs" ]]; then
  need_pdftotext
  while IFS= read -r pdf; do
    pdf_text ":$pdf" "$(text_file index "$pdf")"
  done <<<"$pdfs"
fi

for i in "${!patterns[@]}"; do
  rc=0
  hits=$(git -c core.quotePath=false grep --cached -I -l -E -e "${patterns[$i]}") || rc=$?
  if [[ $rc -gt 1 ]]; then
    echo "check-public: git grep failed for ${labels[$i]}" >&2
    exit 2
  fi
  if [[ -n "$pdfs" ]]; then
    while IFS= read -r pdf; do
      rc=0
      grep -E -q -e "${patterns[$i]}" "$(text_file index "$pdf")" || rc=$?
      if [[ $rc -gt 1 ]]; then
        echo "check-public: grep failed for ${labels[$i]}" >&2
        exit 2
      fi
      if [[ $rc -eq 0 ]]; then
        hits=$(printf '%s\n%s (its text)' "$hits" "$pdf" | sed '/^$/d')
      fi
    done <<<"$pdfs"
  fi
  if [[ -n "$hits" ]]; then
    echo "check-public: tracked files match ${labels[$i]}:" >&2
    sed 's/^/  /' <<<"$hits" >&2
    status=1
  fi
done

# ---- the history ----------------------------------------------------------

if [[ $history -eq 1 ]]; then
  revs=$(git rev-list --reverse "$tip")

  # Paths: the first commit that tracks each excluded path.
  : >"$tmp/paths"
  : >"$tmp/paths.seen"
  for rev in $revs; do
    excluded_paths "$rev" >"$tmp/rev-paths"
    while IFS= read -r p; do
      grep -qxF -e "$p" "$tmp/paths.seen" && continue
      printf '%s\n' "$p" >>"$tmp/paths.seen"
      printf '  %s, first in %s\n' "$p" "$(git rev-parse --short "$rev")" >>"$tmp/paths"
    done <"$tmp/rev-paths"
  done
  if [[ -s "$tmp/paths" ]]; then
    echo "check-public: the history tracks private paths:" >&2
    cat "$tmp/paths" >&2
    status=1
  fi

  # PDF texts, once for every commit that changes a PDF, oldest first.
  : >"$tmp/pdf-list"
  pdf_revs=$(git rev-list --reverse "$tip" -- '*.pdf' '*.PDF')
  if [[ -n "$pdf_revs" ]]; then
    need_pdftotext
    for rev in $pdf_revs; do
      git -c core.quotePath=false ls-tree -r --name-only "$rev" >"$tmp/tree"
      while IFS= read -r pdf; do
        out=$(text_file "$rev" "$pdf")
        pdf_text "$rev:$pdf" "$out"
        printf '%s\t%s\t%s\n' "$rev" "$pdf" "$out" >>"$tmp/pdf-list"
      done < <(grep -iE '[.]pdf$' "$tmp/tree" || true)
    done
  fi

  for i in "${!patterns[@]}"; do
    found=""
    # Files: git grep walks the trees in the order given, oldest first.
    rc=0
    # shellcheck disable=SC2086
    git grep -I -l -E -e "${patterns[$i]}" $revs >"$tmp/grep" || rc=$?
    if [[ $rc -gt 1 ]]; then
      echo "check-public: git grep failed over the history for ${labels[$i]}" >&2
      exit 2
    fi
    if [[ -s "$tmp/grep" ]]; then
      first=$(head -n 1 "$tmp/grep")
      found="${first#*:} in $(git rev-parse --short "${first%%:*}")"
    fi
    while IFS=$'\t' read -r rev pdf out; do
      if grep -E -q -e "${patterns[$i]}" "$out"; then
        found="${found:+$found; }the text of $pdf in $(git rev-parse --short "$rev")"
        break
      fi
    done <"$tmp/pdf-list"
    git log --reverse --format=%h -E --grep="${patterns[$i]}" "$tip" >"$tmp/log"
    if [[ -s "$tmp/log" ]]; then
      found="${found:+$found; }the message of $(head -n 1 "$tmp/log")"
    fi
    if [[ -n "$found" ]]; then
      echo "check-public: the history matches ${labels[$i]}: first $found" >&2
      status=1
    fi
  done
fi

if [[ $status -eq 0 ]]; then
  echo "check-public: ok"
fi
exit $status
