import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../cli.mjs", import.meta.url));

function repository(t) {
  const cwd = mkdtempSync(join(tmpdir(), "git-still-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));

  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = join(cwd, ".gitconfig");
  const options = { cwd, env, encoding: /** @type {const} */ ("utf8") };

  function git(args, input) {
    return execFileSync("git", args, { ...options, input }).trim();
  }

  git(["init", "-q", "-b", "main"]);
  git(["config", "user.name", "Fixture"]);
  git(["config", "user.email", "fixture@example.invalid"]);

  // Build independent branches without a checkout or a working tree reset.
  function snapshot(name, files, ...parents) {
    git(["read-tree", "--empty"]);
    for (const [path, content] of Object.entries(files)) {
      const id = git(["hash-object", "-w", "--stdin"], content);
      git(["update-index", "--add", "--cacheinfo", "100644", id, path]);
    }
    const tree = git(["write-tree"]);
    const parentArgs = parents.flatMap((id) => ["-p", id]);
    const commit = git(["commit-tree", tree, ...parentArgs, "-m", name]);
    git(["update-ref", "refs/heads/" + name, commit]);
    return commit;
  }

  function run(...args) {
    return spawnSync(process.execPath, [cli, ...args], options);
  }

  function check(...args) {
    const { status, stdout, stderr } = run(...args);
    assert.equal(status, 0, stderr);
    assert.equal(stderr, "");
    return stdout;
  }

  return { cwd, env, git, snapshot, run, check, options };
}

test("distinguishes a squash, an undo, a partial undo and a rewrite", (t) => {
  const { snapshot, check } = repository(t);
  const old = "rate = 1\nalpha\nbeta\ngamma\ndelta\nepsilon\nzeta\nlimit = 2\n";
  const next = old.replace("rate = 1", "rate = 3").replace("limit = 2", "limit = 4");
  const files = (text) => ({ "rate limit.js": text });
  const base = snapshot("base", files(old));
  const change = snapshot("fix", files(next), base);
  snapshot("squashed", { ...files(next), "readme.md": "new" }, base);
  snapshot("undo", files(old), change);
  snapshot("partial", files(next.replace("limit = 4", "limit = 2")), change);
  snapshot("rewritten", files("useDefaults()\n"), change);

  const output = check("fix", "fix", "squashed", "undo", "partial", "rewritten", "--details");
  assert.match(output, /fix +yes +PRESENT +2\/2/);
  assert.match(output, /squashed +no +PRESENT +2\/2/);
  assert.match(output, /undo +yes +BEFORE +0\/2/);
  assert.match(output, /partial +yes +PARTIAL +1\/2/);
  assert.match(output, /present +rate limit.js:1\n +before +rate limit.js:8/);
  assert.match(output, /rewritten +yes +UNCLEAR +0\/2/);
});

test("handles root commits, binary changes, additions and removals", (t) => {
  const { snapshot, check } = repository(t);
  const base = snapshot("base", { old: "gone", image: "\0a" });
  snapshot("fix", { new: "hello", image: "\0b" }, base);
  snapshot("other", { new: "hello", image: "\0c" }, base);
  assert.match(check("base", "base"), /PRESENT +2\/2/);
  assert.match(
    check("fix", "base", "fix", "other"),
    /BEFORE +0\/3\nfix +yes +PRESENT +3\/3\nother +no +UNCLEAR +2\/3/,
  );
});

test("a block may move but must match uniquely on a line boundary", (t) => {
  const { snapshot, check } = repository(t);
  const base = snapshot("base", { file: "old\n" });
  const change = snapshot("fix", { file: "new\n" }, base);
  snapshot("repeated", { file: "new\nnew\n" }, change);
  snapshot("both", { file: "old\nnew\n" }, change);
  snapshot("moved", { file: "preface\nnew\n" }, change);
  snapshot("suffix", { file: "renew\n" }, change);
  const output = check("fix", "repeated", "both", "moved", "suffix", "--details");
  assert.match(output, /repeated +yes +UNCLEAR +0\/1\n +unclear +file:1 {2}MULTIPLE_MATCHES/);
  assert.match(output, /both +yes +UNCLEAR +0\/1\n +unclear +file:1 {2}BOTH_VERSIONS/);
  assert.match(output, /moved +yes +PRESENT/);
  assert.match(output, /suffix +yes +UNCLEAR +0\/1\n +unclear +file:1 {2}NO_MATCH/);
});

test("reports a unique matching block even when it moved to another function", (t) => {
  const { snapshot, check } = repository(t);
  const old = "function a() {\n  // retry\n  // settings\n  return 1;\n  // config\n  // end\n}\n";
  const next = old.replace("return 1", "return 2");
  const base = snapshot("base", { "file.js": old });
  const fix = snapshot("fix", { "file.js": next }, base);
  snapshot(
    "main",
    {
      "file.js": next.replace("function a", "function b") + "\nfunction a() {\n  return 1;\n}\n",
    },
    fix,
  );
  assert.match(check("fix"), /HEAD +yes +PRESENT +1\/1/);
});

test("recognizes edits at the start and end when the other end changes", (t) => {
  const { snapshot, check } = repository(t);
  const rows = "a\nb\nc\nd\n";
  const base = snapshot("base", { start: rows, end: rows + "old\n" });
  const fix = snapshot("fix", { start: "new\n" + rows, end: rows }, base);
  snapshot("kept", { start: "new\n" + rows + "x\n", end: "x\n" + rows }, fix);
  snapshot("undone", { start: rows + "x\n", end: "x\n" + rows + "old\n" }, fix);
  const output = check("fix", "kept", "undone");
  assert.match(output, /kept +yes +PRESENT +2\/2/);
  assert.match(output, /undone +yes +BEFORE +0\/2/);
});

test("preserves CRLF, missing final newlines and literal paths", (t) => {
  const { snapshot, check } = repository(t);
  const files = (text) => ({ "src/[v1] نرخ.js": text });
  const base = snapshot("base", files("x\r\nold"));
  const fix = snapshot("fix", files("x\r\nnew"), base);
  snapshot("kept", files("y\r\nx\r\nnew"), fix);
  snapshot("different", files("y\r\nx\r\nnew\n"), fix);
  const output = check("fix", "kept", "different", "--details");
  assert.match(output, /kept +yes +PRESENT/);
  assert.ok(output.includes("src/[v1] نرخ.js:2"));
  assert.match(output, /different +yes +UNCLEAR/);
});

test("respects a change to the final newline without confusing separate matches", (t) => {
  const { snapshot, check } = repository(t);
  const base = snapshot("base", { file: "end" });
  const fix = snapshot("fix", { file: "end\n" }, base);
  snapshot("both", { file: "end\nend" }, fix);
  snapshot("undo", { file: "first\nend" }, fix);
  const output = check("fix", "both", "undo");
  assert.match(output, /both +yes +UNCLEAR/);
  assert.match(output, /undo +yes +BEFORE/);
});

test("local diff settings cannot combine independent edits or hide blank lines", (t) => {
  const { snapshot, git, check } = repository(t);
  const middle = "\n\nb\nc\nd\ne\nf\ng\n";
  const base = snapshot("base", { file: "a" + middle + "z\n" });
  const fix = snapshot("fix", { file: "1" + middle + "2\n" }, base);
  snapshot("main", { file: "1" + middle + "z\n" }, fix);
  git(["config", "diff.interHunkContext", "10"]);
  git(["config", "diff.suppressBlankEmpty", "true"]);
  assert.match(check("fix"), /HEAD +yes +PARTIAL +1\/2/);
});

test("preserves patch context even when GIT_DIFF_OPTS requests zero context", (t) => {
  const { env, snapshot, check } = repository(t);
  const base = snapshot("base", { file: "context\nold\nend\n" });
  const fix = snapshot("fix", { file: "context\nnew\nend\n" }, base);
  snapshot("main", { file: "different context\nnew\nend\n" }, fix);
  const baseline = check("fix", "--details");
  assert.match(baseline, /HEAD +yes +UNCLEAR +0\/1\n +unclear +file:2 {2}NO_MATCH/);
  env.GIT_DIFF_OPTS = "--unified=0";
  assert.equal(check("fix", "--details"), baseline);
});

test("diff config cannot change hunk boundaries or require an order file", (t) => {
  const { snapshot, git, check } = repository(t);
  const old = "}\na();\n}\n  step();\n\na();\n  try();\n";
  const next = "}\na();\n\n\n\na();\n}\n  step();\n\na();\n\n  try();\n";
  const base = snapshot("base", { file: old });
  snapshot("main", { file: next }, base);
  const baseline = check("main", "--details");
  assert.match(baseline, /HEAD +yes +PRESENT +2\/2/);
  git(["config", "diff.indentHeuristic", "false"]);
  assert.equal(check("main", "--details"), baseline);
  git(["config", "diff.orderFile", "missing-order-file"]);
  assert.equal(check("main", "--details"), baseline);
});

test("explains whole-entry mismatches and honors exact additions and deletions", (t) => {
  const { snapshot, git, check } = repository(t);
  const base = snapshot("base", { edited: "old\n", removed: "old\n" });
  const fix = snapshot("fix", { added: "created\n", edited: "new\n" }, base);
  snapshot("rewritten", { added: "created\nappended\n", removed: "different\n" }, fix);
  git(["read-tree", fix]);
  git(["update-index", "--cacheinfo", "100755", git(["rev-parse", fix + ":edited"]), "edited"]);
  const changedMode = git(["commit-tree", git(["write-tree"]), "-p", fix, "-m", "executable"]);
  git(["update-ref", "refs/heads/executable", changedMode]);

  const output = check("fix", "base", "fix", "rewritten", "executable", "--details");
  assert.match(output, /base +no +BEFORE +0\/3\n +before +added/);
  assert.match(
    output,
    /fix +yes +PRESENT +3\/3\n +present +added\n +present +edited:1\n +present +removed\n/,
  );
  assert.match(
    output,
    /rewritten +yes +UNCLEAR +0\/3\n +unclear +added {2}ENTRY_MISMATCH\n +unclear +edited:1 {2}PATH_MISSING\n +unclear +removed {2}ENTRY_MISMATCH/,
  );
  assert.match(
    output,
    /executable +yes +UNCLEAR +2\/3\n +present +added\n +unclear +edited:1 {2}MODE_MISMATCH/,
  );
});

test("outputs a versioned JSON report with resolved commits and optional details", (t) => {
  const { snapshot, git, check } = repository(t);
  const file = "src/[v1] نرخ.js";
  const base = snapshot("base", { [file]: "old\n" });
  const fix = snapshot("fix", { [file]: "new\n", readme: "text\n" }, base);
  const head = snapshot("main", { [file]: "rewritten\n", readme: "text\n" }, fix);
  git(["tag", "-a", "v1", "-m", "release", "base"]);

  const output = JSON.parse(check("--json", "fix", "HEAD", "v1", "--details"));
  const headSummary = {
    ref: "HEAD",
    sha: head,
    inHistory: true,
    status: "UNCLEAR",
    matched: 1,
    total: 2,
  };
  assert.deepEqual(output, {
    schemaVersion: 1,
    source: { ref: "fix", sha: fix },
    targets: [
      {
        ...headSummary,
        details: [
          { path: "readme", line: null, state: "present" },
          { path: file, line: 1, state: "unclear", reason: "NO_MATCH" },
        ],
      },
      {
        ref: "v1",
        sha: base,
        inHistory: false,
        status: "BEFORE",
        matched: 0,
        total: 2,
        details: [
          { path: "readme", line: null, state: "before" },
          { path: file, line: 1, state: "before" },
        ],
      },
    ],
  });
  assert.deepEqual(JSON.parse(check("fix", "--json")), {
    schemaVersion: 1,
    source: output.source,
    targets: [headSummary],
  });
  assert.match(check("fix", "HEAD", "v1"), /HEAD +yes +UNCLEAR +1\/2\nv1 +no +BEFORE +0\/2/);
});

test("a merge uses its first parent, including when addressed by tag", (t) => {
  const { snapshot, git, check } = repository(t);
  const left = snapshot("left", { a: "1" });
  const right = snapshot("right", { b: "2", c: "3" });
  snapshot("main", { a: "1", b: "2", c: "3" }, left, right);
  git(["tag", "-a", "v1", "-m", "release", "main"]);
  assert.match(check("v1"), /HEAD +yes +PRESENT +2\/2/);
});

test("fails without a partial report on invalid input or an empty change", (t) => {
  const { snapshot, run } = repository(t);
  const base = snapshot("base", { file: "a" });
  snapshot("main", { file: "a" }, base);
  for (const args of [
    ["base", "main", "missing"],
    ["base", "main", "missing", "--json"],
    ["--oops"],
    ["--details"],
    ["--json"],
    ["main"],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^git-still: /);
  }
  assert.match(run("base", "missing").stderr, /missing/);
});

test("leaves uncommitted changes, the index and refs alone", (t) => {
  const { cwd, snapshot, git, check } = repository(t);
  snapshot("main", { file: "committed" });
  writeFileSync(join(cwd, "file"), "staged");
  git(["add", "file"]);
  writeFileSync(join(cwd, "file"), "edited again");
  mkdirSync(join(cwd, "local"));
  writeFileSync(join(cwd, "local", "extra"), "untracked");
  const state = () => [
    git(["diff"]),
    git(["diff", "--cached"]),
    git(["show-ref"]),
    git(["status", "--porcelain"]),
  ];
  const before = state();
  assert.match(check("main"), /HEAD +yes +PRESENT/);
  assert.deepEqual(state(), before);
});

test("one remaining block cannot account for two separate edits", (t) => {
  const { snapshot, check } = repository(t);
  const old = "a\nb\nold\nd\ne\n";
  const next = old.replace("old", "new");
  const base = snapshot("base", { file: old + "\n" + old });
  const fix = snapshot("fix", { file: next + "\n" + next }, base);
  snapshot("one", { file: next }, fix);
  snapshot("previous", { file: old }, fix);
  const output = check("fix", "fix", "one", "previous", "--details");
  assert.match(output, /fix +yes +PRESENT +2\/2/);
  assert.match(
    output,
    /one +yes +UNCLEAR +0\/2\n +unclear +file:3 {2}OVERLAPPING_MATCHES\n +unclear +file:9 {2}OVERLAPPING_MATCHES/,
  );
  assert.match(
    output,
    /previous +yes +UNCLEAR +0\/2\n +unclear +file:3 {2}OVERLAPPING_MATCHES\n +unclear +file:9 {2}OVERLAPPING_MATCHES/,
  );
});

test("a carriage return followed by @@ in source text is not a diff header", (t) => {
  const { snapshot, check } = repository(t);
  const base = snapshot("base", { file: "old\n" });
  const fix = snapshot("fix", { file: "x\r@@ text\n" }, base);
  snapshot("main", { file: "header\nx\r@@ text\n" }, fix);
  assert.match(check("fix"), /HEAD +yes +PRESENT +1\/1/);
});

test("reports uncertain ancestry at a shallow boundary", (t) => {
  const { cwd, snapshot, check } = repository(t);
  const base = snapshot("base", { file: "a" });
  const fix = snapshot("fix", { file: "b" }, base);
  const tip = snapshot("main", { file: "b" }, fix);
  writeFileSync(join(cwd, ".git", "shallow"), tip + "\n");
  assert.match(check("fix"), /HEAD +\? +PRESENT +1\/1/);
  assert.equal(JSON.parse(check("fix", "--json")).targets[0].inHistory, null);
});

test("context alone cannot prove an insertion or deletion at a displaced file edge", (t) => {
  const { snapshot, check } = repository(t);
  const rows = "a\nb\nc\nd\n";
  const plain = { start: rows, end: rows };
  const edges = (line) => ({ start: line + rows, end: rows + line });
  const base = snapshot("base", edges("old\n"));
  const deletion = snapshot("deletion", plain, base);
  snapshot("insertion", edges("new\n"), deletion);
  snapshot("main", edges("other\n"), deletion);
  for (const ref of ["deletion", "insertion"]) {
    const [target] = JSON.parse(check(ref, "--details", "--json")).targets;
    assert.equal(target.status, "UNCLEAR");
    assert.deepEqual(
      target.details.map((detail) => detail.reason),
      ["NO_MATCH", "NO_MATCH"],
    );
  }
});

test("a text fragment inside a binary target is not a match", (t) => {
  const { snapshot, check } = repository(t);
  const base = snapshot("base", { file: "old\n" });
  const fix = snapshot("fix", { file: "new\n" }, base);
  snapshot("main", { file: "new\n\0binary" }, fix);
  assert.match(check("fix", "--details"), /UNCLEAR +0\/1\n +unclear +file:1 {2}ENTRY_MISMATCH/);
});

test("uses source paths and committed attributes, independent of the checkout", (t) => {
  const { cwd, snapshot, check, env, git } = repository(t);
  const files = (text) => ({ ".gitattributes": "*.dat -diff\n", "a.dat": text, "b.txt": text });
  const base = snapshot("base", files("old\n"));
  const fix = snapshot("fix", files("new\n"), base);
  snapshot("main", { ...files("new\nmore\n"), ".gitattributes": "* -diff\n" }, fix);
  git(["config", "diff.external", "must-not-run"]);
  writeFileSync(join(cwd, ".gitattributes"), "* -diff\n");
  env.GIT_ATTR_SOURCE = "main";
  env.GIT_GLOB_PATHSPECS = "1";
  const output = check("fix", "--details");
  assert.match(output, /UNCLEAR +1\/2\n +unclear +a.dat {2}ENTRY_MISMATCH\n +present +b.txt:1/);
});

test("lets a merge be inspected relative to a specific parent", (t) => {
  const { snapshot, check, run, git } = repository(t);
  const left = snapshot("left", { a: "1" });
  const right = snapshot("right", { b: "2", c: "3" });
  const sha = snapshot("main", { a: "1", b: "2", c: "3" }, left, right);
  git(["tag", "-a", "v2", "-m", "release", "main"]);
  const report = JSON.parse(check("v2", "--parent", "2", "left", "right", "--json", "--details"));
  assert.deepEqual(report.source, { ref: "v2", sha, parent: { number: 2, sha: right } });
  assert.deepEqual(
    report.targets.map(({ status }) => status),
    ["PRESENT", "BEFORE"],
  );
  assert.deepEqual(report.targets[0].details, [{ path: "a", line: null, state: "present" }]);
  assert.match(check("--parent", "2", "v2"), /parent 2.*\nTARGET.*\nHEAD +yes +PRESENT +1\/1/);
  for (const args of [
    ["left", "--parent", "1"],
    ["main", "--parent", "3"],
    ["main", "--parent", "0"],
    ["main", "--parent", "1.5"],
    ["main", "--parent"],
    ["main", "--parent", "1", "--parent", "2"],
  ]) {
    const result = run(...args, "--json");
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /parent/i);
  }
});

test("require-present gates all targets on evidence while preserving the report", (t) => {
  const { snapshot, run, check } = repository(t);
  const base = snapshot("base", { x: "old", y: "old" });
  const fix = snapshot("fix", { x: "new", y: "new" }, base);
  snapshot("copy", { x: "new", y: "new" }, base);
  snapshot("partial", { x: "old", y: "new" }, fix);
  snapshot("main", { x: "?", y: "new" }, fix);
  assert.match(check("fix", "copy", "--require-present"), /copy +no +PRESENT/);
  for (const target of ["base", "partial", "HEAD"]) {
    const args = ["fix", target, "copy", "--details", "--json"];
    const result = run(...args, "--require-present");
    assert.equal(result.status, 2);
    assert.equal(result.stdout, check(...args));
    assert.equal(result.stderr, "");
  }
  assert.equal(run("fix", "missing", "--require-present").status, 1);
});

test("warns about Git's ref choice without corrupting JSON", (t) => {
  const { snapshot, git, run, check } = repository(t);
  const base = snapshot("base", { x: "old" });
  const fix = snapshot("fix", { x: "new" }, base);
  git(["tag", "fix", "base"]);
  git(["config", "core.warnAmbiguousRefs", "false"]);
  const result = run("fix", "refs/heads/fix", "--json");
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).source.sha, base);
  assert.match(result.stderr, /ambiguous.*refs\/heads\/.*refs\/tags\//i);
  assert.equal(JSON.parse(check("refs/heads/fix", "refs/tags/fix", "--json")).source.sha, fix);
});

