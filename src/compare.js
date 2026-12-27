import { changedFiles, readBlob, readPatches, treeEntries } from "./git.js";
import { matchHunks, parseHunks } from "./patch.js";

export function readChange(commit, parentNumber) {
  const { parent, files } = changedFiles(commit, parentNumber);
  if (!files.length) {
    const base = parent ? `parent ${parentNumber ?? 1}` : "the empty tree";
    throw new Error(`The commit has no changes against ${base}`);
  }

  const modified = files.filter(
    ({ before, after }) => before?.mode.startsWith("100") && before.mode === after?.mode,
  );
  for (const { file, patch } of readPatches(parent, commit, modified)) {
    file.hunks = parseHunks(patch);
  }
  return { parent, files };
}

function sameEntry(left, right) {
  return left?.id === right?.id && left?.mode === right?.mode;
}

function compareFile(file, target) {
  const { before, after, hunks = [] } = file;
  const count = hunks.length || 1;

  if (sameEntry(after, target)) return Array(count).fill({ state: "present" });
  if (sameEntry(before, target)) return Array(count).fill({ state: "before" });
  if (!target) return Array(count).fill({ state: "unclear", reason: "PATH_MISSING" });
  if ((after ?? before).mode !== target.mode) {
    return Array(count).fill({ state: "unclear", reason: "MODE_MISMATCH" });
  }
  if (!hunks.length) return [{ state: "unclear", reason: "ENTRY_MISMATCH" }];
  const content = readBlob(target.id);
  if (content.includes("\0")) {
    return Array(count).fill({ state: "unclear", reason: "ENTRY_MISMATCH" });
  }
  return matchHunks(content, hunks);
}

export function compare(files, target) {
  const entries = treeEntries(target, files);
  return files.flatMap((file) => {
    const matches = compareFile(file, entries.get(file.path));
    return matches.map(({ state, reason }, index) => ({
      path: file.path,
      line: file.hunks?.[index]?.line ?? null,
      state,
      reason,
    }));
  });
}

export function summarize(results) {
  const total = results.length;
  const matched = results.filter((result) => result.state === "present").length;
  let status = "PARTIAL";
  if (results.some((result) => result.state === "unclear")) status = "UNCLEAR";
  else if (matched === total) status = "PRESENT";
  else if (matched === 0) status = "BEFORE";
  return { status, matched, total };
}
