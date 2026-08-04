export const SUMMARY_MAX_LENGTH = 120;

export function stripMarkdown(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links -> link text
    .replace(/[#*_`>~]/g, "") // heading/emphasis/code/quote markers
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function autoSummary(content: string, existingSummary?: string | null): string {
  const trimmedExisting = existingSummary?.trim();
  if (trimmedExisting) {
    return trimmedExisting;
  }
  return stripMarkdown(content).slice(0, SUMMARY_MAX_LENGTH);
}
