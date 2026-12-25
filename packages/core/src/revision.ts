import * as registry from "./generated/registry.js";
import type {
  CliffDocument,
  CliffEntry,
  CliffGroup,
  Conflict,
  MessageDialect,
  ValidationIssue,
} from "./model.js";
import { SPEECH_TYPES } from "./vocabulary.js";

export function resolveEntry(
  doc: CliffDocument,
  group: CliffGroup,
  entry: CliffEntry,
  index = new Map(doc.groups.map((g) => [g.path, g])),
) {
  const modern = doc.specVersion === "1.2";
  let format = modern ? doc.header.format : undefined;
  let type: string | undefined,
    context: string | undefined,
    emotion: string[] | undefined,
    maxWidth: number | undefined;
  const scopes: (CliffGroup | CliffEntry)[] = [];
  if (modern) {
    for (let dot = group.path.indexOf("."); dot >= 0; dot = group.path.indexOf(".", dot + 1)) {
      const ancestor = index.get(group.path.slice(0, dot));
      if (ancestor) scopes.push(ancestor);
    }
  }
  for (const s of [...scopes, group, entry]) {
    const op = s.operations;
    format = op?.format === "clear" ? undefined : (s.format ?? format);
    type = op?.type === "clear" ? undefined : (s.type ?? type);
    emotion = op?.emotion === "clear" ? undefined : s.emotion.length ? s.emotion : emotion;
    maxWidth = op?.["max-width"] === "clear" ? undefined : (s.maxWidth ?? maxWidth);
    if (op?.context === "clear") context = undefined;
    else if (s.context !== undefined) {
      if (context === undefined || op?.context === "replace") context = s.context;
      else
        context = modern
          ? [context, s.context].filter(Boolean).join(" ")
          : context + " " + s.context;
    }
  }
  return {
    format: format ?? (modern ? ("plain" as MessageDialect) : undefined),
    type,
    context,
    emotion: emotion ?? [SPEECH_TYPES.has(type ?? "") ? "neutral" : "objective"],
    maxWidth,
  };
}

export function inspectIdentity(doc: CliffDocument, complete = true) {
  const index = new Map<string, Conflict>();
  function collect(code: Conflict["code"], key: string, line: number, text: string) {
    const id = code + ":" + key;
    let conflict = index.get(id);
    if (!conflict) {
      conflict = { code, key, positions: [] };
      index.set(id, conflict);
    }
    conflict.positions.push({ line, column: text.search(/[^ \t]/) + 1, text });
  }
  const { namespace, clan } = doc.header;
  let occurrences = 0;
  for (const g of doc.groups) {
    collect("group.duplicate", g.path, g.line, g.marker ?? "[" + g.path + "]");
    for (const e of g.entries) {
      occurrences++;
      if (namespace && clan)
        collect(
          "id.duplicate",
          [namespace, clan, g.path, e.id].join("."),
          e.line,
          e.marker ?? "<" + e.id + ">",
        );
    }
  }
  return {
    occurrences,
    coverage: complete && namespace && clan ? "complete" : "incomplete",
    batches: complete ? [[...index.values()].filter((c) => c.positions.length > 1)] : [],
  };
}

export function declarationIssues(doc: CliffDocument): ValidationIssue[] {
  const issues: ValidationIssue[] = inspectIdentity(doc)
    .batches.flat()
    .map((conflict) => ({
      line: conflict.positions[0]?.line ?? 0,
      category: conflict.code,
      conflict,
      text: conflict.positions[0]?.text ?? "",
      message: conflict.key + " " + JSON.stringify(conflict.positions),
    }));
  for (const scope of [doc.header, ...doc.groups.flatMap((g) => [g, ...g.entries])]) {
    if (
      (scope.format !== undefined && !["plain", "mf1", "mf2"].includes(scope.format)) ||
      ("maxWidth" in scope && scope.maxWidth !== undefined && scope.maxWidth > 2147483647) ||
      ("emotion" in scope &&
        scope.operations?.emotion &&
        scope.operations.emotion !== "clear" &&
        !scope.emotion.length)
    )
      issues.push({
        line: "line" in scope ? scope.line : 0,
        category: "semantic",
        message: "invalid local declaration",
        text: "",
      });
  }
  return issues;
}

export function languageTag(value: string): boolean {
  const tag = value.toLowerCase();
  if (registry.grandfathered.has(tag) || registry.redundant.has(tag)) return true;
  if (!/^[a-z0-9]{1,8}(?:-[a-z0-9]{1,8})*$/.test(tag)) return false;
  const parts = tag.split("-");
  if (parts[0] === "x") return parts.length > 1;
  if (!registry.language.has(parts[0] ?? "")) return false;
  let i = registry.extlang.has(parts.slice(0, 2).join("-")) ? 2 : 1;
  for (const allowed of [registry.script, registry.region]) if (allowed.has(parts[i] ?? "")) i++;
  const used = new Set<string>();
  while (i < parts.length && registry.variant.has(parts[i] as string)) {
    const v = parts[i++] as string;
    if (used.has(v)) return false;
    used.add(v);
  }
  while (i < parts.length) {
    const key = parts[i++] as string;
    if (key === "x") return i < parts.length;
    if ((key !== "u" && key !== "t") || used.has(key) || (parts[i]?.length ?? 0) < 2) return false;
    used.add(key);
    while ((parts[i]?.length ?? 0) > 1) i++;
  }
  return true;
}