test("follows snapshot evidence through cherry-pick, rebase, squash, revert and detached HEAD", (t) => {
  const { cwd, git, check } = repository(t);
  const commit = (name, file, text) => {
    writeFileSync(join(cwd, file), text);
    git(["add", "--", file]);
    git(["commit", "-qm", name]);
  };
  commit("base", "retry", "old\n");
  git(["switch", "-qc", "topic"]);
  commit("change", "retry", "new\n");
  git(["tag", "fix"]);
  commit("extra", "notes", "notes\n");
  git(["switch", "-q", "main"]);
  commit("release", "version", "1\n");
  git(["switch", "-qc", "picked"]);
  git(["cherry-pick", "fix"]);
  assert.match(git(["cherry", "picked", "fix"]), /^- /);
  git(["switch", "-qc", "undone"]);
  git(["revert", "--no-edit", "HEAD"]);
  assert.match(git(["cherry", "undone", "fix"]), /^- /);
  git(["switch", "-qc", "squashed", "main"]);
  git(["merge", "--squash", "topic"]);
  git(["commit", "-qm", "squash"]);
  git(["rebase", "-q", "main", "topic"]);
  git(["switch", "-q", "--detach", "fix"]);
  git(["revert", "--no-edit", "HEAD"]);
  const report = JSON.parse(
    check("fix", "picked", "undone", "squashed", "topic", "HEAD", "--json"),
  );
  assert.deepEqual(
    report.targets.map(({ inHistory, status }) => [inHistory, status]),
    [
      [false, "PRESENT"],
      [false, "BEFORE"],
      [false, "PRESENT"],
      [false, "PRESENT"],
      [true, "BEFORE"],
    ],
  );
  assert.match(check("fix"), /HEAD +yes +BEFORE/);
});

