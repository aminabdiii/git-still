#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { compare, readChange, summarize } from "./src/compare.js";
import { inHistory, resolveCommit } from "./src/git.js";

const help = `git still <commit> [target ...] [options]

Check which parts of a change are still present on local branches and tags.
Targets default to HEAD. Remote-tracking refs reflect your last fetch.
IN HISTORY checks ancestry. PATCH checks the target's committed content.

  git still a1b2c3d origin/main v2.1.0
  git still HEAD origin/dev --details
  git still HEAD origin/dev --json --require-present

  --parent <n>       Compare with parent n of the source commit (default 1)
  --details          Show each edit, its source location and any uncertainty
  --json             Print a versioned JSON report
  --require-present  Exit 2 if any target is BEFORE, PARTIAL or UNCLEAR
  --version          Print the installed version
  -h, --help         Show this help

By default all completed comparisons exit 0. Input and Git errors exit 1.`;

function readReport(ref, targetRefs, details, parentNumber) {
  const sha = resolveCommit(ref);
  const commits = targetRefs.map((ref) => ({ ref, sha: resolveCommit(ref) }));
  const { parent, files } = readChange(sha, parentNumber);
  const source = { ref, sha };
  if (parentNumber) source.parent = { number: parentNumber, sha: parent };
  // Branches, tags and HEAD often describe the same snapshot.
  const byCommit = new Map();
  const targets = commits.map((target) => {
    if (!byCommit.has(target.sha)) {
      const results = compare(files, target.sha);
      byCommit.set(target.sha, {
        inHistory: inHistory(sha, target.sha),
        ...summarize(results),
        ...(details && { details: results }),
      });
    }
    return { ...target, ...byCommit.get(target.sha) };
  });
  return { source, targets };
}

function formatReport({ source, targets }) {
  const width = Math.max(8, ...targets.map(({ ref }) => ref.length)) + 3;
  const lines = [
    `Change ${source.sha.slice(0, 10)}` +
      (source.parent
        ? `  /  parent ${source.parent.number} ${source.parent.sha.slice(0, 10)}`
        : "") +
      "  /  local refs",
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

  const refs = [];
  let parentNumber;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--parent") {
      if (parentNumber !== undefined) throw new Error("Specify --parent only once");
      const value = args[++i];
      if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new Error("--parent requires a positive integer");
      }
      parentNumber = Number(value);
    } else if (!arg.startsWith("-")) {
      refs.push(arg);
    } else if (!["--details", "--json", "--require-present"].includes(arg)) {
      throw new Error(`Unknown option ${JSON.stringify(arg)}. Try git still -h`);
    }
  }
  const [ref, ...targets] = refs;
  if (!ref) throw new Error("Specify a commit. Try git still -h");
  if (!targets.length) targets.push("HEAD");
  const report = readReport(ref, targets, args.includes("--details"), parentNumber);
  if (args.includes("--require-present") && report.targets.some((t) => t.status !== "PRESENT")) {
    process.exitCode = 2;
  }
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
