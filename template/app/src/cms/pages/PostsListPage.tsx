import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import { Link, routes } from "wasp/client/router";
import {
  getAllPosts,
  deletePost,
  submitPost,
  approvePost,
  rejectPost,
  useQuery,
} from "wasp/client/operations";
import { Button } from "../../client/components/ui/button";
import { Input } from "../../client/components/ui/input";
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

const STATUS_LABELS: Record<string, string> = {
  draft: "草稿",
  submitted: "已提交",
  rejected: "已驳回",
  published: "已发布",
};

const STATUS_COLORS: Record<string, string> = {
  draft: "bg-gray-200 text-gray-700",
  submitted: "bg-blue-200 text-blue-700",
  rejected: "bg-red-200 text-red-700",
  published: "bg-green-200 text-green-700",
};

export function PostsListPage({ user }: { user: AuthUser }) {
  const [currentPage, setCurrentPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string | undefined>(undefined);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const { data, isLoading } = useQuery(getAllPosts, {
    status: statusFilter as "draft" | "submitted" | "rejected" | "published" | undefined,
    skipPages: currentPage - 1,
  });

  const handleDelete = async (id: string) => {
    try {
      await deletePost({ id });
      toast({ title: "文章已删除" });
      setDeletingId(null);
    } catch (err: any) {
      toast({ title: "删除失败", description: err?.message || "未知错误" });
    }
  };

  const handleSubmit = async (id: string) => {
    try {
      await submitPost({ id });
      toast({ title: "文章已提交审核" });
    } catch (err: any) {
      toast({ title: "提交失败", description: err?.message || "未知错误" });
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await approvePost({ id });
      toast({ title: "文章已审核通过并发布" });
    } catch (err: any) {
      toast({ title: "审核失败", description: err?.message || "未知错误" });
    }
  };

  const handleReject = async (id: string) => {
    const reason = prompt("请输入驳回原因（可选）：");
    try {
      await rejectPost({ id, reason: reason || undefined });
      toast({ title: "文章已驳回" });
    } catch (err: any) {
      toast({ title: "驳回失败", description: err?.message || "未知错误" });
    }
  };

  const canEdit = (post: any) => {
    if (user.isAdmin) return true;
    return (
      post.userId === user.id &&
      (post.status === "draft" || post.status === "rejected")
    );
  };

  const canDelete = (post: any) => {
    if (user.isAdmin) return true;
    return post.userId === user.id;
  };

  const canSubmit = (post: any) => {
    return (
      (post.userId === user.id || user.isAdmin) &&
      (post.status === "draft" || post.status === "rejected")
    );
  };

  const canReview = (post: any) => {
    return user.isAdmin && post.status === "submitted";
  };

  return (
    <CmsLayout user={user}>
      <Breadcrumb pageName="文章管理" />

      <div className="flex flex-col gap-4">
        {/* ─── Toolbar ─────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Select
              onValueChange={(value) => {
                setStatusFilter(value === "all" ? undefined : value);
                setCurrentPage(1);
              }}
            >
              <SelectTrigger className="w-[160px]">
                <SelectValue placeholder="全部状态" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部状态</SelectItem>
                <SelectItem value="draft">草稿</SelectItem>
                <SelectItem value="submitted">已提交</SelectItem>
                <SelectItem value="rejected">已驳回</SelectItem>
                <SelectItem value="published">已发布</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-4">
            {data?.totalPages && (
              <div className="flex items-center gap-2 text-sm">
                <span>第</span>
                <Input
                  type="number"
                  min={1}
                  max={data.totalPages}
                  value={currentPage}
                  onChange={(e) => {
                    const v = parseInt(e.currentTarget.value);
                    if (data.totalPages && v > 0 && v <= data.totalPages) {
                      setCurrentPage(v);
                    }
                  }}
                  className="w-16"
                />
                <span>/{data.totalPages} 页</span>
              </div>
            )}
            <Link to={routes.AdminNewPostRoute.to}>
              <Button>新建文章</Button>
            </Link>
          </div>
        </div>

        {/* ─── Table ───────────────────────────────────────── */}
        <div className="border-border bg-card rounded-sm border shadow-sm">
          {/* Header */}
          <div className="border-border py-4.5 grid grid-cols-12 border-b px-4 md:px-6">
            <div className="col-span-3 flex items-center">
              <p className="text-sm font-medium">标题 / 别名</p>
            </div>
            <div className="col-span-2 flex items-center">
              <p className="text-sm font-medium">状态</p>
            </div>
            <div className="col-span-2 flex items-center">
              <p className="text-sm font-medium">作者</p>
            </div>
            <div className="col-span-2 flex items-center">
              <p className="text-sm font-medium">创建人</p>
            </div>
            <div className="col-span-1 flex items-center">
              <p className="text-sm font-medium">日期</p>
            </div>
            <div className="col-span-2 flex items-center">
              <p className="text-sm font-medium">操作</p>
            </div>
          </div>

          {isLoading && <LoadingSpinner />}

          {data?.posts?.length === 0 && !isLoading && (
            <div className="py-8 text-center text-muted-foreground">
              暂无文章
            </div>
          )}

          {data?.posts?.map((post: any) => (
            <div
              key={post.id}
              className="py-4.5 grid grid-cols-12 items-center gap-2 border-b px-4 md:px-6 last:border-b-0"
            >
              <div className="col-span-3 flex flex-col gap-0.5">
                <p className="text-sm font-medium truncate">{post.title}</p>
                <p className="text-muted-foreground text-xs">/{post.slug}</p>
              </div>
              <div className="col-span-2">
                <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_COLORS[post.status] || ""}`}>
                  {STATUS_LABELS[post.status] || post.status}
                </span>
              </div>
              <div className="col-span-2">
                <p className="text-sm truncate">
                  {post.authors?.map((pa: any) => pa.author.name).join(", ") || "—"}
                </p>
              </div>
              <div className="col-span-2">
                <p className="text-muted-foreground text-sm">
                  {post.user?.username || post.user?.email || "—"}
                </p>
              </div>
              <div className="col-span-1">
                <p className="text-muted-foreground text-xs">
                  {post.publishedAt
                    ? new Date(post.publishedAt).toLocaleDateString("zh-CN")
                    : post.createdAt
                      ? new Date(post.createdAt).toLocaleDateString("zh-CN")
                      : "—"}
                </p>
              </div>
              <div className="col-span-2 flex items-center gap-1 flex-wrap">
                {canEdit(post) && (
                  <Link to={routes.AdminPostEditorRoute.to.replace(":id", post.id)}>
                    <Button variant="outline" size="sm">
                      编辑
                    </Button>
                  </Link>
                )}
                {canSubmit(post) && (
                  <Button variant="outline" size="sm" onClick={() => handleSubmit(post.id)}>
                    提交
                  </Button>
                )}
                {canReview(post) && (
                  <>
                    <Button variant="outline" size="sm" className="text-green-600" onClick={() => handleApprove(post.id)}>
                      通过
                    </Button>
                    <Button variant="outline" size="sm" className="text-red-600" onClick={() => handleReject(post.id)}>
                      驳回
                    </Button>
                  </>
                )}
                {canDelete(post) && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-destructive"
                    onClick={() => setDeletingId(deletingId === post.id ? null : post.id)}
                  >
                    删除
                  </Button>
                )}
                {deletingId === post.id && (
                  <div className="absolute right-0 top-full z-10 mt-1 flex gap-1 rounded border bg-white p-2 shadow-lg">
                    <Button variant="destructive" size="sm" onClick={() => handleDelete(post.id)}>
                      确认
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setDeletingId(null)}>
                      取消
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </CmsLayout>
  );
}
