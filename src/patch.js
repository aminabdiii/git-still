// Each hunk contains the old and new lines plus their shared context.
export function parseHunks(patch) {
  return patch.split("\n@@ ").slice(1).map(parseHunk);
}

function parseHunk(block) {
  const [header, ...lines] = block.split("\n");
  let nextLine = Number(header.match(/\+(\d+)/)[1]);
  let firstChange;
  let before = "";
  let after = "";
  let added = false;
  let removed = false;
  let lastPrefix;

  for (const [index, line] of lines.entries()) {
    const prefix = line[0];
    if (![" ", "+", "-"].includes(prefix)) continue;
    lastPrefix = prefix;
    if (prefix === "+") added = true;
    if (prefix === "-") removed = true;

    // Git adds a marker after a final line that has no newline in the blob.
    const endsFile = lines[index + 1]?.startsWith("\\");
    const text = line.slice(1) + (endsFile ? "" : "\n");
    if (prefix !== " ") firstChange ??= nextLine;
    if (prefix !== "+") before += text;
    if (prefix !== "-") {
      after += text;
      nextLine++;
    }
  }

  // For a pure insertion or deletion the shorter side is only context.
  // At a file edge that context must still touch the same boundary.
  const contextOnly = !added || !removed;
  return {
    before,
    after,
    line: Math.max(1, firstChange),
    anchorStart: contextOnly && lines[0][0] !== " ",
    anchorEnd: contextOnly && lastPrefix !== " ",
  };
}

function locate(text, block) {
  if (!block) return null;
  const pattern = "\n" + block;
  if (!block.endsWith("\n")) {
    if (!text.endsWith(pattern)) return null;
    return { start: text.length - block.length, end: text.length };
  }

  const first = text.indexOf(pattern);
  if (first === -1) return null;
  return {
    start: first + 1,
    end: first + pattern.length,
    repeated: text.lastIndexOf(pattern) !== first,
  };
}

function contains(outer, inner) {
  return outer.start <= inner.start && inner.end <= outer.end;
}

function matchHunk(text, hunk) {
  const before = locate(text, hunk.before);
  const after = locate(text, hunk.after);
  if (before?.repeated || after?.repeated) {
    return { state: "unclear", reason: "MULTIPLE_MATCHES" };
  }

  const context = hunk.before.length < hunk.after.length ? before : after;
  if (context && (!before || !after)) {
    if (
      (hunk.anchorStart && context.start !== 1) ||
      (hunk.anchorEnd && context.end !== text.length)
    ) {
      return { state: "unclear", reason: "NO_MATCH" };
    }
  }

  // At a file edge, inserting a line can leave the entire old context
  // inside the new block. Two independent matches remain ambiguous.
  if (after && (!before || contains(after, before))) {
    return { ...after, state: "present" };
  }
  if (before && (!after || contains(before, after))) {
    return { ...before, state: "before" };
  }
  return { state: "unclear", reason: before && after ? "BOTH_VERSIONS" : "NO_MATCH" };
}

export function matchHunks(content, hunks) {
  // Give the first line the same boundary as every other line.
  const text = "\n" + content;
  const matches = hunks.map((hunk) => matchHunk(text, hunk));

  // Two independent edits cannot claim the same lines in the target.
  const byPosition = matches.filter((match) => match.start !== undefined);
  byPosition.sort((a, b) => a.start - b.start);
  let furthest;
  for (const match of byPosition) {
    if (furthest && match.start < furthest.end) {
      furthest.state = "unclear";
      match.state = "unclear";
      furthest.reason = "OVERLAPPING_MATCHES";
      match.reason = "OVERLAPPING_MATCHES";
    }
    if (!furthest || match.end > furthest.end) furthest = match;
  }
  return matches;
}
