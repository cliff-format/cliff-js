import { CliffParseError } from "./errors.js";
import {
  hasStyleObligation,
  isName,
  isStyleIdentifier,
  LANG_RE,
  stripLineTerminator,
} from "./identifiers.js";
import { normalizeInput } from "./input.js";
import { layoutFindings } from "./layout.js";
import { resolveLimits } from "./limits.js";
import { messageError } from "./messages.js";
import type {
  CliffDocument,
  CliffEntry,
  CliffGroup,
  IssueCategory,
  ValidateDocumentOptions,
  ValidationIssue,
} from "./model.js";
import { canonicalId, type ParseOptions, parseInternal } from "./parser.js";
import { declarationIssues, languageTag, resolveEntry } from "./revision.js";
import {
  EMOTION_TAGS,
  GLOSSARY_TYPES,
  SPEECH_TYPES,
  STATUS_TAGS,
  TYPE_TAGS,
  VARIANT_TAGS,
} from "./vocabulary.js";
import { displayWidth } from "./width.js";

export interface ValidateOptions extends ParseOptions {
  tolerant?: boolean;
  checkWidth?: boolean;
  checkLayout?: boolean;
  style?: boolean;
  onIdCollision?: "disambiguate" | "error";
}

function issue(line: number, category: IssueCategory, message: string, text = ""): ValidationIssue {
  return { line, category, message, text };
}

const FORMATTER_TYPES = new Set([
  "number",
  "date",
  "time",
  "duration",
  "spellout",
  "ordinal",
  "compact",
  "skeleton",
  "currency",
  "percent",
]);
const PLURAL_SELECTORS = new Set(["zero", "one", "two", "few", "many", "other"]);

function looksLikeMf2(text: string): boolean {
  return ["{{", ".match", ".input", ".local"].some((marker) => text.includes(marker));
}

function findMatchingBrace(text: string, open: number, end: number): number {
  let depth = 0;
  let index = open;
  while (index < end) {
    if (text[index] === "\\") {
      index += 2;
      continue;
    }
    if (text[index] === "{") depth++;
    else if (text[index] === "}") {
      depth--;
      if (depth === 0) return index;
    }
    index++;
  }
  return -1;
}

function findDoubleBraceClose(text: string, start: number): number {
  let index = start;
  while (index + 1 < text.length) {
    if (text[index] === "\\") {
      index += 2;
      continue;
    }
    if (text[index] === "}" && text[index + 1] === "}") return index;
    index++;
  }
  return -1;
}

