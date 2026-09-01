export type CmsRole = "VIEWER" | "AUTHOR" | "EDITOR";

export type CmsAccessUser = {
  id: string;
  isAdmin: boolean;
  blogRole: CmsRole;
};

export function canAccessCms(user: CmsAccessUser) {
  return user.isAdmin || user.blogRole !== "VIEWER";
}

export function canReviewPosts(user: CmsAccessUser) {
  return user.isAdmin || user.blogRole === "EDITOR";
}

export function canDeletePosts(user: CmsAccessUser) {
  return user.isAdmin;
}