test("treats a rename as two entries and does not follow later renames", (t) => {
  const { cwd, git, check } = repository(t);
  writeFileSync(join(cwd, "old"), "value\n");
  git(["add", "old"]);
  git(["commit", "-qm", "base"]);
  git(["mv", "old", "new"]);
  git(["commit", "-qm", "rename"]);
  git(["mv", "new", "later"]);
  git(["commit", "-qm", "move again"]);
  const { targets } = JSON.parse(
    check("HEAD~1", "HEAD~2", "HEAD~1", "HEAD", "--details", "--json"),
  );
  assert.deepEqual(
    targets.map(({ status }) => status),
    ["BEFORE", "PRESENT", "PARTIAL"],
  );
  assert.deepEqual(targets[2].details, [
    { path: "new", line: null, state: "before" },
    { path: "old", line: null, state: "present" },
  ]);
});

test("uses entry identity for executable bits, symlinks and gitlinks", (t) => {
  const { snapshot, git, check } = repository(t);
  const base = snapshot("base", { tool: "run\n", link: "target" });
  git(["update-index", "--cacheinfo", "100755", git(["rev-parse", "base:tool"]), "tool"]);
  git(["update-index", "--cacheinfo", "120000", git(["rev-parse", "base:link"]), "link"]);
  git(["update-index", "--add", "--cacheinfo", "160000", base, "module"]);
  const fix = git(["commit-tree", git(["write-tree"]), "-p", base, "-m", "types"]);
  git(["update-ref", "refs/heads/main", fix]);
  const { targets } = JSON.parse(check("main", "base", "main", "--details", "--json"));
  assert.deepEqual(
    targets.map(({ status, total }) => [status, total]),
    [
      ["BEFORE", 3],
      ["PRESENT", 3],
    ],
  );
  assert.ok(targets.every((target) => target.details.every((detail) => detail.line === null)));
});

