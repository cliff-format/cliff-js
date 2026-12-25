import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkRenderedWidth,
  hasErrors,
  inspectIdentity,
  parse,
  parseTolerant,
  resolveEntry,
  serialize,
  validate,
} from "../src/index.js";

const root = new URL("../../../fixtures/upstream/conformance/1.2/", import.meta.url);
function load(name: string) {
  return JSON.parse(readFileSync(new URL(name + ".json", root), "utf8"));
}

const sample =
  "CLIFF 1.2\nnamespace: a\nclan: b\nsource-language: en\ntarget-language: fr\n[ui.a]\n<ok>\nsource: '}'\nstatus: initial\n[ui]\ntype: label\n<ok>\nsource: ''\nstatus: initial\n";
it("binds later parents and preserves short IDs", () => {
  const doc = parseTolerant(sample).document;
  expect(inspectIdentity(doc).occurrences).toBe(2);
  expect(validate(serialize(doc))).toEqual([]);
  expect(hasErrors(validate(sample.replace("[ui]", "[ui.a]")))).toBe(true);
});

describe("CLIFF 1.2 vectors", () => {
  for (const c of load("cases"))
    it(c.id, () => {
      const issues = validate(c.document);
      expect(hasErrors(issues), JSON.stringify(issues)).toBe(c.expected !== "accept");
      if (c.expected === "reject") return;
      const doc = parse(c.document);
      const resolved = Object.fromEntries(
        doc.groups.flatMap((g) =>
          g.entries.map((e) => {
            const r = resolveEntry(doc, g, e);
            return [
              "[" + g.path + "]<" + e.id + ">",
              {
                format: r.format,
                type: r.type,
                emotion: r.emotion,
                context: r.context ?? null,
                "max-width": r.maxWidth ?? null,
                source: e.source,
                target: e.target ?? null,
                status: e.status,
              },
            ];
          }),
        ),
      );
      expect(resolved).toEqual(c.resolved ?? c.resolvedBeforeMessageCheck);
      if (c.expected === "accept") {
        expect(serialize(doc)).toBe(c.canonical);
        expect(serialize(parse(c.canonical))).toBe(c.canonical);
      } else expect(() => serialize(doc)).toThrow();
    });
  for (const c of load("identity"))
    it(c.id, () => {
      expect(inspectIdentity(parse(c.document), c.completeInput)).toEqual(c.expected);
      if (c.completeInput)
        for (const tolerant of [false, true])
          expect(
            validate(c.document, { tolerant }).flatMap((i) => (i.conflict ? [i.conflict] : [])),
          ).toEqual(c.expected.batches[0]);
    });
  for (const c of load("acceptance").backend)
    it(c.id, () => {
      const text = sample.replace(
        "source: '}'",
        "format: " + c.format + "\nsource: " + JSON.stringify(c.decoded),
      );
      expect(hasErrors(validate(text))).toBe(c.static === "invalid");
    });
  it("resolves all format operations", () => {
    const { rows, forms, levels } = load("inheritance");
    for (const [indices, format, origin, operation] of rows) {
      const parts = [
        "CLIFF 1.2\nnamespace: a\nclan: b\nsource-language: en\ntarget-language: fr",
        "[ui]\ntype: label",
        "[ui.shop.dialog]",
        "<ask>\nsource: 'Hi'\nstatus: initial",
      ];
      const doc = parse(
        parts
          .map((p, i) => p + (forms[indices[i]] ? "\nformat" + forms[indices[i]] : ""))
          .join("\n"),
      );
      const [parent, g] = doc.groups;
      if (!parent || !g || !g.entries[0]) throw new Error("missing matrix scopes");
      expect(resolveEntry(doc, g, g.entries[0]).format).toBe(format);
      const scopes = [doc.header, parent, g, g.entries[0]];
      let actual = ["default", "default"];
      for (const [index, scope] of scopes.entries())
        if (scope.operations?.format) actual = [levels[index], scope.operations.format];
      expect(actual).toEqual([origin, operation]);
    }
  });
});

it("measures rendered lines and tracks missing coverage", () => {
  const check = (text: string) => checkRenderedWidth(16, [text], { covered: true });
  expect(check("👩‍💻 🇨🇳 👍🏽 1️⃣ ♥︎ ♥️").cells).toBe(16);
  expect(check("A\r\n中").cells).toBe(2);
  expect(check("").cells).toBe(0);
  expect(check("A\tB").status).toBe("incomplete");
  expect(checkRenderedWidth(5, ["A\tB"], { tabSize: 4, covered: true })).toEqual({
    status: "pass",
    cells: 5,
  });
  expect(checkRenderedWidth(4, ["Hi A"]).status).toBe("incomplete");
  expect(checkRenderedWidth(4, ["Hi A", "Hi Ada", undefined]).status).toBe("fail");
  expect(checkRenderedWidth(4, undefined).status).toBe("not-applicable");
});

for (const version of ["1.0", "1.1"])
  it("edits native " + version, () => {
    const text = sample
      .slice(0, sample.indexOf("[ui]\n"))
      .replace("1.2", version)
      .replace("source: '}'", "type: label\nsource: '{name}'\ntarget: '{$name}'")
      .replace("initial", "translated");
    const doc = parse(text);
    const group = doc.groups[0];
    const entry = group?.entries[0];
    if (!group || !entry) throw new Error("missing legacy entry");
    entry.source = "Hi {name}";
    expect(parse(serialize(doc)).specVersion).toBe(version);
    if (version === "1.0") entry.id = "SAVE_1";
    else doc.groups.push({ ...group, path: "ui.b" });
    expect(() => serialize(doc)).toThrow();
  });

it("canonicalizes continued extensions", () => {
  const doc = parse(sample + "x-title: 'a'\n'b'\nx-list: [ 'x', 001, ]\n[other,]\n");
  expect(serialize(doc)).toContain('x-list: ["x", 001, other]\nx-title: "ab"\n');
});

it.each([
  ["mf1", "{n,choice,0#none|1#{x,foo}}", false],
  ["mf1", "{n,choice,0#none|1#{x,NUMBER}}", true],
  ["mf2", "{$x :number bad=}", false],
  ["mf2", "{$x :number @a=one @a=two}", true],
] as const)("checks %s pattern %s", (format, pattern, valid) => {
  const input = sample.replace(
    "source: '}'",
    "format: " + format + "\nsource: " + JSON.stringify(pattern),
  );
  expect(!hasErrors(validate(input))).toBe(valid);
});
