import { PostStatus } from "@prisma/client";
import type { ReactNode } from "react";
import { cn } from "../client/utils";

// Small presentational helpers shared by the CMS pages. Kept dependency-free on
// purpose: the article renderer is a minimal, safe (React-element, never
// dangerouslySetInnerHTML) Markdown subset so we don't pull in a parser for the
// handful of constructs the write agent emits.

// --- Page shell ------------------------------------------------------------
// The CMS pages are top-level app features (peers of the demo app), rendered
// inside the main navbar shell — not the admin dashboard. This gives them a
// consistent, roomy header + max-width container.
export function PageShell({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-7xl px-6 py-10 lg:px-8 lg:py-14">
      <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-foreground text-3xl font-bold tracking-tight">
            {title}
          </h1>
          {subtitle && (
            <p className="text-muted-foreground mt-1.5 max-w-2xl">{subtitle}</p>
          )}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

// --- Status badge ----------------------------------------------------------
const STATUS_STYLES: Record<PostStatus, string> = {
  [PostStatus.DRAFT]: "bg-muted text-muted-foreground border-border",
  [PostStatus.PENDING_REVIEW]: "bg-warning/10 text-warning border-warning/20",
  [PostStatus.APPROVED]: "bg-success/10 text-success border-success/20",
  [PostStatus.REJECTED]: "bg-destructive/10 text-red-500 border-destructive/20",
  [PostStatus.PUBLISHED]: "bg-primary/10 text-primary border-primary/20",
};

const STATUS_LABELS: Record<PostStatus, string> = {
  [PostStatus.DRAFT]: "Draft",
  [PostStatus.PENDING_REVIEW]: "In Review",
  [PostStatus.APPROVED]: "Approved",
  [PostStatus.REJECTED]: "Rejected",
  [PostStatus.PUBLISHED]: "Published",
};

export function StatusBadge({ status }: { status: PostStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        STATUS_STYLES[status],
      )}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

// --- Date formatting -------------------------------------------------------
export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// --- Minimal Markdown renderer ---------------------------------------------
// Inline: ![alt](url) images, **bold**, *italic*, `code`, [text](url) links.
// Block: #/##/### headings, - / * bullet lists, and paragraphs. Anything else
// falls through as text. The image alternative is listed first so `![...]( )`
// is matched as an image rather than as a `!` followed by a link.
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const pattern =
    /(!\[([^\]]*)\]\(([^)\s]+)\))|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(`([^`]+)`)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const key = `${keyPrefix}-${i++}`;
    if (match[1]) {
      nodes.push(
        <img
          key={key}
          src={match[3]}
          alt={match[2]}
          loading="lazy"
          className="rounded-md"
        />,
      );
    } else if (match[4]) {
      nodes.push(
        <a key={key} href={match[6]} target="_blank" rel="noopener noreferrer">
          {match[5]}
        </a>,
      );
    } else if (match[7]) {
      nodes.push(<strong key={key}>{match[8]}</strong>);
    } else if (match[9]) {
      nodes.push(<em key={key}>{match[10]}</em>);
    } else if (match[11]) {
      nodes.push(<code key={key}>{match[12]}</code>);
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

export function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let key = 0;
  // Running heading index, kept in lockstep with `extractHeadings` so the
  // anchor ids the TOC links to match the ids rendered here (`section-N`).
  let headingIndex = 0;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const text = paragraph.join(" ");
    blocks.push(<p key={`p-${key++}`}>{renderInline(text, `p-${key}`)}</p>);
    paragraph = [];
  };
  const flushList = () => {
    if (list.length === 0) return;
    const items = list;
    blocks.push(
      <ul key={`ul-${key++}`}>
        {items.map((item, idx) => (
          <li key={idx}>{renderInline(item, `li-${key}-${idx}`)}</li>
        ))}
      </ul>,
    );
    list = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const heading = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    const bullet = /^[-*]\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      const content = renderInline(heading[2], `h-${key}`);
      // `scroll-mt-24` keeps the target clear of the fixed navbar when the TOC
      // scrolls to a heading; `id` is the anchor the TOC links to.
      const id = `section-${headingIndex++}`;
      if (level === 1)
        blocks.push(
          <h1 key={`h-${key++}`} id={id} className="scroll-mt-24">
            {content}
          </h1>,
        );
      else if (level === 2)
        blocks.push(
          <h2 key={`h-${key++}`} id={id} className="scroll-mt-24">
            {content}
          </h2>,
        );
      else
        blocks.push(
          <h3 key={`h-${key++}`} id={id} className="scroll-mt-24">
            {content}
          </h3>,
        );
    } else if (bullet) {
      flushParagraph();
      list.push(bullet[1]);
    } else if (trimmed === "") {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(trimmed);
    }
  }
  flushParagraph();
  flushList();

  return (
    <div className="prose prose-slate dark:prose-invert max-w-none">
      {blocks}
    </div>
  );
}

// Strip the inline Markdown markers so TOC entries / plain-text uses read
// cleanly (e.g. "**Bold** [link](url)" -> "Bold link").
function stripInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)\s]+\)/g, "$1") // image -> alt text
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1") // link -> label
    .replace(/\*\*([^*]+)\*\*/g, "$1") // bold
    .replace(/\*([^*]+)\*/g, "$1") // italic
    .replace(/`([^`]+)`/g, "$1"); // inline code
}

export type Heading = { id: string; text: string; level: number };

// Extract the heading outline from a Markdown source for a table of contents.
// Ids are assigned by heading order (`section-0`, `section-1`, …) exactly as the
// `Markdown` renderer does, so TOC anchors resolve to the rendered headings.
export function extractHeadings(source: string): Heading[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const headings: Heading[] = [];
  let index = 0;
  for (const line of lines) {
    const match = /^(#{1,3})\s+(.*)$/.exec(line.trim());
    if (match) {
      headings.push({
        id: `section-${index++}`,
        text: stripInline(match[2]).trim(),
        level: match[1].length,
      });
    }
  }
  return headings;
}