test("does not mistake a real shallow source for a root commit", (t) => {
  const { cwd, snapshot, git, options, run, check } = repository(t);
  const base = snapshot("base", { file: "a" });
  snapshot("main", { file: "b" }, base);
  git(["clone", "--no-local", "--depth=1", "-q", ".", "shallow"]);
  options.cwd = join(cwd, "shallow");
  assert.equal(git(["rev-parse", "--is-shallow-repository"]), "true");
  const result = run("HEAD", "--json");
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Missing parent 1 in this shallow clone/);
  git(["fetch", "-q", "--deepen=1"]);
  assert.match(check("HEAD"), /PRESENT +1\/1/);
});

test("batches literal paths from a subdirectory and keeps patches paired with their files", (t) => {
  const { cwd, git, check, options } = repository(t);
  const paths = Array.from({ length: 130 }, (_, i) => `src/[x] ${i}.txt`);
  paths.push("-leading", "other/نرخ");
  if (process.platform !== "win32") paths.push("a\tb\nc");
  const commit = (ref, first, second, parent) => {
    const ids = [first, second].map((value) => git(["hash-object", "-w", "--stdin"], value));
    git(
      ["update-index", "-z", "--index-info"],
      paths.map((path, i) => `100644 ${ids[i % 2]}\t${path}\0`).join(""),
    );
    const tree = git(["write-tree"]);
    const sha = git(["commit-tree", tree, "-m", ref, ...(parent ? ["-p", parent] : [])]);
    git(["update-ref", "refs/heads/" + ref, sha]);
    return sha;
  };
  const base = commit("base", "a\n", "old\n", null);
  const fix = commit("fix", "a\nb\n", "new\n", base);
  commit("main", "a\nb\n", "old\n", fix);
  options.cwd = join(cwd, "sub");
  mkdirSync(options.cwd);
  const [target] = JSON.parse(check("fix", "--details", "--json")).targets;
  assert.equal(target.status, "PARTIAL");
  assert.equal(target.total, paths.length);
  for (const { path, line, state } of target.details) {
    assert.ok(paths.includes(path));
    const even = paths.indexOf(path) % 2 === 0;
    assert.equal(line, even ? 2 : 1);
    assert.equal(state, even ? "present" : "before");
  }
});

