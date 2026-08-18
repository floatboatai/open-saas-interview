import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightBlog from "starlight-blog";

import tailwind from "@astrojs/tailwind";
import { isAggregationPath, resolveSiteUrl } from "./src/seo/constants.mjs";
import { buildPostIndex } from "./src/seo/posts.mjs";

// Frontmatter is read once at config load and reused for every sitemap entry.
const postIndex = buildPostIndex();

// https://astro.build/config
export default defineConfig({
  site: resolveSiteUrl(),
  trailingSlash: "always",
  integrations: [
    // Declared explicitly so Starlight skips its own (unconfigurable) sitemap
    // integration and we can drive `lastmod` and filtering from frontmatter.
    sitemap({
      filter: (page) => {
        const { pathname } = new URL(page);
        // Aggregation pages stay crawlable but out of the sitemap: they are
        // duplicate-ish listings and would dilute the crawl budget.
        if (isAggregationPath(pathname)) return false;
        const post = postIndex.get(pathname);
        // Drafts are already absent from production builds; the check also
        // covers `astro build --mode development` and keeps the rule explicit.
        return !post || (!post.draft && !post.noindex);
      },
      serialize: (item) => {
        const { pathname } = new URL(item.url);
        const post = postIndex.get(pathname);
        if (post) {
          return {
            ...item,
            lastmod: post.lastModified.toISOString(),
            changefreq: "monthly",
            priority: 0.8,
          };
        }
        return {
          ...item,
          changefreq: pathname === "/" ? "weekly" : "monthly",
          priority: pathname === "/" ? 1.0 : 0.5,
        };
      },
    }),
    starlight({
      title: "Your SaaS",
      customCss: ["./src/styles/tailwind.css"],
      description: "Documentation for your SaaS.",
      logo: {
        src: "/src/assets/logo.webp",
        alt: "Your SaaS",
      },
      head: [
        // Add your script tags here. Below is an example for Google analytics, etc.
        {
          tag: "script",
          attrs: {
            src: "https://www.googletagmanager.com/gtag/js?id=<YOUR-GOOGLE-ANALYTICS-ID>",
          },
        },
        {
          tag: "script",
          content: `
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
        
          gtag('config', '<YOUR-GOOGLE-ANALYTICS-ID>');
          `,
        },
      ],
      editLink: {
        baseUrl: "https://github.com/<your-repo>",
      },
      components: {
        SiteTitle: "./src/components/MyHeader.astro",
        ThemeSelect: "./src/components/MyThemeSelect.astro",
        Head: "./src/components/Head.astro",
        PageTitle: "./src/components/TitleWithBannerImage.astro",
      },
      social: {
        github: "https://github.com/wasp-lang/open-saas",
        twitter: "https://twitter.com/wasplang",
        discord: "https://discord.gg/aCamt5wCpS",
      },
      sidebar: [
        {
          label: "Start Here",
          items: [
            {
              label: "Introduction",
              link: "/",
            },
          ],
        },
        {
          label: "Guides",
          items: [
            {
              label: "Example Guide",
              link: "/guides/example/",
            },
          ],
        },
      ],
      plugins: [
        starlightBlog({
          title: "Blog",
          customCss: ["./src/styles/tailwind.css"],
          authors: {
            Dev: {
              name: "Dev",
              title: "Dev @ Your SaaS",
              picture: "/CRAIG_ROCK.png", // Images in the `public` directory are supported.
              url: "https://your-site.com",
            },
          },
        }),
      ],
    }),
    tailwind({ applyBaseStyles: false }),
  ],
});
