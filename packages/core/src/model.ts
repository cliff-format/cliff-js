export type SpecVersion = "1.0" | "1.1" | "1.2";
export type MessageDialect = "plain" | "mf1" | "mf2";
export interface Declarations {
  format?: MessageDialect;
  operations?: Record<string, "assign" | "replace" | "clear">;
  marker?: string;
}
export interface Conflict {
  code: "group.duplicate" | "id.duplicate";
  key: string;
  positions: { line: number; column: number; text: string }[];
}

export type CliffInput = string | Uint8Array;

export type IssueCategory =
  | "group.duplicate"
  | "id.duplicate"
  | "message.syntax"
  | "message.model"
  | "incomplete"
  | "syntax"
  | "semantic"
  | "vocabulary"
  | "icu"
  | "id"
  | "extension"
  | "warning"
  | "correction"
  | "style";

export interface ValidationIssue {
  conflict?: Conflict;
  line: number;
  category: IssueCategory;
  message: string;
  text: string;
}

export type CorrectionCategory =
  | "list-shape"
  | "field-repeat"
  | "tag-quote"
  | "name-quote"
  | "name-normalized"
  | "id-collision"
  | "version";

export interface Correction {
  line: number;
  category: CorrectionCategory;
  message: string;
  before: string;
  after: string;
}

export const ADVISORY_CATEGORIES = ["warning", "extension", "correction", "style"] as const;

export function isAdvisory(issue: ValidationIssue): boolean {
  return (ADVISORY_CATEGORIES as readonly string[]).includes(issue.category);
}

export function hasErrors(issues: readonly ValidationIssue[]): boolean {
  return issues.some((issue) => !isAdvisory(issue));
}

export interface CliffHeader extends Declarations {
  namespace: string;
  clan: string;
  sourceLanguage: string;
  targetLanguage: string;
  version?: string;
  variant: string;
  title?: string;
  info?: string;
  standard?: string;
  dependency: string[];
  extensions: Record<string, string>;
}

export interface CliffGroup extends Declarations {
  path: string;
  line: number;
  context?: string;
  type?: string;
  emotion: string[];
  maxWidth?: number;
  entries: CliffEntry[];
  extensions: Record<string, string>;
}

export interface CliffEntry extends Declarations {
  id: string;
  line: number;
  source?: string;
  target?: string;
  type?: string;
  emotion: string[];
  status?: string;
  context?: string;
  maxWidth?: number;
  reference: string[];
  reviewer?: string;
  extensions: Record<string, string>;
}

export interface CliffDocument {
  specVersion: SpecVersion;
  header: CliffHeader;
  groups: CliffGroup[];
  path?: string;
  corrections: Correction[];
}

export interface TolerantParseResult {
  document: CliffDocument;
  corrections: Correction[];
}

export interface ValidateDocumentOptions {
  checkWidth?: boolean;
  checkLayout?: boolean;
  style?: boolean;
}

export function createExtensions(): Record<string, string> {
  return Object.create(null) as Record<string, string>;
}

export function createHeader(): CliffHeader {
  return {
    namespace: "",
    clan: "",
    sourceLanguage: "",
    targetLanguage: "",
    variant: "standard",
    dependency: [],
    extensions: createExtensions(),
  };
}

export function createDocument(specVersion: SpecVersion = "1.2"): CliffDocument {
  return {
    specVersion,
    header: createHeader(),
    groups: [],
    corrections: [],
  };
}