test("keeps the original order and labels when several refs name one target", (t) => {
  const { snapshot, git, check } = repository(t);
  const base = snapshot("base", { file: "a" });
  snapshot("main", { file: "b" }, base);
  git(["tag", "alias", "main"]);
  const refs = ["HEAD", "base", "alias", "HEAD"];
  const { targets } = JSON.parse(check("main", "--json", "--details", ...refs));
  assert.deepEqual(
    targets.map(({ ref }) => ref),
    refs,
  );
  assert.deepEqual(targets[2], { ...targets[0], ref: "alias" });
  assert.deepEqual(targets[3], targets[0]);
});

test(
  "rejects non-UTF-8 change paths without reporting a replacement character",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const { git, run } = repository(t);
    const id = git(["hash-object", "-w", "--stdin"], "data");
    const input = Buffer.concat([Buffer.from(`100644 ${id}\t`), Buffer.from([255, 0])]);
    git(["update-index", "-z", "--index-info"], input);
    git(["update-ref", "refs/heads/main", git(["commit-tree", git(["write-tree"]), "-m", "root"])]);
    const result = run("HEAD", "--json");
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /non-UTF-8 path/);
  },
);

test("help and version work without Git and a comparison explains a missing executable", (t) => {
  const { env, run, check } = repository(t);
  env.PATH = "";
  assert.match(check("-h"), /--parent.*\n.*--details.*\n.*--json.*\n.*--require-present/);
  assert.match(check("--version"), /^\d+\.\d+\.\d+\s*$/);
  const result = run("HEAD", "--json");
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Git not found/);
});
