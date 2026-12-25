# git-still

![git-still v1.1.0 — Compare a Git commit with branches and tags.](https://raw.githubusercontent.com/aminabdiii/git-still/main/assets/release/v1.1.0/npm-readme-banner.jpg)

[![npm version](https://img.shields.io/npm/v/git-still)](https://www.npmjs.com/package/git-still) [![CI](https://github.com/aminabdiii/git-still/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aminabdiii/git-still/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Which parts of a fix are still in your release branch?**

Compare a commit with several branches or tags in one command. Runs locally,
reads committed snapshots and has zero runtime npm dependencies.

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

The fix increased both the retry count and the delay. A squash kept both edits
in `v2.0`. A revert on `undo` restored the old values. On `release`, only the
retry count survived. See exactly where to look with `--details`.

```console
$ git still fix release --details
Change 908efb0117  /  local refs
TARGET     IN HISTORY   PATCH    MATCHED
release    yes          PARTIAL  1/2
  present   src/retry.js:1
  before    src/retry.js:10
```

## Install

Requires Node.js 20+ and a recent Git on your PATH. Install
[`git-still` from npm](https://www.npmjs.com/package/git-still).

```sh
npm install -g git-still
git still --version
git still -h
```

To try the CLI without a global installation, run `npx git-still --help`.

## Use

```sh
git still <commit> [target ...] [--details] [--json]
```

```sh
git still HEAD~3
git still HEAD origin/main origin/dev
git still a1b2c3d v2.1.0 --details
git still a1b2c3d v2.1.0 --json --details
```

Use a commit ID, branch, tag or Git revision expression. Targets default to
`HEAD`. Remote-tracking refs reflect your last fetch. Your index and working
files stay untouched. There is no checkout or network request.

## Read the result

**IN HISTORY** asks whether the original commit is an ancestor of the target.
A `?` means shallow history limits the answer. **MATCHED** counts edits with
positive evidence of the new version. Each text hunk counts as one edit,
regardless of its length. Changes checked as whole file entries count once per
file.

| PATCH     | Evidence in the target                                   |
| --------- | -------------------------------------------------------- |
| `PRESENT` | All edits match the new version.                         |
| `BEFORE`  | All edits match the old version.                         |
| `PARTIAL` | Some match each version and every edit is accounted for. |
| `UNCLEAR` | At least one edit is ambiguous. Check `--details`.       |

A successful comparison exits with code 0 for every result. Invalid input,
empty changes and Git errors exit with code 1.

With `--details`, each `unclear` result includes a reason code.

| Reason                | Evidence                                                   |
| --------------------- | ---------------------------------------------------------- |
| `NO_MATCH`            | Neither hunk version matched the target text.              |
| `MULTIPLE_MATCHES`    | At least one hunk version matched more than once.          |
| `BOTH_VERSIONS`       | The old and new hunk versions have independent matches.    |
| `OVERLAPPING_MATCHES` | Two hunks claim some of the same target lines.             |
| `PATH_MISSING`        | The path is absent, and absence matches neither version.   |
| `MODE_MISMATCH`       | The mode differs from the changed entry's mode.            |
| `ENTRY_MISMATCH`      | The whole entry matches neither the old nor the new entry. |

For deletions, the mode comparison uses the original entry.

## JSON output

`--json` writes one JSON document to stdout. The report has `schemaVersion: 1`,
a `source` object with `ref` and full commit `sha`, and a `targets` array in
argument order. Each target has `ref`, `sha`, `inHistory` (`true`, `false`, or
`null` if shallow history limits the answer), `status`, `matched`, and `total`.

Combine it with `--details` to include a `details` array per target. Each detail
has `path`, `line` (the original change's line number, or `null` for whole
entries), and `state` (`present`, `before`, or `unclear`). Unclear details also
include a `reason` code. On an error, stdout is empty and the message goes to stderr.

## How it works

- Compare the commit with its first parent, or an empty tree for a root commit.
- Check file identity and mode first. For modified text, count each Git diff
  hunk as one edit. Search for its old and new lines with two lines of context
  on either side. Detail locations refer to the original change.
- Require unique matches. Repeated blocks, overlapping matches and nearby
  rewrites can yield `UNCLEAR`. A block that moves within the file can still match.
- Compare added, removed, binary and mode-changed files as whole entries.
  A rename counts as a deletion and an addition at the corresponding paths.

The report describes text at the same paths. A hunk can still match after
moving to a different function in that file. Review equivalent rewrites,
runtime behavior and deployment status separately. Paths must be UTF-8.
Each Git command can return up to 32 MiB of output.

When a branch and tag share a name, use a fully qualified ref such as
`refs/heads/release` or `refs/tags/release`. Git may otherwise resolve the
short name to the tag.

## Validation

Version 1.0.0 passed 13 regression tests on Node.js 20, 22, 24 and 26, with
CI checks on Linux, macOS and Windows. Additional post-release testing
verified 25,000 generated hunk comparisons, 400 file paths, 12 historical
reverts and three matching changes on divergent Express histories. The
published npm archive was also installed and tested independently.

[View CI results](https://github.com/aminabdiii/git-still/actions) ·
[Report an issue](https://github.com/aminabdiii/git-still/issues)

## Development

```sh
npm ci
npm run check
npm run format
```

The tests create disposable Git repositories. Prettier is the only development
dependency. The command runs directly from source without a build step.

[MIT](LICENSE)
