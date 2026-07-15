import { PostStatus, type PrismaClient } from "@prisma/client";
import { slugify } from "./slug";

/**
 * Seeds a small, realistic blog dataset (one author, a few tags, and posts in
 * every lifecycle state) so the CMS has something to show right after setup.
 *
 * Registered in `app.db.seeds` and run via `wasp db seed`.
 * It is idempotent: it upserts by slug/name, so running it repeatedly is safe.
 */
export async function seedBlogContent(prismaClient: PrismaClient) {
  const author = await prismaClient.author.upsert({
    where: { slug: "jane-doe" },
    update: {},
    create: {
      name: "Jane Doe",
      slug: "jane-doe",
      bio: "Product engineer writing about building SaaS with Wasp.",
    },
  });

  const tagNames = ["Engineering", "Product", "SEO"];
  const tags = await Promise.all(
    tagNames.map((name) =>
      prismaClient.tag.upsert({
        where: { name },
        update: {},
        create: { name, slug: slugify(name) },
      }),
    ),
  );
  const tagBySlug = (slug: string) => tags.find((t) => t.slug === slug)!;

  const posts: {
    title: string;
    status: PostStatus;
    excerpt: string;
    tagSlugs: string[];
    publishedDaysAgo?: number;
  }[] = [
    {
      title: "Launching our SaaS with Open SaaS",
      status: PostStatus.PUBLISHED,
      excerpt: "How we went from idea to production in a weekend.",
      tagSlugs: ["engineering", "product"],
      publishedDaysAgo: 7,
    },
    {
      title: "A practical guide to technical SEO",
      status: PostStatus.PUBLISHED,
      excerpt: "Canonical tags, sitemaps, and structured data, explained.",
      tagSlugs: ["seo"],
      publishedDaysAgo: 2,
    },
    {
      title: "Draft: things we learned building the CMS",
      status: PostStatus.DRAFT,
      excerpt: "Notes that are not ready for prime time yet.",
      tagSlugs: ["engineering"],
    },
    {
      title: "Old announcement (archived)",
      status: PostStatus.ARCHIVED,
      excerpt: "Kept for history, no longer shown publicly.",
      tagSlugs: ["product"],
      publishedDaysAgo: 90,
    },
  ];

  for (const p of posts) {
    const slug = slugify(p.title);
    const publishedAt =
      p.publishedDaysAgo !== undefined
        ? new Date(Date.now() - p.publishedDaysAgo * 24 * 60 * 60 * 1000)
        : null;

    await prismaClient.post.upsert({
      where: { slug },
      update: {},
      create: {
        title: p.title,
        slug,
        excerpt: p.excerpt,
        content: `# ${p.title}\n\n${p.excerpt}\n\nWritten with the Open SaaS blog CMS.`,
        status: p.status,
        publishedAt,
        metaTitle: p.title,
        metaDescription: p.excerpt,
        author: { connect: { id: author.id } },
        tags: {
          connect: p.tagSlugs.map((s) => ({ id: tagBySlug(s).id })),
        },
      },
    });
  }
}
