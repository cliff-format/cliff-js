import { CliffModelError, CliffValidationError } from "./errors.js";
import { isName, isWellFormedString } from "./identifiers.js";
import type { CliffDocument, CliffEntry, CliffGroup, CliffHeader, SpecVersion } from "./model.js";
import { type Declarations, hasErrors } from "./model.js";
import { canonicalExtension, parse } from "./parser.js";
import { validateDocument } from "./validator.js";

function assertRepresentable(value: string): void {
  if (!isWellFormedString(value)) {
    throw new CliffModelError("string contains an unpaired surrogate");
  }
  for (const char of value) {
    const code = char.codePointAt(0) as number;
    if (code === 0x0a || code === 0x0d || code === 0x09) continue;
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      throw new CliffModelError(
        `string contains an unrepresentable control character U+${code.toString(16).toUpperCase().padStart(4, "0")}`,
      );
    }
  }
}

function quote(value: string): string {
  assertRepresentable(value);
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
  return `"${escaped}"`;
}

function quotedList(items: readonly string[]): string {
  return "[" + items.map(quote).join(", ") + "]";
}

function bareList(items: readonly string[]): string {
  return "[" + items.join(", ") + "]";
}

function extensionLines(extensions: Record<string, string>): string[] {
  return Object.keys(extensions)
    .sort()
    .map((key) => {
      if (!isName(key) || !key.startsWith("x-")) {
        throw new CliffModelError(`invalid extension key '${key}'`);
      }
      const value = extensions[key] as string;
      assertRepresentable(value);
      if (value.includes("\n") || value.includes("\r")) {
        throw new CliffModelError(`extension '${key}' value must be single-line`);
      }
      return `${key}: ${value}`;
    });
}

function declarations(scope: Declarations, fields: Record<string, string | undefined>): string[] {
  const output: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    const op = scope.operations?.[key];
    if (op === "clear") {
      if (value !== undefined) throw new CliffModelError("clear conflicts with value");
      output.push(key + "::");
    } else if (value !== undefined) output.push(key + (op === "replace" ? ":: " : ": ") + value);
    else if (op && key !== "target") throw new CliffModelError("missing declared value: " + key);
  }
  return output;
}

function headerLines(header: CliffHeader, version: SpecVersion): string[] {
  const lines = [`CLIFF ${version}`];
  lines.push(`namespace: ${header.namespace}`);
  lines.push(`clan: ${header.clan}`);
  lines.push(`source-language: ${header.sourceLanguage}`);
  lines.push(`target-language: ${header.targetLanguage}`);
  if (header.version !== undefined) lines.push(`version: ${quote(header.version)}`);
  if (header.variant !== "standard") lines.push(`variant: ${header.variant}`);
  lines.push(...declarations(header, { format: header.format }));
  if (header.title !== undefined) lines.push(`title: ${quote(header.title)}`);
  if (header.info !== undefined) lines.push(`info: ${quote(header.info)}`);
  if (header.standard !== undefined) lines.push(`standard: ${quote(header.standard)}`);
  if (header.dependency.length > 0 || header.operations?.dependency)
    lines.push(`dependency: ${quotedList(header.dependency)}`);
  lines.push(...extensionLines(header.extensions));
  return lines;
}

function entryLines(entry: CliffEntry): string[] {
  const lines = [`<${entry.id}>`];
  lines.push(
    ...declarations(entry, {
      format: entry.format,
      source: entry.source === undefined ? undefined : quote(entry.source),
      target: entry.target === undefined ? undefined : quote(entry.target),
      type: entry.type,
      emotion: entry.emotion.length ? bareList(entry.emotion) : undefined,
      status: entry.status,
      context: entry.context === undefined ? undefined : quote(entry.context),
      "max-width": entry.maxWidth?.toString(),
    }),
  );
  if (entry.reference.length > 0 || entry.operations?.reference)
    lines.push(`reference: ${quotedList(entry.reference)}`);
  if (entry.reviewer !== undefined) lines.push(`reviewer: ${quote(entry.reviewer)}`);
  lines.push(...extensionLines(entry.extensions));
  return lines;
}

function groupLines(group: CliffGroup): string[] {
  const lines = [`[${group.path}]`];
  lines.push(
    ...declarations(group, {
      format: group.format,
      context: group.context === undefined ? undefined : quote(group.context),
      type: group.type,
      emotion: group.emotion.length ? bareList(group.emotion) : undefined,
      "max-width": group.maxWidth?.toString(),
    }),
  );
  lines.push(...extensionLines(group.extensions));
  for (const entry of group.entries) {
    lines.push("");
    lines.push(...entryLines(entry));
  }
  return lines;
}

export interface SerializeOptions {
  version?: SpecVersion;
}

export function serialize(document: CliffDocument, options: SerializeOptions = {}): string {
  const version = options.version ?? document.specVersion ?? "1.1";
  if (version !== document.specVersion && (version === "1.2" || document.specVersion === "1.2"))
    throw new CliffModelError("explicit message migration required");
  if (
    version !== "1.2" &&
    [document.header, ...document.groups.flatMap((g) => [g, ...g.entries])].some(
      (x) => x.operations || x.format !== undefined,
    )
  )
    throw new CliffModelError("legacy document has 1.2 declarations");
  const issues = validateDocument(document);
  if (hasErrors(issues)) throw new CliffValidationError(issues);
  const lines = headerLines(document.header, version);
  for (const group of document.groups) {
    lines.push("");
    lines.push(...groupLines(group));
  }
  const result =
    lines
      .map((line) => {
        if (version !== "1.2" || !line.startsWith("x-")) return line;
        const colon = line.indexOf(": ");
        return line.slice(0, colon + 2) + canonicalExtension(line.slice(colon + 2));
      })
      .join("\n") + "\n";
  parse(result);
  return result;
}
