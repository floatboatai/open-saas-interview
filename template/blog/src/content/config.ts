import { docsSchema, i18nSchema } from "@astrojs/starlight/schema";
import { defineCollection, z } from "astro:content";
import { blogSchema } from "starlight-blog/schema";

export const collections = {
  docs: defineCollection({
    schema: docsSchema({
      extend: (context) => {
        const blogSchemaResult = blogSchema(context);
        return z.object({
          ...blogSchemaResult.shape,
          subtitle: z.string().optional(),
          hideBannerImage: z.boolean().optional(),
          /**
           * Work-in-progress marker. `starlight-blog` already skips drafts in
           * production builds but never declared the field, so it could not be
           * used until now. Declaring it here also lets the sitemap and the
           * `noindex` meta tag react to it, and makes publishing a frontmatter
           * change rather than a file move.
           */
          draft: z.boolean().default(false),
          /**
           * Excludes a published page from search results while keeping it
           * reachable — e.g. a thank-you page or a campaign landing page.
           */
          noindex: z.boolean().default(false),
          /**
           * Points at the original publication when a post is syndicated from
           * (or to) another site, so link equity is not split between copies.
           */
          canonicalUrl: z.string().url().optional(),
          /**
           * Last meaningful content update. Feeds `<lastmod>` in the sitemap and
           * `dateModified` in the JSON-LD, which is what tells crawlers to
           * revisit a post they have already indexed.
           */
          updatedDate: z.coerce.date().optional(),
        });
      },
    }),
  }),
  i18n: defineCollection({ type: "data", schema: i18nSchema() }),
};
