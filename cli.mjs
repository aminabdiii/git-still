#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { compare, readChange, summarize } from "./src/compare.js";
import { inHistory, resolveCommit } from "./src/git.js";

const help = `git still <commit> [target ...] [--details]

Check which parts of a change are still present on local branches and tags.
Targets default to HEAD. Remote-tracking refs reflect your last fetch.
For merge commits the change is relative to the first parent.

  git still a1b2c3d origin/main v2.1.0
  git still HEAD origin/dev --details

  --details    Show each result and its location in the original change
  --version    Print the installed version
  -h           Show this help`;

function report(ref, targets, details) {
  const source = resolveCommit(ref);
  const commits = targets.map((name) => ({ name, id: resolveCommit(name) }));
  const files = readChange(source);
  const width = Math.max(8, ...targets.map((name) => name.length)) + 3;
  const lines = [
    `Change ${source.slice(0, 10)}  /  local refs`,
    "TARGET".padEnd(width) + "IN HISTORY   PATCH    MATCHED",
  ];

  for (const { name, id } of commits) {
    const ancestry = inHistory(source, id);
    const results = compare(files, id);
    const { status, matched, total } = summarize(results);
    lines.push(name.padEnd(width) + ancestry.padEnd(13) + status.padEnd(9) + `${matched}/${total}`);
    if (!details) continue;

    for (const { path, line, state } of results) {
      const label = JSON.stringify(path).slice(1, -1);
      const location = line ? `${label}:${line}` : label;
      lines.push(`  ${state.padEnd(10)}${location}`);
    }
  }
  return lines.join("\n");
}

function main(args) {
  if (!args.length || args.includes("-h") || args.includes("--help")) return help;
  if (args.length === 1 && args[0] === "--version") {
    const manifest = readFileSync(new URL("./package.json", import.meta.url), "utf8");
    return JSON.parse(manifest).version;
  }

  const [ref, ...targets] = args.filter((arg) => arg !== "--details");
  const unknown = args.find((arg) => arg.startsWith("-") && arg !== "--details");
  if (unknown) {
    throw new Error(`Unknown option ${JSON.stringify(unknown)}. Try git still -h`);
  }
  if (!ref) throw new Error("Specify a commit. Try git still -h");
  if (!targets.length) targets.push("HEAD");
  return report(ref, targets, args.includes("--details"));
}

try {
  console.log(main(process.argv.slice(2)));
} catch (error) {
  console.error("git-still: " + error.message);
  process.exitCode = 1;
}
