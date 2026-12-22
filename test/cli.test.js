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
  const options = { cwd, env, encoding: "utf8" };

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

  return { cwd, git, snapshot, run, check };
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
  const output = check("fix", "repeated", "both", "moved", "suffix");
  assert.match(output, /repeated +yes +UNCLEAR/);
  assert.match(output, /both +yes +UNCLEAR/);
  assert.match(output, /moved +yes +PRESENT/);
  assert.match(output, /suffix +yes +UNCLEAR/);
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
  for (const args of [["base", "main", "missing"], ["--oops"], ["--details"], ["main"]]) {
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
  const output = check("fix", "fix", "one", "previous");
  assert.match(output, /fix +yes +PRESENT +2\/2/);
  assert.match(output, /one +yes +UNCLEAR +0\/2/);
  assert.match(output, /previous +yes +UNCLEAR +0\/2/);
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
});
