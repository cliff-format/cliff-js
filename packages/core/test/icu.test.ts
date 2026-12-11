import { describe, expect, it } from "vitest";
import { displayWidth, validate } from "../src/index.js";

function document(target: string, maxWidth = 1): string {
  return `CLIFF 1.1
namespace: demo
clan: settings
source-language: en-US
target-language: zh-CN

[main]
type: label
max-width: ${maxWidth}

<a>
source: "S"
target: ${JSON.stringify(target)}
status: final
`;
}

function issuesFor(target: string, maxWidth = 1000) {
  return validate(document(target, maxWidth), { checkWidth: true });
}

function messages(target: string): string[] {
  return issuesFor(target, 1).map((issue) => issue.message);
}

describe("ICU syntax", () => {
  it.each([
    "{}",
    "{count, }",
    "{count, invoice}",
    "{count, plural}",
    "{count, plural, one {x}}",
    "{count, plural, foo {x} other {y}}",
    "{g, select, {x} other {y}}",
    "{count, plural, =x {one} other {many}}",
    ".match $n 0 {{x}}",
    ".match $n 0 {{x}",
    "{{x}",
    "unclosed {",
  ])("reports %s", (target) => {
    expect(issuesFor(target).some((issue) => issue.category === "icu")).toBe(true);
  });

  it("accepts the structural forms", () => {
    for (const target of [
      "{count, plural, offset:1 =0 {none} one {# item} other {# items}}",
      "{g, select, male {he} other {they}}",
      "{{a pattern}}",
      "{n, number, ::currency/EUR}",
      "{n, choice, 0#none|1#one}",
    ]) {
      expect(issuesFor(target).filter((issue) => issue.category === "icu")).toEqual([]);
    }
  });
});

describe("ICU width", () => {
  it("measures plural, select and MF2 variants", () => {
    expect(messages("{n, plural, one {x} other {many many items}}").join(" ")).toContain(
      "15 cells",
    );
    expect(messages(".match $n 0 {{x}} * {{many many items}}").join(" ")).toContain("15 cells");
  });

  it("uses one cell for a placeholder and the number token", () => {
    expect(messages("Hi {name}!").join(" ")).toContain("5 cells");
    expect(messages("{n, plural, other {# items}}").join(" ")).toContain("7 cells");
  });
});

describe("display width", () => {
  it.each([
    ["🇨🇳", 2],
    ["👍🏽", 2],
    ["1️⃣", 2],
    ["🏳️‍🌈", 2],
    ["👨‍👩‍👧‍👦", 2],
    ["e\u0301", 1],
    ["\u200b", 0],
    ["\u00ad", 0],
    ["分辨率", 6],
  ])("measures %s", (text, cells) => {
    expect(displayWidth(text)).toBe(cells);
  });
});
