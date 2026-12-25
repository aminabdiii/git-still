#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { compare, readChange, summarize } from "./src/compare.js";
import { inHistory, resolveCommit } from "./src/git.js";

const help = `git still <commit> [target ...] [--details] [--json]

Check which parts of a change are still present on local branches and tags.
Targets default to HEAD. Remote-tracking refs reflect your last fetch.
For merge commits the change is relative to the first parent.

  git still a1b2c3d origin/main v2.1.0
  git still HEAD origin/dev --details
  git still HEAD origin/dev --json

  --details    Show each result and its location in the original change
  --json       Print the report as JSON
  --version    Print the installed version
  -h           Show this help`;

function readReport(ref, targetRefs, details) {
  const source = { ref, sha: resolveCommit(ref) };
  const commits = targetRefs.map((ref) => ({ ref, sha: resolveCommit(ref) }));
  const files = readChange(source.sha);
  const targets = commits.map((target) => {
    const ancestry = inHistory(source.sha, target.sha);
    const results = compare(files, target.sha);
    return {
      ...target,
      inHistory: ancestry,
      ...summarize(results),
      ...(details && { details: results }),
    };
  });
  return { source, targets };
}

function formatReport({ source, targets }) {
  const width = Math.max(8, ...targets.map(({ ref }) => ref.length)) + 3;
  const lines = [
    `Change ${source.sha.slice(0, 10)}  /  local refs`,
    "TARGET".padEnd(width) + "IN HISTORY   PATCH    MATCHED",
  ];

  for (const { ref, inHistory, status, matched, total, details = [] } of targets) {
    const ancestry = inHistory === null ? "?" : inHistory ? "yes" : "no";
    lines.push(ref.padEnd(width) + ancestry.padEnd(13) + status.padEnd(9) + `${matched}/${total}`);

    for (const { path, line, state, reason } of details) {
      const label = JSON.stringify(path).slice(1, -1);
      const location = line ? `${label}:${line}` : label;
      lines.push(`  ${state.padEnd(10)}${location}${reason ? "  " + reason : ""}`);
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

  const options = ["--details", "--json"];
  const [ref, ...targets] = args.filter((arg) => !options.includes(arg));
  const unknown = args.find((arg) => arg.startsWith("-") && !options.includes(arg));
  if (unknown) {
    throw new Error(`Unknown option ${JSON.stringify(unknown)}. Try git still -h`);
  }
  if (!ref) throw new Error("Specify a commit. Try git still -h");
  if (!targets.length) targets.push("HEAD");
  const report = readReport(ref, targets, args.includes("--details"));
  return args.includes("--json")
    ? JSON.stringify({ schemaVersion: 1, ...report }, null, 2)
    : formatReport(report);
}

try {
  console.log(main(process.argv.slice(2)));
} catch (error) {
  console.error("git-still: " + error.message);
  process.exitCode = 1;
}
