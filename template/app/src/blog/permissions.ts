import { HttpError } from "wasp/server";
import {
  canAccessCms,
  canDeletePosts,
  canReviewPosts,
  type CmsAccessUser,
} from "./access";

export { canAccessCms, canDeletePosts, canReviewPosts } from "./access";

export function ensureCmsAccess(user: CmsAccessUser | undefined) {
  if (!user) throw new HttpError(401, "Authentication is required.");
  if (!canAccessCms(user)) {
    throw new HttpError(
      403,
      "A CMS Author, Editor, or Admin role is required.",
    );
  }
  return user;
}

export function ensureReviewAccess(user: CmsAccessUser | undefined) {
  const cmsUser = ensureCmsAccess(user);
  if (!canReviewPosts(cmsUser)) {
    throw new HttpError(403, "Only Editors and Admins can publish posts.");
  }
  return cmsUser;
}

export function ensureDeleteAccess(user: CmsAccessUser | undefined) {
  const cmsUser = ensureCmsAccess(user);
  if (!canDeletePosts(cmsUser)) {
    throw new HttpError(403, "Only Admins can delete posts.");
  }
  return cmsUser;
}
