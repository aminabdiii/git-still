# git-still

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

Requires Node.js 20+ and a recent Git on your PATH. Install the packaged
[GitHub release](https://github.com/aminabdiii/git-still/releases/tag/v1.0.0).

```sh
npm install -g https://github.com/aminabdiii/git-still/releases/download/v1.0.0/git-still-1.0.0.tgz
git still -h
```

## Use

```sh
git still <commit> [target ...] [--details]
```

```sh
git still HEAD~3
git still HEAD origin/main origin/dev
git still a1b2c3d v2.1.0 --details
```

Use a commit ID, branch, tag or Git revision expression. Targets default to
`HEAD`. Remote-tracking refs reflect your last fetch. Your index and working
files stay untouched. There is no checkout or network request.

## Read the result

**IN HISTORY** asks whether the original commit is an ancestor of the target.
A `?` means shallow history limits the answer. **MATCHED** counts edits with
positive evidence of the new text. A single edit can span several lines.

| PATCH     | Evidence in the target                                   |
| --------- | -------------------------------------------------------- |
| `PRESENT` | All edits match the new version.                         |
| `BEFORE`  | All edits match the old version.                         |
| `PARTIAL` | Some match each version and every edit is accounted for. |
| `UNCLEAR` | At least one edit is ambiguous. Check `--details`.       |

A successful comparison exits with code 0 for every result. Invalid input,
empty changes and Git errors exit with code 1.

## How it works

- Compare the commit with its first parent, or an empty tree for a root commit.
- Check file identity and mode first. For modified text, count each Git diff
  hunk as one edit. Search for its old and new lines with two lines of context
  on either side. Detail locations refer to the original change.
- Require unique matches. Repeated blocks, overlapping matches and nearby
  rewrites can yield `UNCLEAR`. A block that moves within the file can still match.
- Compare added, removed, binary and mode-changed files as whole entries.
  A rename counts as a deletion and an addition at the corresponding paths.

The report describes text at the same paths. Review equivalent rewrites,
runtime behavior and deployment status separately. Paths must be UTF-8.
Each Git command can return up to 32 MiB of output.

## Development

```sh
npm ci
npm run check
npm run format
```

The tests create disposable Git repositories. Prettier is the only development
dependency. The command runs directly from source without a build step.

[MIT](LICENSE)