function splitTopLevelIcu(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let index = 0;
  while (index < text.length) {
    const character = text[index] as string;
    if (character === "\\") {
      index += 2;
      continue;
    }
    if (character === "{") depth++;
    else if (character === "}") depth--;
    else if (character === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
    index++;
  }
  parts.push(text.slice(start));
  return parts;
}

function validIcuSelector(selector: string, kind: string): boolean {
  if (selector === "other") return true;
  if (kind === "plural" || kind === "selectordinal") {
    if (selector.length > 1 && selector[0] === "=") return /^[0-9]+$/.test(selector.slice(1));
    return PLURAL_SELECTORS.has(selector);
  }
  return selector.length > 0;
}

function validateIcuBranches(text: string, kind: string): string | undefined {
  let index = 0;
  let hasBranch = false;
  let hasOther = false;
  while (index < text.length) {
    while (index < text.length && /\s/.test(text[index] as string)) index++;
    if (index >= text.length) break;
    if (text[index] === "{") return "ICU branch has no selector";
    const selectorStart = index;
    while (index < text.length && !/\s/.test(text[index] as string) && text[index] !== "{") index++;
    const selector = text.slice(selectorStart, index);
    while (index < text.length && /\s/.test(text[index] as string)) index++;
    if (index >= text.length || text[index] !== "{") {
      if (selector.toLowerCase().startsWith("offset:")) continue;
      return "ICU branch has no body";
    }
    const close = findMatchingBrace(text, index, text.length);
    if (close < 0) return "unclosed ICU branch";
    if (!validIcuSelector(selector, kind)) return `unknown ${kind} selector '${selector}'`;
    hasBranch = true;
    if (selector === "other") hasOther = true;
    const error = validateIcuSequence(text, index + 1, close);
    if (error !== undefined) return error;
    index = close + 1;
  }
  if (!hasBranch) return `${kind} has no branches`;
  if (!hasOther) return `${kind} has no 'other' branch`;
  return undefined;
}

function validateIcuExpression(content: string): string | undefined {
  if (content.trim().length === 0) return "empty ICU placeholder";
  const parts = splitTopLevelIcu(content, ",");
  if ((parts[0] as string).trim().length === 0) return "ICU placeholder has no argument";
  if (parts.length === 1) return undefined;
  const kind = (parts[1] as string).trim();
  if (kind.length === 0) return "ICU placeholder has no type";
  if (kind === "choice") return undefined;
  if (kind === "plural" || kind === "selectordinal" || kind === "select") {
    if (parts.length < 3) return `${kind} has no branches`;
    return validateIcuBranches(parts.slice(2).join(","), kind);
  }
  if (!FORMATTER_TYPES.has(kind)) return `unknown ICU argument type '${kind}'`;
  return undefined;
}

function validateIcuSequence(text: string, start: number, end: number): string | undefined {
  let index = start;
  while (index < end) {
    if (text[index] === "\\") {
      index += 2;
      continue;
    }
    if (text[index] !== "{") {
      index++;
      continue;
    }
    const close = findMatchingBrace(text, index, end);
    if (close < 0) return "unclosed ICU placeholder";
    const error = validateIcuExpression(text.slice(index + 1, close));
    if (error !== undefined) return error;
    index = close + 1;
  }
  return undefined;
}

function validateMf2(text: string): string | undefined {
  const match = text.indexOf(".match");
  if (match < 0) return validateDoubleBracePatterns(text);
  let index = match + ".match".length;
  let hasPattern = false;
  let hasFallback = false;
  while (index < text.length) {
    const open = text.indexOf("{{", index);
    if (open < 0) break;
    hasPattern = true;
    if (text.slice(index, open).includes("*")) hasFallback = true;
    const close = findDoubleBraceClose(text, open + 2);
    if (close < 0) return "unclosed MF2 pattern";
    const error = validateIcuSequence(text, open + 2, close);
    if (error !== undefined) return error;
    index = close + 2;
  }
  if (!hasPattern) return ".match has no pattern";
  if (!hasFallback && text.slice(index).includes("*")) hasFallback = true;
  if (!hasFallback) return ".match has no '*' fallback";
  return undefined;
}

function validateDoubleBracePatterns(text: string): string | undefined {
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf("{{", index);
    if (open < 0) break;
    const close = findDoubleBraceClose(text, open + 2);
    if (close < 0) return "unclosed MF2 pattern";
    const error = validateIcuSequence(text, open + 2, close);
    if (error !== undefined) return error;
    index = close + 2;
  }
  return validateIcuSequence(text, 0, text.length);
}

function findIcuError(text: string): string | undefined {
  return looksLikeMf2(text) ? validateMf2(text) : validateIcuSequence(text, 0, text.length);
}

function mf1Cells(
  text: string,
  start: number,
  end: number,
  pluralNumber: string | undefined,
): number {
  let total = 0;
  let literal = "";
  let index = start;
  while (index < end) {
    const character = text[index] as string;
    if (character === "\\") {
      if (index + 1 < end) {
        literal += text[index + 1] as string;
        index += 2;
      } else {
        literal += character;
        index += 1;
      }
      continue;
    }
    if (character === "#" && pluralNumber !== undefined) {
      literal += pluralNumber;
      index += 1;
      continue;
    }
    if (character !== "{") {
      literal += character;
      index += 1;
      continue;
    }
    const close = findMatchingBrace(text, index, end);
    if (close < 0) {
      literal += character;
      index += 1;
      continue;
    }
    total += displayWidth(literal);
    literal = "";
    total += mf1Expression(text.slice(index + 1, close), pluralNumber);
    index = close + 1;
  }
  total += displayWidth(literal);
  return total;
}

