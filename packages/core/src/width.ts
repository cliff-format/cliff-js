import { WIDE_RANGES, ZERO_WIDTH_RANGES } from "./generated/east-asian-width.js";

function inRanges(codePoint: number, ranges: readonly (readonly [number, number])[]): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const range = ranges[middle] as readonly [number, number];
    if (codePoint < range[0]) high = middle - 1;
    else if (codePoint > range[1]) low = middle + 1;
    else return true;
  }
  return false;
}

const emojiPresentation = /\p{Emoji_Presentation}/u;
const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

function clusterWidth(cluster: string): number {
  if (cluster.includes("\u200D") || cluster.includes("\uFE0F")) return 2;
  let emoji = false;
  let width = 0;
  for (const char of cluster) {
    const codePoint = char.codePointAt(0) as number;
    if (inRanges(codePoint, ZERO_WIDTH_RANGES)) continue;
    if (emojiPresentation.test(char)) emoji = true;
    if (inRanges(codePoint, WIDE_RANGES)) width += 2;
    else width += 1;
  }
  return emoji ? 2 : width;
}

export function displayWidth(text: string): number {
  if (segmenter !== null) {
    let total = 0;
    for (const { segment } of segmenter.segment(text)) total += clusterWidth(segment);
    return total;
  }
  let total = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) as number;
    if (inRanges(codePoint, ZERO_WIDTH_RANGES)) continue;
    total += emojiPresentation.test(char) || inRanges(codePoint, WIDE_RANGES) ? 2 : 1;
  }
  return total;
}

/** Omit outputs when the target is absent. A missing sample denotes an unknown output. */
export function checkRenderedWidth(
  limit: number | undefined,
  outputs: readonly (string | undefined)[] | undefined,
  { covered = false, tabSize }: { covered?: boolean; tabSize?: number } = {},
) {
  if (limit === undefined || outputs === undefined)
    return { status: "not-applicable", cells: undefined } as const;
  if (tabSize !== undefined && (!Number.isSafeInteger(tabSize) || tabSize <= 0))
    throw new RangeError("tabSize must be positive");
  let widest: number | undefined;
  for (const output of outputs) {
    if (output === undefined || (output.includes("\t") && tabSize === undefined)) {
      covered = false;
      continue;
    }
    for (const line of output.split(/\r\n?|\n/)) {
      let cells = 0;
      for (const [i, part] of line.split("\t").entries()) {
        if (i && tabSize) cells += tabSize - (cells % tabSize);
        cells += displayWidth(part);
      }
      widest = Math.max(widest ?? 0, cells);
    }
  }
  return {
    status:
      widest === undefined
        ? "incomplete"
        : widest > limit
          ? "fail"
          : covered
            ? "pass"
            : "incomplete",
    cells: widest,
  } as const;
}
