import { changedFiles, readBlob, readPatch, treeEntries } from "./git.js";
import { matchHunks, parseHunks } from "./patch.js";

export function readChange(commit) {
  const files = changedFiles(commit);
  if (!files.length) {
    throw new Error("The commit has no changes against its first parent");
  }

  return files.map((file) => {
    const { before, after } = file;
    const canDiff = before?.mode.startsWith("100") && before.mode === after?.mode;
    const hunks = canDiff ? parseHunks(readPatch(before.id, after.id)) : [];
    return { ...file, hunks };
  });
}

function sameEntry(left, right) {
  return left?.id === right?.id && left?.mode === right?.mode;
}

function compareFile(file, target) {
  const { before, after, hunks } = file;
  const count = hunks.length || 1;

  if (sameEntry(after, target)) return Array(count).fill("present");
  if (sameEntry(before, target)) return Array(count).fill("before");
  if (!hunks.length || after.mode !== target?.mode) {
    return Array(count).fill("unclear");
  }

  return matchHunks(readBlob(target.id), hunks);
}

export function compare(files, target) {
  const entries = treeEntries(
    target,
    files.map((file) => file.path),
  );
  return files.flatMap((file) => {
    const states = compareFile(file, entries.get(file.path));
    return states.map((state, index) => ({
      path: file.path,
      line: file.hunks[index]?.line,
      state,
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
