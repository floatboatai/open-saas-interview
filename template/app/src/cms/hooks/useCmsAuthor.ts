import { getCurrentCmsAuthor, useQuery } from "wasp/client/operations";
import { type CmsAuthorProfile } from "wasp/entities";

/**
 * Thin, reused-across-pages wrapper around the getCurrentCmsAuthor query.
 * CmsLayout (src/cms/components/layout/CmsLayout.tsx) already guarantees a
 * page only renders once this resolves to a non-disabled profile, so pages
 * can safely read `.role` off the result without re-checking loading state.
 */
export function useCmsAuthor(): CmsAuthorProfile | undefined {
  const { data } = useQuery(getCurrentCmsAuthor);
  return data ?? undefined;
}
