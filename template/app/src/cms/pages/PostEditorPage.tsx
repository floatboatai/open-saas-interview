import { useCallback, useEffect, useState } from "react";
import { type AuthUser } from "wasp/auth";
import { Link, routes, useParams } from "wasp/client/router";
import {
  createPost,
  updatePost,
  submitPost,
  approvePost,
  rejectPost,
  getAllAuthors,
  getAllTags,
  createTag,
  getPostById,
  getPostBySlug,
  useQuery,
} from "wasp/client/operations";
import { Button } from "../../client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../client/components/ui/card";
import { Checkbox } from "../../client/components/ui/checkbox";
import { Input } from "../../client/components/ui/input";
import { Label } from "../../client/components/ui/label";
import { Textarea } from "../../client/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../client/components/ui/select";
import { Breadcrumb } from "../../admin/layout/Breadcrumb";
import { LoadingSpinner } from "../../admin/layout/LoadingSpinner";
import { CmsLayout } from "./CmsLayout";
import { toast } from "../../client/hooks/use-toast";

function generateSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9一-鿿]+/g, "-")
      .replace(/^-+|-+$/g, "")
      || "untitled"
  );
}

export function PostEditorPage({ user }: { user: AuthUser }) {
  const params = useParams<{ id?: string }>();
  const postId = params.id; // undefined for new, string for edit
  const isEditing = !!postId;

  // ── State ──────────────────────────────────────────────────
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [content, setContent] = useState("");
  const [hideBannerImage, setHideBannerImage] = useState(false);
  const [authorIds, setAuthorIds] = useState<string[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [status, setStatus] = useState<string>("draft");
  const [saving, setSaving] = useState(false);
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [slugCheckResult, setSlugCheckResult] = useState<{ exists: boolean; title: string } | null>(null);

  // ── Data ───────────────────────────────────────────────────
  const { data: postData, isLoading: postLoading } = useQuery(
    getPostById,
    { id: postId! },
    { enabled: isEditing },
  );

  const { data: authors } = useQuery(getAllAuthors);
  const { data: tags } = useQuery(getAllTags);

  // ── Load existing post ─────────────────────────────────────
  useEffect(() => {
    if (postData) {
      setTitle(postData.title);
      setSlug(postData.slug);
      setSubtitle(postData.subtitle || "");
      setContent(postData.content || "");
      setHideBannerImage(postData.hideBannerImage);
      setAuthorIds(postData.authors?.map((pa: any) => pa.author.id) || []);
      setTagIds(postData.tags?.map((pt: any) => pt.tag.id) || []);
      setStatus(postData.status);
      setSlugManuallyEdited(true);
    }
  }, [postData]);

  // ── Slug auto-generate ─────────────────────────────────────
  useEffect(() => {
    if (!slugManuallyEdited && !isEditing) {
      setSlug(generateSlug(title));
    }
  }, [title, slugManuallyEdited, isEditing]);

  // ── Slug uniqueness check ──────────────────────────────────
  const { data: slugCheck } = useQuery(
    getPostBySlug,
    { slug },
    { enabled: slug.length > 0 },
  );

  useEffect(() => {
    if (slugCheck && slugCheck.id !== postId) {
      setSlugCheckResult({ exists: true, title: slugCheck.title });
    } else {
      setSlugCheckResult(null);
    }
  }, [slugCheck, postId]);

  // ── Handlers ───────────────────────────────────────────────
  const canEdit = useCallback((): boolean => {
    if (!isEditing) return true;
    if (user.isAdmin) return true;
    return status === "draft" || status === "rejected";
  }, [isEditing, user.isAdmin, status]);

  const canSubmit = useCallback((): boolean => {
    if (!isEditing) return false;
    if (user.isAdmin) return true;
    return (
      postData?.userId === user.id &&
      (status === "draft" || status === "rejected")
    );
  }, [isEditing, user.isAdmin, postData, user.id, status]);

  const canReview = useCallback((): boolean => {
    return isEditing && user.isAdmin && status === "submitted";
  }, [isEditing, user.isAdmin, status]);

  const handleSave = async () => {
    if (!title.trim()) {
      toast({ title: "请输入文章标题" });
      return;
    }
    if (!slug.trim()) {
      toast({ title: "请输入文章别名" });
      return;
    }
    if (authorIds.length === 0) {
      toast({ title: "请至少选择一位作者" });
      return;
    }

    setSaving(true);
    try {
      if (isEditing) {
        await updatePost({
          id: postId!,
          title,
          slug,
          subtitle: subtitle || undefined,
          content,
          hideBannerImage,
          authorIds,
          tagIds,
        });
        toast({ title: "文章已保存" });
      } else {
        await createPost({
          title,
          slug,
          subtitle: subtitle || undefined,
          content,
          hideBannerImage,
          authorIds,
          tagIds,
        });
        toast({ title: "文章已创建" });
        // Navigate to posts list
        window.location.href = routes.AdminPostsRoute.to;
      }
    } catch (err: any) {
      toast({ title: "保存失败", description: err?.message || "未知错误" });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async () => {
    if (!isEditing) return;
    try {
      await submitPost({ id: postId! });
      setStatus("submitted");
      toast({ title: "文章已提交审核" });
    } catch (err: any) {
      toast({ title: "提交失败", description: err?.message || "未知错误" });
    }
  };

  const handleApprove = async () => {
    if (!isEditing) return;
    try {
      await approvePost({ id: postId! });
      setStatus("published");
      toast({ title: "文章已审核通过并发布" });
    } catch (err: any) {
      toast({ title: "审核失败", description: err?.message || "未知错误" });
    }
  };

  const handleReject = async () => {
    if (!isEditing) return;
    const reason = prompt("请输入驳回原因（可选）：");
    try {
      await rejectPost({ id: postId!, reason: reason || undefined });
      setStatus("rejected");
      toast({ title: "文章已驳回" });
    } catch (err: any) {
      toast({ title: "驳回失败", description: err?.message || "未知错误" });
    }
  };

  const handleCreateTag = async () => {
    const name = prompt("请输入新标签名称：");
    if (!name) return;
    const tagSlug = prompt("请输入标签别名（小写字母、数字和连字符）：", generateSlug(name));
    if (!tagSlug) return;
    try {
      await createTag({ name, slug: tagSlug });
      toast({ title: "标签已创建" });
    } catch (err: any) {
      toast({ title: "创建标签失败", description: err?.message || "未知错误" });
    }
  };

  // ── Loading state ──────────────────────────────────────────
  if (isEditing && postLoading) {
    return (
      <CmsLayout user={user}>
        <Breadcrumb pageName="编辑文章" />
        <LoadingSpinner />
      </CmsLayout>
    );
  }

  return (
    <CmsLayout user={user}>
      <Breadcrumb pageName={isEditing ? "编辑文章" : "新建文章"} />

      <div className="flex flex-col gap-6">
        {/* ── Basic Info Card ────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle>基本信息</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {/* Title */}
            <div className="flex flex-col gap-2">
              <Label htmlFor="title">标题 *</Label>
              <Input
                id="title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="输入文章标题"
                disabled={!canEdit()}
              />
            </div>

            {/* Slug */}
            <div className="flex flex-col gap-2">
              <Label htmlFor="slug">
                别名 *
                {slugCheckResult && (
                  <span className="ml-2 text-xs text-red-500">
                    已存在: "{slugCheckResult.title}"，保存时将自动追加数字后缀
                  </span>
                )}
              </Label>
              <Input
                id="slug"
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value);
                  setSlugManuallyEdited(true);
                }}
                placeholder="article-slug"
                disabled={!canEdit()}
              />
            </div>

            {/* Subtitle */}
            <div className="flex flex-col gap-2">
              <Label htmlFor="subtitle">副标题</Label>
              <Input
                id="subtitle"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="可选副标题"
                disabled={!canEdit()}
              />
            </div>

            {/* Hide Banner Image */}
            <div className="flex items-center gap-2">
              <Checkbox
                id="hideBannerImage"
                checked={hideBannerImage}
                onCheckedChange={(checked) => setHideBannerImage(!!checked)}
                disabled={!canEdit()}
              />
              <Label htmlFor="hideBannerImage">隐藏横幅图片</Label>
            </div>
          </CardContent>
        </Card>

        {/* ── Content Card ───────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle>正文 (Markdown)</CardTitle>
          </CardHeader>
          <CardContent>
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="使用 Markdown 格式编写文章正文..."
              className="min-h-[400px] font-mono"
              disabled={!canEdit()}
            />
          </CardContent>
        </Card>

        {/* ── Authors & Tags Card ─────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle>作者与标签</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {/* Authors */}
            <div className="flex flex-col gap-2">
              <Label>作者 *</Label>
              <div className="flex flex-wrap gap-3">
                {authors?.map((author: any) => (
                  <label
                    key={author.id}
                    className="flex items-center gap-1.5 text-sm"
                  >
                    <Checkbox
                      checked={authorIds.includes(author.id)}
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setAuthorIds([...authorIds, author.id]);
                        } else {
                          setAuthorIds(authorIds.filter((id) => id !== author.id));
                        }
                      }}
                      disabled={!canEdit()}
                    />
                    {author.name}
                    {author.title && (
                      <span className="text-muted-foreground text-xs">
                        ({author.title})
                      </span>
                    )}
                  </label>
                ))}
                {(!authors || authors.length === 0) && (
                  <p className="text-muted-foreground text-sm">
                    暂无作者，请先由管理员创建作者。
                  </p>
                )}
              </div>
            </div>

            {/* Tags */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Label>标签</Label>
                {user.isAdmin && (
                  <Button variant="outline" size="sm" onClick={handleCreateTag}>
                    + 新建标签
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-3">
                {tags?.map((tag: any) => (
                  <label
                    key={tag.id}
                    className="flex items-center gap-1.5 text-sm"
                  >
                    <Checkbox
                      checked={tagIds.includes(tag.id)}
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setTagIds([...tagIds, tag.id]);
                        } else {
                          setTagIds(tagIds.filter((id) => id !== tag.id));
                        }
                      }}
                      disabled={!canEdit()}
                    />
                    {tag.name}
                    <span className="text-muted-foreground text-xs">
                      ({tag.slug})
                    </span>
                  </label>
                ))}
                {(!tags || tags.length === 0) && (
                  <p className="text-muted-foreground text-sm">
                    暂无标签，请先由管理员创建标签。
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── Status Info (edit mode only) ────────────────── */}
        {isEditing && (
          <Card>
            <CardHeader>
              <CardTitle>
                状态：
                <span className="ml-2 text-base">
                  {status === "draft" && "草稿"}
                  {status === "submitted" && "已提交审核"}
                  {status === "rejected" && "已驳回"}
                  {status === "published" && "已发布"}
                </span>
              </CardTitle>
            </CardHeader>
          </Card>
        )}

        {/* ── Action Buttons ─────────────────────────────── */}
        <div className="flex items-center gap-3">
          {canEdit() && (
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "保存中..." : isEditing ? "保存修改" : "创建文章（草稿）"}
            </Button>
          )}
          {canSubmit() && (
            <Button onClick={handleSubmit} variant="outline">
              提交审核
            </Button>
          )}
          {canReview() && (
            <>
              <Button onClick={handleApprove} className="bg-green-600 hover:bg-green-700">
                审核通过
              </Button>
              <Button onClick={handleReject} variant="destructive">
                驳回
              </Button>
            </>
          )}
          <Link to={routes.AdminPostsRoute.to}>
            <Button variant="outline">返回列表</Button>
          </Link>
        </div>
      </div>
    </CmsLayout>
  );
}
