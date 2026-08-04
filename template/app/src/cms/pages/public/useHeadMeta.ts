import { useEffect } from "react";

interface HeadMetaOptions {
  title: string;
  description: string;
  image?: string | null;
  url: string;
}

function upsertMetaTag(attr: "name" | "property", key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

/**
 * Per-post OG/Twitter meta for the public blog detail page. This app is a
 * client-rendered SPA (no SSR/prerendering for dynamic routes — see the
 * plan's Context section), so these tags update correctly for browsers and
 * most link-unfurling services that execute JS, but are NOT guaranteed
 * visible to crawlers that only read the initial HTML. That's a documented,
 * accepted limitation, not an oversight — the global static tags from
 * src/client/head.wasp.ts remain as the crawler-visible fallback.
 */
export function useHeadMeta({ title, description, image, url }: HeadMetaOptions) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = title;

    upsertMetaTag("property", "og:title", title);
    upsertMetaTag("property", "og:description", description);
    upsertMetaTag("property", "og:url", url);
    upsertMetaTag("name", "twitter:title", title);
    upsertMetaTag("name", "twitter:description", description);
    if (image) {
      upsertMetaTag("property", "og:image", image);
      upsertMetaTag("name", "twitter:image", image);
    }

    return () => {
      document.title = previousTitle;
    };
  }, [title, description, image, url]);
}
