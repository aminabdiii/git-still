import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";

const env = {
  ...process.env,
  GIT_NO_LAZY_FETCH: "1",
  GIT_ALLOW_PROTOCOL: "",
  LC_ALL: "C",
};
// Git gives this variable precedence over the patch's --unified option.
delete env.GIT_DIFF_OPTS;

function run(args, accepted = [0]) {
  const result = spawnSync("git", ["--literal-pathspecs", ...args], {
    env,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error?.code === "ENOBUFS") {
    throw new Error("Git output exceeds the 32 MiB limit");
  }
  if (result.error) throw result.error;
  if (!accepted.includes(result.status)) {
    throw new Error(result.stderr.toString().trim() || "Git failed");
  }
  return result;
}

function git(...args) {
  return run(args).stdout;
}

export function resolveCommit(ref) {
  const result = run(
    ["rev-parse", "--verify", "--quiet", "--end-of-options", ref + "^{commit}"],
    [0, 1],
  );
  if (result.status === 1) {
    throw new Error(`Unknown commit or ref ${JSON.stringify(ref)}`);
  }
  return result.stdout.toString().trim();
}

function isShallow() {
  return git("rev-parse", "--is-shallow-repository").toString().trim() === "true";
}

export function inHistory(source, target) {
  const result = run(["merge-base", "--is-ancestor", source, target], [0, 1]);
  if (result.status === 0) return true;
  return isShallow() ? null : false;
}

function entry(mode, id) {
  return mode === "000000" ? null : { mode, id };
}

function firstParent(commit) {
  // Read the stored parent even at the boundary of a shallow clone.
  const header = git("cat-file", "commit", commit).toString().split("\n\n", 1)[0];
  const parent = header.match(/^parent ([0-9a-f]+)$/m)?.[1];
  if (parent && isShallow()) {
    const result = run(["cat-file", "-e", parent], [0, 1]);
    if (result.status === 1) {
      throw new Error(
        "Missing first parent in this shallow clone. Fetch more history and try again.",
      );
    }
  }
  return parent;
}

export function changedFiles(commit) {
  const parent = firstParent(commit);
  const revisions = parent ? [parent, commit] : [commit];
  const raw = git(
    "diff-tree",
    "--root",
    "--raw",
    "--no-commit-id",
    "--no-renames",
    "--no-relative",
    "--no-abbrev",
    "--ignore-submodules=none",
    "-r",
    "-z",
    ...revisions,
    "--",
  );
  if (!isUtf8(raw)) throw new Error("The change contains a non-UTF-8 path");

  // With rename detection off, each raw diff record has exactly one path.
  const fields = raw.toString().split("\0");
  const files = [];
  for (let i = 0; i < fields.length - 1; i += 2) {
    const [oldMode, newMode, oldId, newId] = fields[i].slice(1).split(" ");
    files.push({
      path: fields[i + 1],
      before: entry(oldMode, oldId),
      after: entry(newMode, newId),
    });
  }
  return files;
}

export function treeEntries(commit, paths) {
  const entries = new Map();
  // Bound the command line for changes with many paths.
  const batchSize = 128;
  for (let i = 0; i < paths.length; i += batchSize) {
    const batch = paths.slice(i, i + batchSize);
    const raw = git("ls-tree", "--full-tree", "-z", commit, "--", ...batch);
    for (const row of raw.toString().split("\0")) {
      if (!row) continue;
      const tab = row.indexOf("\t");
      const [mode, , id] = row.slice(0, tab).split(" ");
      if (mode !== "040000") entries.set(row.slice(tab + 1), { mode, id });
    }
  }
  return entries;
}

// Latin-1 maps each byte to one character so the diff and blob compare exactly.
export function readPatch(before, after) {
  return git(
    "-c",
    "diff.suppressBlankEmpty=false",
    "diff",
    "--no-relative",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--diff-algorithm=myers",
    "--indent-heuristic",
    "--inter-hunk-context=0",
    "--unified=2",
    "-O/dev/null",
    before,
    after,
    "--",
  ).toString("latin1");
}

export function readBlob(id) {
  return git("cat-file", "blob", id).toString("latin1");
}