function mf1Expression(content: string, pluralNumber: string | undefined): number {
  const parts = splitTopLevelIcu(content, ",");
  if (parts.length < 2) return 1;
  const kind = (parts[1] as string).trim().toLowerCase();
  if (kind !== "plural" && kind !== "selectordinal" && kind !== "select" && kind !== "choice") {
    return 1;
  }
  if (parts.length < 3) return 1;
  const widths = branchWidths(parts.slice(2).join(","), pluralNumber);
  return widths.length === 0 ? 1 : Math.max(...widths);
}

function branchWidths(text: string, pluralNumber: string | undefined): number[] {
  const widths: number[] = [];
  let index = 0;
  while (index < text.length) {
    while (index < text.length && /\s/.test(text[index] as string)) index++;
    if (index >= text.length) break;
    if (text[index] === "{") {
      const close = findMatchingBrace(text, index, text.length);
      if (close < 0) break;
      widths.push(mf1Cells(text, index + 1, close, pluralNumber));
      index = close + 1;
      continue;
    }
    const selectorStart = index;
    while (index < text.length && !/\s/.test(text[index] as string) && text[index] !== "{") {
      index++;
    }
    const selector = text.slice(selectorStart, index);
    while (index < text.length && /\s/.test(text[index] as string)) index++;
    if (index < text.length && text[index] === "{") {
      const close = findMatchingBrace(text, index, text.length);
      if (close < 0) break;
      widths.push(mf1Cells(text, index + 1, close, pluralNumber));
      index = close + 1;
    } else if (selector.toLowerCase().startsWith("offset:")) {
    } else {
      break;
    }
  }
  return widths;
}

function mf2Cells(text: string): number {
  const match = text.indexOf(".match");
  if (match < 0) return mf1Cells(text, 0, text.length, undefined);
  let index = match + ".match".length;
  let maximum = 0;
  while (index < text.length) {
    const open = text.indexOf("{{", index);
    if (open < 0) break;
    const close = findDoubleBraceClose(text, open + 2);
    if (close < 0) break;
    maximum = Math.max(maximum, mf1Cells(text, open + 2, close, undefined));
    index = close + 2;
  }
  return maximum > 0 ? maximum : mf1Cells(text, 0, text.length, undefined);
}

function icuMaxCells(text: string): number {
  if (!text.includes("{")) return displayWidth(text);
  if (looksLikeMf2(text)) return mf2Cells(text);
  return mf1Cells(text, 0, text.length, undefined);
}

function braceBalance(value: string, line: number): ValidationIssue[] {
  if (!value.includes("{") && !value.includes("}")) return [];
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i] as string;
    if (char === "\\" && i + 1 < value.length) {
      i++;
      continue;
    }
    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth < 0) {
        return [issue(line, "icu", "unmatched closing brace '}' inside string", value)];
      }
    }
  }
  if (depth !== 0) {
    return [issue(line, "icu", `unbalanced ICU braces: ${depth} unclosed '{'`, value)];
  }
  const error = findIcuError(value);
  if (error !== undefined) return [issue(line, "icu", error, value)];
  return [];
}

function badTag(key: string, value: string, allowed: ReadonlySet<string>): string {
  return `${key}: invalid tag '${value}'; allowed: ${[...allowed].sort().join(", ")}`;
}

function extensionIssues(
  extensions: Record<string, string>,
  line: number,
  scope: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(extensions).sort()) {
    if (!isName(key) || !key.startsWith("x-")) {
      issues.push(issue(line, "id", `invalid ${scope} extension key '${key}'`));
      continue;
    }
    issues.push(
      issue(
        line,
        "extension",
        `unknown ${scope} extension field '${key}' is ignored`,
        `${key}: ${extensions[key]}`,
      ),
    );
  }
  return issues;
}

function styleIdentifier(
  issues: ValidationIssue[],
  line: number,
  kind: string,
  value: string,
  text = "",
): void {
  if (!value || isStyleIdentifier(value) || !hasStyleObligation(value)) return;
  issues.push(
    issue(
      line,
      "style",
      `${kind} '${value}' is valid CLIFF but does not follow style/README.md (recommended: kebab-case or PascalCase, not mixed)`,
      text || value,
    ),
  );
}

