import matter from "gray-matter";
import { prisma } from "wasp/server";
import { type BatchImportCmsPostsFromMarkdown } from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../../server/validation";
import { recordCmsOperationLog } from "../service/auditLog";
import { requireCmsAuthor } from "../service/authz";
import { generateUniqueSlug } from "../service/slug";
import { autoSummary } from "../service/summary";

async function isSlugTaken(slug: string): Promise<boolean> {
  const existing = await prisma.cmsPost.findUnique({ where: { slug } });
  return !!existing;
}

function deriveTitleFromFileName(fileName: string): string {
  return fileName
    .replace(/\.md$/i, "")
    .replace(/[-_]/g, " ")
    .trim();
}

const markdownFileSchema = z.object({
  fileName: z.string().nonempty(),
  rawContent: z.string(),
});

const batchImportInputSchema = z.object({
  files: z.array(markdownFileSchema).min(1).max(50),
});

type BatchImportInput = z.infer<typeof batchImportInputSchema>;

type BatchImportOutput = {
  created: { id: string; title: string; slug: string }[];
  failed: { fileName: string; reason: string }[];
};

/**
 * Bonus feature (doc 5.4): parses frontmatter (`title`/`slug`/`summary`,
 * all optional) + Markdown body per file and creates one draft CmsPost per
 * file. Uses the same Markdown content format as the post editor
 * (src/cms/components/MarkdownEditor.tsx), so imported drafts are editable
 * immediately with no format conversion step.
 */
export const batchImportCmsPostsFromMarkdown: BatchImportCmsPostsFromMarkdown<
  BatchImportInput,
  BatchImportOutput
> = async (rawArgs, context) => {
  const profile = await requireCmsAuthor(context);
  const { files } = ensureArgsSchemaOrThrowHttpError(
    batchImportInputSchema,
    rawArgs,
  );

  const created: BatchImportOutput["created"] = [];
  const failed: BatchImportOutput["failed"] = [];

  for (const file of files) {
    try {
      const parsed = matter(file.rawContent);
      const frontmatterTitle = (parsed.data.title as string | undefined)?.trim();
      const title = frontmatterTitle || deriveTitleFromFileName(file.fileName);
      const content = parsed.content.trim();

      if (!title) {
        throw new Error("无法解析出文章标题（frontmatter 缺少 title 且文件名为空）");
      }

      const { slug } = await generateUniqueSlug(
        (parsed.data.slug as string | undefined) || title,
        isSlugTaken,
      );

      const post = await context.entities.CmsPost.create({
        data: {
          title,
          content,
          summary: autoSummary(content, parsed.data.summary as string | undefined),
          slug,
          status: "draft",
          author: { connect: { id: profile.id } },
        },
      });

      created.push({ id: post.id, title: post.title, slug: post.slug });
    } catch (err) {
      failed.push({
        fileName: file.fileName,
        reason: err instanceof Error ? err.message : "Unknown error",
      });
    }
  }

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "create_post",
    operateDesc: `Markdown 批量导入：成功 ${created.length} 篇，失败 ${failed.length} 篇`,
  });

  return { created, failed };
};
