import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate, useParams } from "react-router";
import {
  checkCmsPostSeo,
  createCmsPost,
  getAllCmsTags,
  getCmsPostDetail,
  submitCmsPostForReview,
  updateCmsPost,
  useQuery,
} from "wasp/client/operations";
import { routes } from "wasp/client/router";
import * as z from "zod";
import { Button } from "../../../client/components/ui/button";
import { Input } from "../../../client/components/ui/input";
import { Label } from "../../../client/components/ui/label";
import { toast } from "../../../client/hooks/use-toast";
import { CmsLayout } from "../../components/layout/CmsLayout";
import {
  clearDraftSnapshot,
  readDraftSnapshot,
  useDraftAutosave,
} from "../../components/DraftAutosave";
import { uploadCmsImage } from "../../components/imageUpload";
import { MarkdownEditor } from "../../components/MarkdownEditor";
import { slugify } from "../../service/slug";

const postFormSchema = z.object({
  title: z.string().nonempty("请输入标题"),
  slug: z.string().optional(),
  summary: z.string().optional(),
  coverImg: z.string().nullable().optional(),
  content: z.string().default(""),
  tagIds: z.array(z.string()).default([]),
});

type PostFormValues = z.infer<typeof postFormSchema>;

export function PostEditPage() {
  const { postId } = useParams<{ postId: string }>();
  const isNew = !postId || postId === "new";
  const navigate = useNavigate();

  const { data: tags } = useQuery(getAllCmsTags);
  const { data: existingPost, isLoading: isPostLoading } = useQuery(
    getCmsPostDetail,
    { id: postId ?? "" },
    { enabled: !isNew },
  );

  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState<string | undefined>(undefined);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [seoIssues, setSeoIssues] = useState<string[] | null>(null);

  const form = useForm<PostFormValues>({
    resolver: zodResolver(postFormSchema),
    defaultValues: { title: "", slug: "", summary: "", coverImg: null, content: "", tagIds: [] },
  });

  useEffect(() => {
    if (!existingPost) return;
    form.reset({
      title: existingPost.title,
      slug: existingPost.slug,
      summary: existingPost.summary,
      coverImg: existingPost.coverImg,
      content: existingPost.content,
      tagIds: existingPost.tags.map((tag) => tag.id),
    });
    setExpectedUpdatedAt(new Date(existingPost.updatedAt).toISOString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existingPost?.id, existingPost?.updatedAt]);

  // Bonus (doc 5.2): restore an unsaved local draft if it's newer than what
  // the server has, e.g. after a crash or accidental tab close.
  useEffect(() => {
    const key = postId ?? "new";
    const snapshot = readDraftSnapshot<PostFormValues>(key);
    if (!snapshot) return;
    const serverTime = existingPost ? new Date(existingPost.updatedAt).getTime() : 0;
    if (snapshot.savedAt <= serverTime) return;

    const shouldRestore = window.confirm(
      "检测到本地保存的未提交草稿缓存，是否恢复？（取消将丢弃该缓存）",
    );
    if (shouldRestore) {
      form.reset(snapshot.data);
    } else {
      clearDraftSnapshot(key);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existingPost?.id]);

  useDraftAutosave(postId ?? "new", () => form.getValues());

  const seoCheckArgs = {
    title: form.watch("title"),
    summary: form.watch("summary") ?? "",
    content: form.watch("content"),
    slug: form.watch("slug") || slugify(form.watch("title") ?? ""),
  };
  const { refetch: refetchSeoCheck } = useQuery(checkCmsPostSeo, seoCheckArgs, {
    enabled: false,
  });

  async function handleSeoCheck() {
    const result = await refetchSeoCheck();
    setSeoIssues(result.data?.issues ?? []);
  }

  async function handleCoverUpload(file: File) {
    setIsUploadingCover(true);
    try {
      const url = await uploadCmsImage(file);
      form.setValue("coverImg", url, { shouldDirty: true });
    } catch (err) {
      toast({
        title: "封面上传失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    } finally {
      setIsUploadingCover(false);
    }
  }

  async function onSaveDraft(values: PostFormValues) {
    try {
      if (isNew) {
        const created = await createCmsPost(values);
        clearDraftSnapshot("new");
        toast({ title: "草稿已创建" });
        navigate(routes.CmsPostEditRoute.build({ params: { postId: created.id } }), {
          replace: true,
        });
      } else {
        const updated = await updateCmsPost({
          id: postId!,
          ...values,
          expectedUpdatedAt,
        });
        clearDraftSnapshot(postId!);
        setExpectedUpdatedAt(new Date(updated.updatedAt).toISOString());
        toast({ title: "已保存" });
      }
    } catch (err) {
      toast({
        title: "保存失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  async function handleSubmitReview() {
    if (isNew || !postId) return;
    try {
      await submitCmsPostForReview({ id: postId });
      toast({ title: "已提交审核" });
      navigate(routes.CmsPostListRoute.to);
    } catch (err) {
      toast({
        title: "提交失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  function toggleTag(tagId: string) {
    const current = form.getValues("tagIds");
    form.setValue(
      "tagIds",
      current.includes(tagId) ? current.filter((id) => id !== tagId) : [...current, tagId],
      { shouldDirty: true },
    );
  }

  if (!isNew && isPostLoading) {
    return (
      <CmsLayout>
        <div className="text-muted-foreground">加载中...</div>
      </CmsLayout>
    );
  }

  const canSubmitReview = !isNew && existingPost?.status === "draft";
  const selectedTagIds = form.watch("tagIds");
  const coverImg = form.watch("coverImg");

  return (
    <CmsLayout>
      <form onSubmit={form.handleSubmit(onSaveDraft)} className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-2xl font-bold">{isNew ? "新建文章" : "编辑文章"}</h1>

        {existingPost?.rejectMsg && (
          <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30">
            驳回意见：{existingPost.rejectMsg}
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="title">标题</Label>
          <Input id="title" {...form.register("title")} />
          {form.formState.errors.title && (
            <p className="text-destructive text-sm">{form.formState.errors.title.message}</p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="slug">Slug</Label>
          <div className="flex gap-2">
            <Input id="slug" {...form.register("slug")} placeholder="留空则自动根据标题生成" />
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                form.setValue("slug", slugify(form.getValues("title") || ""), {
                  shouldDirty: true,
                })
              }
            >
              自动生成
            </Button>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="summary">摘要</Label>
          <Input id="summary" {...form.register("summary")} placeholder="留空则自动截取正文前 120 字" />
        </div>

        <div className="space-y-2">
          <Label>封面图</Label>
          <div className="flex items-center gap-3">
            {coverImg && (
              <img src={coverImg} alt="封面预览" className="h-16 w-24 rounded object-cover" />
            )}
            <input
              type="file"
              accept="image/jpeg,image/png"
              disabled={isUploadingCover}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void handleCoverUpload(file);
              }}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label>标签</Label>
          <div className="flex flex-wrap gap-2">
            {tags?.map((tag) => {
              const selected = selectedTagIds.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => toggleTag(tag.id)}
                  className="text-muted-foreground rounded-full border px-3 py-1 text-xs"
                  style={
                    selected
                      ? { backgroundColor: tag.color, borderColor: tag.color, color: "white" }
                      : undefined
                  }
                >
                  {tag.tagName}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label>正文（Markdown）</Label>
            <Button type="button" variant="outline" size="sm" onClick={() => void handleSeoCheck()}>
              SEO 检测
            </Button>
          </div>
          <MarkdownEditor
            value={form.watch("content")}
            onChange={(value) => form.setValue("content", value, { shouldDirty: true })}
          />
          {seoIssues && (
            <div className="rounded-md border p-3 text-sm">
              {seoIssues.length === 0 ? (
                <p className="text-green-600">SEO 检测通过 ✓</p>
              ) : (
                <ul className="list-inside list-disc text-yellow-700 dark:text-yellow-400">
                  {seoIssues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="flex gap-3">
          <Button type="submit" disabled={form.formState.isSubmitting}>
            保存草稿
          </Button>
          {canSubmitReview && (
            <Button type="button" variant="outline" onClick={() => void handleSubmitReview()}>
              提交审核
            </Button>
          )}
        </div>
      </form>
    </CmsLayout>
  );
}
