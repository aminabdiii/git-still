# git-still

![git-still v1.2.0 — Compare a Git commit with branches and tags.](https://raw.githubusercontent.com/aminabdiii/git-still/main/assets/release/v1.2.0/npm-readme-banner.jpg)

[![npm version](https://img.shields.io/npm/v/git-still)](https://www.npmjs.com/package/git-still) [![CI](https://github.com/aminabdiii/git-still/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aminabdiii/git-still/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Which parts of a fix are still in your release branch?**

Compare one commit with the committed contents of several branches or tags.
A squash can preserve a fix under a different commit ID. A revert can leave the
original commit in history after removing the fix.

```console
$ git still fix v2.0 undo release refactor backport
Change 908efb0117  /  local refs
TARGET     IN HISTORY   PATCH    MATCHED
v2.0       no           PRESENT  2/2
undo       yes          BEFORE   0/2
release    yes          PARTIAL  1/2
refactor   yes          UNCLEAR  0/2
backport   no           PRESENT  2/2
```

Here the fix increased both the retry count and the delay. Only the retry
count survived on `release`. Use `--details` to find the edits in the original change.

```console
$ git still fix release --details
Change 908efb0117  /  local refs
TARGET     IN HISTORY   PATCH    MATCHED
release    yes          PARTIAL  1/2
  present   src/retry.js:1
  before    src/retry.js:10
```

## Install

Requires Node.js 20+ and Git on your PATH. Use Git 2.41+ to read
`.gitattributes` from the source commit. There are no runtime npm dependencies.

```sh
npm install -g git-still
git still --version
git still -h
```

For a one-off check inside a repository, try `npx git-still HEAD~1`.

## Compare commits

```sh
git still <commit> [target ...] [--parent <n>] [--details] [--json] [--require-present]
```

```sh
# Check a previous change against HEAD, including a detached HEAD
git still HEAD~3

# Compare a fix with a remote-tracking branch and an annotated tag
git still a1b2c3d origin/main v2.1.0 --details

# Inspect what a merge changed relative to its second parent
git still merge-commit --parent 2 release --details
```

Use a commit ID, branch, tag or single-commit expression such as `HEAD~3`.
Targets default to `HEAD`. Remote-tracking refs reflect your last fetch.
The CLI reads local Git objects without checking out files, changing the index
or fetching objects.

For a merge, the default baseline is its first parent, usually the branch
that received the merge. `--parent <n>` selects another parent in Git's
one-based order. A root commit is compared with the empty tree. Selecting
a nonexistent parent explicitly is an error.

If a branch and tag share a name, use `refs/heads/release` or `refs/tags/release`.
For an ambiguous short name, Git chooses the revision and the CLI warns on
stderr with the resolved commit ID.

## Read the result

**IN HISTORY** checks ancestry with `git merge-base --is-ancestor`. In a shallow
repository, an unconfirmed ancestry check displays `?`. If a source parent is
missing, fetch enough history to include it before comparing.

**PATCH** describes the target snapshot. **MATCHED** counts edits with positive
evidence of the new version. Each text hunk counts once regardless of length.
A whole-file comparison counts once per path.

| PATCH     | Evidence in the target                                   |
| --------- | -------------------------------------------------------- |
| `PRESENT` | All edits match the new version.                         |
| `BEFORE`  | All edits match the old version.                         |
| `PARTIAL` | Some match each version and every edit is accounted for. |
| `UNCLEAR` | At least one edit is ambiguous. Check `--details`.       |

Use `git branch --contains` to list branches with a commit in their history.
Use `git cherry` to find patch-equivalent commits after a rebase or cherry-pick.
Use `git still` when you need to check which edits survived later changes.

## Use in CI

```sh
git still "$FIX_SHA" origin/main origin/release --require-present --json --details > report.json
```

By default, every completed comparison exits **0**. With `--require-present`,
every target must be `PRESENT` for exit **0**, even when the source is absent
from history. Any other status gives exit **2** and still writes the complete
report. Invalid input, empty changes and Git errors give exit **1**, with a
message on stderr and empty stdout.

### JSON contract

`--json` writes one document to stdout with `schemaVersion: 1`.

- `source` has the input `ref` and full commit `sha`. Only an explicit
  `--parent` adds `source.parent` with its `number` and full `sha`.
- `targets` preserves argument order and duplicates. Each entry has `ref`,
  `sha`, `inHistory` (boolean or `null` for uncertain shallow ancestry),
  `status`, `matched` and `total`.
- `--details` adds a `details` array per target. Each edit has `path`, `line`
  (in the source change, or `null` for whole entries) and `state` (`present`,
  `before` or `unclear`). Unclear edits also have a `reason`.

| Reason                | Meaning                                                         |
| --------------------- | --------------------------------------------------------------- |
| `NO_MATCH`            | Neither side matched with the required context and boundaries.  |
| `MULTIPLE_MATCHES`    | At least one hunk version matched more than once.               |
| `BOTH_VERSIONS`       | The old and new hunk versions have independent matches.         |
| `OVERLAPPING_MATCHES` | Two hunks claim some of the same target lines.                  |
| `PATH_MISSING`        | The path is absent, and absence matches neither version.        |
| `MODE_MISMATCH`       | The entry mode differs from the changed entry's mode.           |
| `ENTRY_MISMATCH`      | Neither whole entry matches, or the target contains a NUL byte. |

## Matching rules and limits

- Exact Git object IDs and modes take precedence. Added, deleted, binary and
  mode-changed files, symlinks and submodules are compared as whole entries.
  A rename counts as a deletion and an addition. Later renames are not followed.
- For modified text, Git produces hunks with up to two lines of context per side.
  The old and new lines must match byte for byte, including line endings.
  A unique block can move within the same file, even into another function.
  Context alone at a file edge must still touch that edge.
- A rewrite can be equivalent and still yield `UNCLEAR`. A text match cannot
  establish runtime behavior or deployment status.
- Git's binary classification and diff attributes affect hunk generation.
  Older Git versions can use the checkout's attributes. External diff and
  text conversion commands are disabled.
- Changed paths must be UTF-8. Git output is limited to 32 MiB per command.
  Large patch batches are retried in smaller groups. An individual patch or
  target blob over the limit fails the comparison.

## Development

```sh
npm ci
npm run check
npm run format
```

The tests use disposable Git repositories. The CLI runs directly from source,
with no compilation step. Prettier is the only development dependency.

[Release notes](CHANGELOG.md) · [CI results](https://github.com/aminabdiii/git-still/actions) ·
[Report an issue](https://github.com/aminabdiii/git-still/issues) · [MIT](LICENSE)

## About the developer

[Amin Abdi](https://aminabdi.vercel.app) · Software Engineer

I built this Node.js CLI to check which parts of a fix made it into a release branch, even after a squash or a partial revert.

[GitHub](https://github.com/aminabdiii) · [LinkedIn](https://www.linkedin.com/in/amin-abdi-340273349/) · [Telegram](https://t.me/AminAP9) · [Instagram](https://www.instagram.com/aminabdi.work/) · [Email](mailto:aminabdiii2006@gmail.com) · [Contact](https://aminabdi.vercel.app#contact)
