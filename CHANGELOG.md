# Changelog

## 1.2.0 (2026-12-27)

Check a backport in CI with `git still fix origin/release --require-present`.
Inspect the other side of a merge with `git still merge-commit release --parent 2 --details`.

### Added

- `--require-present` returns exit code 2 if any target is `BEFORE`, `PARTIAL`
  or `UNCLEAR`. The complete report is still available on stdout.
- `--parent <n>` selects the source parent used to define the change. The
  report identifies the selected parent in text and in JSON's `source.parent`.
- Ambiguous refs now produce a warning on stderr with the commit Git selected.

### Fixed

- A replacement at the beginning or end of a file could leave just enough
  context to misidentify a deletion as present or an insertion as undone.
  Displaced context alone now gives `UNCLEAR`.
- Text fragments in a changed target containing NUL bytes no longer count as
  matching text edits.
- Diff generation uses actual source paths. Git 2.41+ reads attributes from
  the source commit, so local edits to `.gitattributes` cannot change the report.
- Inherited Git pathspec settings no longer override literal path matching.

### Performance

- Git produces patches for groups of modified files. Batches respect command
  length limits and split when Git output exceeds 32 MiB.
- Multiple refs pointing to the same target commit share one comparison.
  Each argument still has its own row in the original order.

### Compatibility

No migration is required. The CLI still defaults to the first parent, uses
JSON schema version 1 and exits 0 for successful comparisons unless
`--require-present` is set. Errors still exit 1. Scripts should read JSON
from stdout separately from warnings on stderr. The fixes above can change
results, including hunk counts for files marked `-diff`.

## 1.1.0

- Added versioned JSON reports, full commit IDs and reasons for unclear matches.
- Kept diff context consistent when `GIT_DIFF_OPTS` is set.

## 1.0.1

- Updated npm installation instructions and documented ambiguous refs.
  The executable code was unchanged.

## 1.0.0

- Introduced local comparisons against branches and tags, with separate
  history and snapshot results and optional per-edit details.