export function effectiveMaxWidth(entry: CliffEntry, group: CliffGroup): number | undefined {
  return entry.maxWidth ?? group.maxWidth;
}

export function effectiveType(entry: CliffEntry, group: CliffGroup): string | undefined {
  return entry.type ?? group.type;
}

export function effectiveEmotion(entry: CliffEntry, group: CliffGroup): string[] {
  if (entry.emotion.length > 0) return [...entry.emotion];
  if (group.emotion.length > 0) return [...group.emotion];
  return SPEECH_TYPES.has(effectiveType(entry, group) ?? "") ? ["neutral"] : ["objective"];
}

export function effectiveContext(entry: CliffEntry, group: CliffGroup): string | undefined {
  const parts = [group.context, entry.context].filter(
    (part): part is string => part !== undefined && part.length > 0,
  );
  return parts.length > 0 ? parts.join(" ") : undefined;
}

export function validateDocument(
  document: CliffDocument,
  options: ValidateDocumentOptions = {},
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const header = document.header;

  const required: [string, string][] = [
    ["namespace", header.namespace],
    ["clan", header.clan],
    ["source-language", header.sourceLanguage],
    ["target-language", header.targetLanguage],
  ];
  for (const [key, value] of required) {
    if (value.length === 0) {
      issues.push(issue(0, "semantic", `missing required header field '${key}'`));
    }
  }
  if (header.namespace.length > 0 && !isName(header.namespace)) {
    issues.push(issue(0, "id", `invalid namespace '${header.namespace}'`));
  }
  if (header.clan.length > 0 && !isName(header.clan)) {
    issues.push(issue(0, "id", `invalid clan '${header.clan}'`));
  }
  if (
    header.sourceLanguage.length > 0 &&
    !(document.specVersion === "1.2"
      ? languageTag(header.sourceLanguage)
      : LANG_RE.test(header.sourceLanguage))
  ) {
    issues.push(issue(0, "semantic", `invalid source-language '${header.sourceLanguage}'`));
  }
  if (
    header.targetLanguage.length > 0 &&
    !(document.specVersion === "1.2"
      ? languageTag(header.targetLanguage)
      : LANG_RE.test(header.targetLanguage))
  ) {
    issues.push(issue(0, "semantic", `invalid target-language '${header.targetLanguage}'`));
  }
  if (!VARIANT_TAGS.has(header.variant)) {
    issues.push(issue(0, "vocabulary", badTag("variant", header.variant, VARIANT_TAGS)));
  }
  if (
    (document.specVersion === "1.2" || header.variant === "standard") &&
    document.groups.every((group) => group.entries.length === 0)
  ) {
    issues.push(issue(0, "semantic", "standard variant file has no entries"));
  }

  for (const finding of layoutFindings(document.path, header.clan, header.targetLanguage)) {
    issues.push(
      issue(
        0,
        options.checkLayout === true ? "semantic" : "warning",
        finding.message +
          (options.checkLayout === true ? "" : " (layout is a recommendation in CLIFF 1.1)"),
        finding.text,
      ),
    );
  }
  issues.push(...extensionIssues(header.extensions, 0, "header"));
  for (const correction of document.corrections) {
    issues.push(
      issue(
        correction.line,
        "correction",
        correction.before || correction.after
          ? `${correction.message} (was ${JSON.stringify(correction.before)}, now ${JSON.stringify(correction.after)})`
          : correction.message,
        correction.before || correction.after,
      ),
    );
  }

  const modern = document.specVersion === "1.2";
  const groups = new Map(document.groups.map((g) => [g.path, g]));
  if (modern) issues.push(...declarationIssues(document));
  const seenPaths = new Set<string>();
  const firstEntry = new Map<string, { line: number; canonical: string; source: string }>();
  const seenCanonical = new Set<string>();

  for (const group of document.groups) {
    if (group.path.length === 0 || !group.path.split(".").every((segment) => isName(segment))) {
      issues.push(issue(group.line, "id", `invalid section path '[${group.path}]'`));
    }
    if (!modern && seenPaths.has(group.path)) {
      issues.push(
        issue(group.line, "id", `duplicate section path '[${group.path}]'`, `[${group.path}]`),
      );
    }
    seenPaths.add(group.path);

    if (group.type !== undefined && !TYPE_TAGS.has(group.type)) {
      issues.push(
        issue(group.line, "vocabulary", badTag("type", group.type, TYPE_TAGS), group.type),
      );
    }
    for (const emotion of group.emotion) {
      if (!EMOTION_TAGS.has(emotion)) {
        issues.push(
          issue(group.line, "vocabulary", badTag("emotion", emotion, EMOTION_TAGS), emotion),
        );
      }
    }
    if (
      group.maxWidth !== undefined &&
      (!Number.isInteger(group.maxWidth) || group.maxWidth <= 0)
    ) {
      issues.push(issue(group.line, "semantic", "max-width must be a positive integer"));
    }
    if (!modern && group.context !== undefined)
      issues.push(...braceBalance(group.context, group.line));
    issues.push(...extensionIssues(group.extensions, group.line, "group"));

    for (const entry of group.entries) {
      if (!isName(entry.id)) {
        issues.push(issue(entry.line, "id", `invalid entry id '${entry.id}'`));
      }
      const canonical = canonicalId(header.namespace, header.clan, group.path, entry.id);
      const first = firstEntry.get(entry.id);
      if (!modern && first !== undefined) {
        issues.push(
          issue(
            entry.line,
            "id",
            `duplicate entry id '${entry.id}': also declared on line ${first.line} (source '${first.source}'); conflicting canonical IDs '${first.canonical}' and '${canonical}'; this line (source '${entry.source ?? ""}')`,
            `<${entry.id}>`,
          ),
        );
      } else {
        firstEntry.set(entry.id, { line: entry.line, canonical, source: entry.source ?? "" });
      }
      if (!modern && seenCanonical.has(canonical)) {
        issues.push(
          issue(entry.line, "id", `duplicate canonical id '${canonical}'`, `<${entry.id}>`),
        );
      }
      seenCanonical.add(canonical);

      if (entry.source === undefined) {
        issues.push(
          issue(entry.line, "semantic", `entry '${entry.id}' is missing required field 'source'`),
        );
      }
      if (entry.status === undefined) {
        issues.push(
          issue(entry.line, "semantic", `entry '${entry.id}' is missing required field 'status'`),
        );
      }
      const resolved = resolveEntry(document, group, entry, groups);
      const resolvedType = resolved.type;
      if (resolvedType === undefined) {
        issues.push(
          issue(
            entry.line,
            "semantic",
            `entry '${entry.id}' is missing required field 'type' and the group has no type`,
          ),
        );
      } else if (!TYPE_TAGS.has(resolvedType)) {
        issues.push(
          issue(entry.line, "vocabulary", badTag("type", resolvedType, TYPE_TAGS), resolvedType),
        );
      }
      if (
        entry.maxWidth !== undefined &&
        (!Number.isInteger(entry.maxWidth) || entry.maxWidth <= 0)
      ) {
        issues.push(issue(entry.line, "semantic", "max-width must be a positive integer"));
      }
      for (const emotion of entry.emotion) {
        if (!EMOTION_TAGS.has(emotion)) {
          issues.push(
            issue(entry.line, "vocabulary", badTag("emotion", emotion, EMOTION_TAGS), emotion),
          );
        }
      }
      if (entry.status !== undefined) {
        if (!STATUS_TAGS.has(entry.status)) {
          issues.push(
            issue(
              entry.line,
              "vocabulary",
              badTag("status", entry.status, STATUS_TAGS),
              entry.status,
            ),
          );
        }
        if (
          ["translated", "reviewed", "final"].includes(entry.status) &&
          entry.target === undefined
        ) {
          issues.push(
            issue(entry.line, "semantic", `status '${entry.status}' requires a target field`),
          );
        }
        if (entry.status === "initial" && entry.target !== undefined) {
          issues.push(issue(entry.line, "warning", "target is present but status is 'initial'"));
        }
      }
      for (const [side, value] of [
        ["source", entry.source],
        ["target", entry.target],
        ["context", entry.context],
        ["reviewer", entry.reviewer],
      ] as const) {
        if (value === undefined) continue;
        if (!modern) issues.push(...braceBalance(value, entry.line));
        else if (side === "source" || side === "target") {
          const category = messageError(resolved.format ?? "plain", value);
          if (category)
            issues.push(
              issue(
                entry.line,
                category,
                "invalid " + side + " " + resolved.format + " message",
                value,
              ),
            );
        }
      }
      issues.push(...extensionIssues(entry.extensions, entry.line, "entry"));

      if (options.checkWidth === true) {
        const maxWidth = resolved.maxWidth;
        if (maxWidth !== undefined && entry.target !== undefined) {
          if (modern && (resolved.format !== "plain" || entry.target.includes("\t"))) {
            issues.push(
              issue(entry.line, "warning", "width incomplete without renderer or tab policy"),
            );
            continue;
          }
          const cells = modern
            ? entry.target.split(/\r\n?|\n/).reduce((n, t) => Math.max(n, displayWidth(t)), 0)
            : icuMaxCells(entry.target);
          if (cells > maxWidth) {
            issues.push(
              issue(
                entry.line,
                "warning",
                `target display width ${cells} cells exceeds max-width ${maxWidth}: '${entry.target}'`,
                entry.target,
              ),
            );
          }
        }
      }

      if (header.variant === "glossary") {
        if (resolvedType !== undefined && !GLOSSARY_TYPES.has(resolvedType)) {
          issues.push(
            issue(
              entry.line,
              "warning",
              `glossary type '${resolvedType}' is not term-level; term-level types are: ${[...GLOSSARY_TYPES].sort().join(", ")}`,
              resolvedType,
            ),
          );
        }
        if (entry.target === undefined) {
          issues.push(issue(entry.line, "warning", "glossary entry is missing target"));
        }
      }
    }
  }

  for (const value of [header.title, header.info, header.standard]) {
    if (!modern && value !== undefined) issues.push(...braceBalance(value, 0));
  }

  if (options.style === true) {
    styleIdentifier(issues, 0, "namespace", header.namespace);
    styleIdentifier(issues, 0, "clan", header.clan);
    for (const group of document.groups) {
      for (const segment of group.path.split(".")) {
        styleIdentifier(issues, group.line, "group segment", segment, `[${group.path}]`);
      }
      for (const entry of group.entries) {
        styleIdentifier(issues, entry.line, "entry id", entry.id, `<${entry.id}>`);
      }
    }
  }

  return issues;
}

