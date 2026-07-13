import * as acorn from "acorn";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import postcss from "postcss";
import type {
  AnimationDraft,
  AnimationValidationReport,
  ValidationIssue,
} from "./types";

type HtmlNode = DefaultTreeAdapterMap["node"];

const ALLOWED_HTML_TAGS = new Set([
  "div",
  "span",
  "p",
  "section",
  "main",
  "article",
  "header",
  "footer",
  "button",
  "canvas",
  "h1",
  "h2",
  "h3",
  "ul",
  "ol",
  "li",
  "strong",
  "em",
  "small",
]);

const ALLOWED_HTML_ATTRIBUTES = new Set([
  "id",
  "class",
  "role",
  "title",
  "tabindex",
  "width",
  "height",
  "type",
  "disabled",
]);

const BLOCKED_GLOBAL_IDENTIFIERS = new Set([
  "eval",
  "Function",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "Worker",
  "SharedWorker",
  "importScripts",
  "localStorage",
  "sessionStorage",
  "indexedDB",
]);

const BLOCKED_MEMBER_PROPERTIES = new Set([
  "cookie",
  "location",
  "parent",
  "top",
  "opener",
  "sendBeacon",
]);

/** Validates all generated languages and returns deterministic repair feedback. */
export function validateAnimationDraft(
  draft: AnimationDraft,
): AnimationValidationReport {
  const issues = [
    ...validateHtml(draft.html),
    ...validateCss(draft.css),
    ...validateJavaScript(draft.javascript),
  ];
  return { valid: issues.length === 0, issues };
}

/** Parses HTML and applies a conservative element and attribute allowlist. */
function validateHtml(html: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  try {
    const fragment = parseFragment(html);
    walkHtml(fragment, issues);
  } catch (error) {
    issues.push({
      source: "html",
      code: "HTML_PARSE_ERROR",
      message:
        error instanceof Error ? error.message : "HTML could not be parsed",
    });
  }
  return issues;
}

/** Walks the parsed HTML tree without executing generated markup. */
function walkHtml(node: HtmlNode, issues: ValidationIssue[]): void {
  if ("tagName" in node) {
    if (!ALLOWED_HTML_TAGS.has(node.tagName)) {
      issues.push({
        source: "html",
        code: "HTML_TAG_BLOCKED",
        message: `The <${node.tagName}> element is not allowed`,
      });
    }
    for (const attribute of node.attrs) {
      const isAllowed =
        ALLOWED_HTML_ATTRIBUTES.has(attribute.name) ||
        attribute.name.startsWith("aria-") ||
        attribute.name.startsWith("data-");
      if (!isAllowed || attribute.name.toLowerCase().startsWith("on")) {
        issues.push({
          source: "html",
          code: "HTML_ATTRIBUTE_BLOCKED",
          message: `The ${attribute.name} attribute is not allowed`,
        });
      }
    }
  }
  if ("childNodes" in node) {
    for (const child of node.childNodes) walkHtml(child, issues);
  }
}

/** Parses CSS and rejects imports, executable legacy syntax, and network URLs. */
function validateCss(css: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  try {
    const root = postcss.parse(css);
    root.walkAtRules((rule) => {
      if (rule.name.toLowerCase() === "import") {
        issues.push({
          source: "css",
          code: "CSS_IMPORT_BLOCKED",
          message: "CSS @import rules are not allowed",
        });
      }
    });
    root.walkDecls((declaration) => {
      const value = declaration.value.toLowerCase();
      if (value.includes("expression(") || value.includes("behavior:")) {
        issues.push({
          source: "css",
          code: "CSS_EXECUTION_BLOCKED",
          message: `Executable CSS is not allowed in ${declaration.prop}`,
        });
      }
      for (const match of declaration.value.matchAll(/url\(([^)]+)\)/gi)) {
        const url = match[1].trim().replace(/^['"]|['"]$/g, "");
        if (!url.startsWith("data:image/")) {
          issues.push({
            source: "css",
            code: "CSS_EXTERNAL_URL_BLOCKED",
            message: "CSS URLs must be self-contained data images",
          });
        }
      }
    });
  } catch (error) {
    issues.push({
      source: "css",
      code: "CSS_PARSE_ERROR",
      message:
        error instanceof Error ? error.message : "CSS could not be parsed",
    });
  }
  return issues;
}

/** Parses JavaScript and rejects network, storage, navigation, and dynamic code APIs. */
function validateJavaScript(javascript: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  try {
    const ast = acorn.parse(javascript, {
      ecmaVersion: "latest",
      sourceType: "script",
    });
    walkJavaScript(ast, issues);
  } catch (error) {
    issues.push({
      source: "javascript",
      code: "JAVASCRIPT_PARSE_ERROR",
      message:
        error instanceof Error
          ? error.message
          : "JavaScript could not be parsed",
    });
  }
  return issues;
}

/** Recursively inspects an Acorn AST without evaluating generated code. */
function walkJavaScript(node: unknown, issues: ValidationIssue[]): void {
  if (!isRecord(node)) return;
  const nodeType = typeof node.type === "string" ? node.type : undefined;
  if (
    nodeType === "Identifier" &&
    typeof node.name === "string" &&
    BLOCKED_GLOBAL_IDENTIFIERS.has(node.name)
  ) {
    issues.push({
      source: "javascript",
      code: "JAVASCRIPT_GLOBAL_BLOCKED",
      message: `The ${node.name} API is not allowed`,
    });
  }
  if (nodeType === "ImportExpression") {
    issues.push({
      source: "javascript",
      code: "JAVASCRIPT_IMPORT_BLOCKED",
      message: "Dynamic imports are not allowed",
    });
  }
  if (nodeType === "MemberExpression") {
    const propertyName = getMemberPropertyName(node.property);
    if (propertyName && BLOCKED_MEMBER_PROPERTIES.has(propertyName)) {
      issues.push({
        source: "javascript",
        code: "JAVASCRIPT_MEMBER_BLOCKED",
        message: `The ${propertyName} property is not allowed`,
      });
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "start" || key === "end") continue;
    if (Array.isArray(value)) {
      for (const child of value) walkJavaScript(child, issues);
    } else if (isRecord(value)) {
      walkJavaScript(value, issues);
    }
  }
}

/** Reads static member property names from an Acorn node. */
function getMemberPropertyName(property: unknown): string | undefined {
  if (!isRecord(property)) return undefined;
  if (property.type === "Identifier" && typeof property.name === "string") {
    return property.name;
  }
  if (property.type === "Literal" && typeof property.value === "string") {
    return property.value;
  }
  return undefined;
}

/** Narrows unknown AST values to traversable records. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
