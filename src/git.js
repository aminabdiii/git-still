import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";

/** @type {NodeJS.ProcessEnv} */
const env = {
  ...process.env,
  GIT_NO_LAZY_FETCH: "1",
  GIT_ALLOW_PROTOCOL: "",
  LC_ALL: "C",
};
// Pathspecs and patch context are part of the comparison, not user preferences.
delete env.GIT_DIFF_OPTS;
delete env.GIT_LITERAL_PATHSPECS;
delete env.GIT_GLOB_PATHSPECS;
delete env.GIT_NOGLOB_PATHSPECS;
delete env.GIT_ICASE_PATHSPECS;

function run(args, { accepted = [0], attrSource = "" } = {}) {
  const result = spawnSync("git", args, {
    env: attrSource ? { ...env, GIT_ATTR_SOURCE: attrSource } : env,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) {
    const code = "code" in result.error && result.error.code;
    if (code === "ENOBUFS") {
      throw new Error("Git output exceeds the 32 MiB limit", { cause: result.error });
    }
    if (code === "ENOENT") throw new Error("Git not found. Install Git and check PATH.");
    throw result.error;
  }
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
    [
      "-c",
      "core.warnAmbiguousRefs=true",
      "rev-parse",
      "--verify",
      "--end-of-options",
      ref + "^{commit}",
    ],
    { accepted: [0, 128] },
  );
  const message = result.stderr.toString().trim();
  if (result.status !== 0) {
    if (message.includes("Needed a single revision")) {
      throw new Error(`Unknown commit or ref ${JSON.stringify(ref)}. Specify one local commit.`);
    }
    throw new Error(message || "Git failed to resolve the commit");
  }
  const sha = result.stdout.toString().trim();
  if (message.includes("is ambiguous")) {
    console.error(
      `git-still: ambiguous ref ${JSON.stringify(ref)} resolved to ${sha}. Use refs/heads/... or refs/tags/...`,
    );
  }
  return sha;
}

function isShallow() {
  return git("rev-parse", "--is-shallow-repository").toString().trim() === "true";
}

export function inHistory(source, target) {
  if (source === target) return true;
  const result = run(["merge-base", "--is-ancestor", source, target], { accepted: [0, 1] });
  if (result.status === 0) return true;
  return isShallow() ? null : false;
}

function entry(mode, id) {
  return mode === "000000" ? null : { mode, id };
}

function readParent(commit, number) {
  // Read the stored parents even at the boundary of a shallow clone.
  const header = git("cat-file", "commit", commit).toString().split("\n\n", 1)[0];
  const parents = Array.from(header.matchAll(/^parent ([0-9a-f]+)$/gm), (match) => match[1]);
  const index = number ?? 1;
  const parent = parents[index - 1];
  if (!parent && number !== undefined) {
    throw new Error(
      `Commit ${commit.slice(0, 10)} has no parent ${number} (${parents.length} parents)`,
    );
  }
  if (parent && isShallow()) {
    const result = run(["cat-file", "-e", parent], { accepted: [0, 1] });
    if (result.status === 1) {
      throw new Error(
        `Missing parent ${index} in this shallow clone. Fetch more history and try again.`,
      );
    }
  }
  return parent;
}

export function changedFiles(commit, parentNumber) {
  const parent = readParent(commit, parentNumber);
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
  return { parent, files };
}

// Leave room for quoting, pathspec prefixes and Git options on Windows.
function* batches(files) {
  let batch = [];
  let size = 0;
  for (const file of files) {
    const length = file.path.length * 2 + 20;
    if (batch.length && (size + length > 30000 || batch.length === 128)) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(file);
    size += length;
  }
  if (batch.length) yield batch;
}

export function treeEntries(commit, files) {
  const entries = new Map();
  for (const batch of batches(files)) {
    const paths = batch.map((file) => file.path);
    const raw = git("--literal-pathspecs", "ls-tree", "--full-tree", "-z", commit, "--", ...paths);
    for (const row of raw.toString().split("\0")) {
      if (!row) continue;
      const tab = row.indexOf("\t");
      const [mode, , id] = row.slice(0, tab).split(" ");
      if (mode !== "040000") entries.set(row.slice(tab + 1), { mode, id });
    }
  }
  return entries;
}

function* patchBatch(parent, commit, batch) {
  let output;
  try {
    output = run(
      [
        "-c",
        "diff.suppressBlankEmpty=false",
        "diff-tree",
        "--no-renames",
        "--no-relative",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--full-index",
        "--diff-algorithm=myers",
        "--indent-heuristic",
        "--inter-hunk-context=0",
        "--unified=2",
        "-O/dev/null",
        parent,
        commit,
        "--",
        ...batch.map((file) => ":(top,literal)" + file.path),
      ],
      { attrSource: commit },
    ).stdout;
  } catch (error) {
    // Keep the output limit per file even when several large diffs share a batch.
    if (error.cause?.code !== "ENOBUFS" || batch.length === 1) throw error;
    const middle = Math.floor(batch.length / 2);
    yield* patchBatch(parent, commit, batch.slice(0, middle));
    yield* patchBatch(parent, commit, batch.slice(middle));
    return;
  }

  // Raw records and patches share tree order. Check the full IDs before pairing
  // them so no quoted filename or unexpected diff format can misassign a hunk.
  const patches = output.toString("latin1").split("\ndiff --git ");
  if (patches.length !== batch.length) throw new Error("Unexpected number of Git patches");
  for (const [index, file] of batch.entries()) {
    const patch = patches[index];
    if (!patch.includes(`\nindex ${file.before.id}..${file.after.id} `)) {
      throw new Error(`Unexpected Git patch for ${JSON.stringify(file.path)}`);
    }
    yield { file, patch };
  }
}

export function* readPatches(parent, commit, files) {
  for (const batch of batches(files)) yield* patchBatch(parent, commit, batch);
}

// Latin-1 maps each byte to one character so the diff and blob compare exactly.
export function readBlob(id) {
  return git("cat-file", "blob", id).toString("latin1");
}