function usesEqualsSeparator(line: string): boolean {
  let quote: string | null = null;
  let escaped = false;
  for (const character of line) {
    if (quote !== null) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"') quote = character;
    else if (character === ":" || character === "=") return character === "=";
  }
  return false;
}

function terminatorStyleIssues(text: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] as string;
    const split = stripLineTerminator(raw);
    if (split.terminators.length > 0) {
      issues.push(
        issue(
          i + 1,
          "style",
          `line ends with a '${split.terminators.at(-1) as string}' terminator; CLIFF 1.1 accepts it but style/README.md recommends not writing it`,
          raw.trim(),
        ),
      );
    }
    const stripped = raw.trim();
    if (
      stripped.length > 0 &&
      !"[<\"'#".includes(stripped[0] as string) &&
      usesEqualsSeparator(raw)
    ) {
      issues.push(
        issue(
          i + 1,
          "style",
          "line uses '=' as its field separator; style/README.md recommends ':'",
          stripped,
        ),
      );
    }
  }
  return issues;
}

export function validate(
  input: string | Uint8Array,
  options: ValidateOptions = {},
): ValidationIssue[] {
  let document: CliffDocument;
  try {
    document = parseInternal(input, options, options.tolerant === true);
  } catch (error) {
    if (error instanceof CliffParseError) {
      return [issue(error.line, error.category, error.message, error.text)];
    }
    throw error;
  }
  const issues = validateDocument(document, options);
  if (options.style === true) {
    try {
      const normalized = normalizeInput(input, resolveLimits(options));
      issues.push(...terminatorStyleIssues(normalized.text));
    } catch {
      // A parse already succeeded, so normalization should not fail here.
    }
  }
  return issues;
}
