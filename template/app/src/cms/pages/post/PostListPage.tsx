import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import {
  archiveCmsPost,
  batchCmsPostOperation,
  getAllCmsTags,
  getCmsPostList,
  moveCmsPostToRecycle,
  submitCmsPostForReview,
  useQuery,
} from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Button } from "../../../client/components/ui/button";
import { Checkbox } from "../../../client/components/ui/checkbox";
import { Input } from "../../../client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../client/components/ui/select";
import { useDebounce } from "../../../client/hooks/useDebounce";
import { toast } from "../../../client/hooks/use-toast";
import { BatchImportDialog } from "../../components/BatchImportDialog";
import { CmsLayout } from "../../components/layout/CmsLayout";
import { Pagination } from "../../components/Pagination";
import { ReviewDialog } from "../../components/ReviewDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { useCmsAuthor } from "../../hooks/useCmsAuthor";
import { type CmsPostWithRelations } from "../../post/operations";

const STATUS_OPTIONS = [
  { value: "all", label: "全部状态" },
  { value: "draft", label: "草稿" },
  { value: "pending_review", label: "待审核" },
  { value: "published", label: "已发布" },
  { value: "archived", label: "归档" },
];

export function PostListPage() {
  const author = useCmsAuthor();
  const isAdmin = author?.role === "admin";

  const [searchParams] = useSearchParams();

  const [pageNum, setPageNum] = useState(1);
  const [titleKeyword, setTitleKeyword] = useState("");
  const [status, setStatus] = useState<string>(() => searchParams.get("status") ?? "all");
  const [tagId, setTagId] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [reviewingPost, setReviewingPost] = useState<CmsPostWithRelations | null>(null);
  const [isBatchImportOpen, setIsBatchImportOpen] = useState(false);

  const debouncedTitle = useDebounce(titleKeyword, 300);

  useEffect(() => {
    setPageNum(1);
  }, [debouncedTitle, status, tagId]);

  const { data, isLoading, refetch } = useQuery(getCmsPostList, {
    pageNum,
    pageSize: 20,
    titleKeyword: debouncedTitle || undefined,
    status: status === "all" ? undefined : (status as "draft" | "pending_review" | "published" | "archived"),
    tagId: tagId === "all" ? undefined : tagId,
  });
  const { data: tags } = useQuery(getAllCmsTags);

  const posts: CmsPostWithRelations[] = data?.list ?? [];

  function toggleSelected(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmitReview(id: string) {
    try {
      await submitCmsPostForReview({ id });
      toast({ title: "已提交审核" });
      void refetch();
    } catch (err) {
      toast({
        title: "操作失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  async function handleArchive(id: string) {
    try {
      await archiveCmsPost({ id });
      toast({ title: "已归档" });
      void refetch();
    } catch (err) {
      toast({
        title: "操作失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  async function handleMoveToRecycle(id: string) {
    try {
      await moveCmsPostToRecycle({ id });
      toast({ title: "已移入回收站" });
      void refetch();
    } catch (err) {
      toast({
        title: "操作失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  async function handleBatch(action: "archive" | "submit_review" | "move_recycle") {
    if (selectedIds.length === 0) return;
    try {
      const result = await batchCmsPostOperation({ ids: selectedIds, action });
      toast({
        title: `批量操作完成：成功 ${result.succeeded.length} 条，失败 ${result.failed.length} 条`,
      });
      setSelectedIds([]);
      void refetch();
    } catch (err) {
      toast({
        title: "批量操作失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  return (
    <CmsLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">文章管理</h1>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setIsBatchImportOpen(true)}>
              批量导入 Markdown
            </Button>
            <Button asChild>
              <Link to={routes.CmsPostEditRoute.build({ params: { postId: "new" } })}>
                新建文章
              </Link>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Input
            placeholder="搜索标题"
            value={titleKeyword}
            onChange={(e) => setTitleKeyword(e.currentTarget.value)}
            className="w-56"
          />
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={tagId} onValueChange={setTagId}>
            <SelectTrigger className="w-40">
              <SelectValue placeholder="全部标签" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部标签</SelectItem>
              {tags?.map((tag) => (
                <SelectItem key={tag.id} value={tag.id}>
                  {tag.tagName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {isAdmin && selectedIds.length > 0 && (
            <div className="ml-auto flex items-center gap-2">
              <span className="text-muted-foreground text-sm">已选 {selectedIds.length} 项</span>
              <Button size="sm" variant="outline" onClick={() => handleBatch("submit_review")}>
                批量提交审核
              </Button>
              <Button size="sm" variant="outline" onClick={() => handleBatch("archive")}>
                批量归档
              </Button>
              <Button size="sm" variant="outline" onClick={() => handleBatch("move_recycle")}>
                批量移入回收站
              </Button>
            </div>
          )}
        </div>

        <div className="rounded-md border">
          <div className="bg-muted/40 grid grid-cols-12 gap-2 border-b px-4 py-3 text-sm font-medium">
            {isAdmin && <div className="col-span-1" />}
            <div className={isAdmin ? "col-span-3" : "col-span-4"}>标题 / Slug</div>
            <div className="col-span-2">作者</div>
            <div className="col-span-2">标签</div>
            <div className="col-span-1">状态</div>
            <div className="col-span-1">发布时间</div>
            <div className="col-span-2 text-right">操作</div>
          </div>

          {isLoading && <div className="text-muted-foreground p-4 text-sm">加载中...</div>}
          {!isLoading && posts.length === 0 && (
            <div className="text-muted-foreground p-4 text-sm">暂无数据</div>
          )}

          {posts.map((post) => {
            const canEdit =
              isAdmin || (post.authorId === author?.id && (post.status === "draft" || post.status === "published"));
            const canSubmitReview = post.status === "draft" && (isAdmin || post.authorId === author?.id);

            return (
              <div key={post.id} className="grid grid-cols-12 items-center gap-2 border-b px-4 py-3 text-sm">
                {isAdmin && (
                  <div className="col-span-1">
                    <Checkbox
                      checked={selectedIds.includes(post.id)}
                      onCheckedChange={() => toggleSelected(post.id)}
                    />
                  </div>
                )}
                <div className={isAdmin ? "col-span-3" : "col-span-4"}>
                  <div className="font-medium">{post.title}</div>
                  <div className="text-muted-foreground text-xs">/{post.slug}</div>
                  {post.rejectMsg && (
                    <div className="mt-1 text-xs text-red-600">驳回意见：{post.rejectMsg}</div>
                  )}
                </div>
                <div className="col-span-2">{post.author.nickName}</div>
                <div className="col-span-2 flex flex-wrap gap-1">
                  {post.tags.map((tag) => (
                    <span
                      key={tag.id}
                      className="rounded-full px-2 py-0.5 text-xs text-white"
                      style={{ backgroundColor: tag.color }}
                    >
                      {tag.tagName}
                    </span>
                  ))}
                </div>
                <div className="col-span-1">
                  <StatusBadge status={post.status} />
                </div>
                <div className="text-muted-foreground col-span-1 text-xs">
                  {post.publishTime ? new Date(post.publishTime).toLocaleDateString() : "—"}
                </div>
                <div className="col-span-2 flex flex-wrap justify-end gap-1">
                  {canEdit && (
                    <Button size="sm" variant="ghost" asChild>
                      <Link to={routes.CmsPostEditRoute.build({ params: { postId: post.id } })}>
                        编辑
                      </Link>
                    </Button>
                  )}
                  {canSubmitReview && (
                    <Button size="sm" variant="ghost" onClick={() => handleSubmitReview(post.id)}>
                      提交审核
                    </Button>
                  )}
                  {isAdmin && post.status === "pending_review" && (
                    <Button size="sm" variant="ghost" onClick={() => setReviewingPost(post)}>
                      审核
                    </Button>
                  )}
                  {isAdmin && (post.status === "published" || post.status === "pending_review") && (
                    <Button size="sm" variant="ghost" onClick={() => handleArchive(post.id)}>
                      归档
                    </Button>
                  )}
                  {isAdmin && post.status === "archived" && (
                    <Button size="sm" variant="ghost" onClick={() => handleMoveToRecycle(post.id)}>
                      移入回收站
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {data && (
          <Pagination
            pageNum={data.pageNum}
            pageSize={data.pageSize}
            total={data.total}
            onPageChange={setPageNum}
          />
        )}
      </div>

      <ReviewDialog
        open={!!reviewingPost}
        onOpenChange={(open) => !open && setReviewingPost(null)}
        postId={reviewingPost?.id ?? null}
        postTitle={reviewingPost?.title}
        onReviewed={() => void refetch()}
      />
      <BatchImportDialog
        open={isBatchImportOpen}
        onOpenChange={setIsBatchImportOpen}
        onImported={() => void refetch()}
      />
    </CmsLayout>
  );
}
