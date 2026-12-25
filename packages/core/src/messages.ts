import { parse as parseMf1, type Select } from "@messageformat/parser";
import { validate } from "messageformat";
import { type CST, messageFromCST, parseCST, stringifyCST } from "messageformat/cst";
import type { MessageDialect } from "./model.js";

// Revision 79 keeps the last attribute. Only change the transient tree.
export function prepareMf2(text: string): string {
  const tree = parseCST(text);
  if (tree.errors.length) throw tree.errors[0];
  function fold(expr: CST.Expression) {
    const attrs = new Map<string, CST.Attribute>();
    for (const attr of expr.attributes) attrs.set(attr.name.map((t) => t.value).join(""), attr);
    expr.attributes = [...attrs.values()];
  }
  for (const d of tree.declarations ?? [])
    if (d.type !== "junk" && d.value.type === "expression") fold(d.value);
  for (const pattern of tree.type === "select" ? tree.variants.map((v) => v.value) : [tree.pattern])
    for (const part of pattern.body) if (part.type === "expression") fold(part);
  const message = messageFromCST(tree);
  validate(message);
  return stringifyCST(tree);
}

const simple = new Set(["number", "date", "time", "spellout", "ordinal", "duration", "choice"]);
function checkTokens(tokens: Select["cases"][number]["tokens"]): void {
  for (const token of tokens) {
    if ("cases" in token) {
      if (!token.cases.some((c) => c.key === "other")) throw new SyntaxError("missing other");
      for (const c of token.cases) checkTokens(c.tokens);
    } else if (token.type === "function") {
      if (!simple.has(token.key.toLowerCase())) throw new TypeError("unknown type");
      if (token.key.toLowerCase() === "choice") {
        const options = token.param
          ?.map((part) => (part.type === "content" ? part.value : "{}"))
          .join("");
        if (
          !options ||
          options
            .split("|")
            .some(
              (part) =>
                !/^\s*[+-]?(?:∞|(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)\s*[#<≤]/.test(
                  part,
                ),
            )
        )
          throw new SyntaxError("invalid choice branch");
        if (token.param) checkTokens(token.param);
      }
    }
  }
}
export function messageError(format: MessageDialect, text: string) {
  try {
    if (format === "mf1") {
      const unquoted = text.replace(/''|'(?=[{}#|])(?:''|[^'])*(?:'|$)/g, "");
      let depth = 0;
      for (const c of unquoted) {
        if (c === "{") depth++;
        if (c === "}" && depth > 0) depth--;
      }
      if (depth) return "message.syntax";
      checkTokens(parseMf1(text, { strictPluralKeys: false }));
    }
    if (format === "mf2") prepareMf2(text);
  } catch (error) {
    if (error instanceof RangeError) return "incomplete";
    return error instanceof TypeError ||
      (error instanceof Error &&
        (error.constructor.name === "MessageDataModelError" ||
          ("type" in error && error.type === "duplicate-option-name")))
      ? "message.model"
      : "message.syntax";
  }
  return undefined;
}
