import { useEffect, useState } from "react";
import {
  getCmsRecycleList,
  permanentDeleteCmsPost,
  revertCmsPostFromRecycle,
  useQuery,
} from "wasp/client/operations";
import { Button } from "../../../client/components/ui/button";
import { Checkbox } from "../../../client/components/ui/checkbox";
import { Input } from "../../../client/components/ui/input";
import { toast } from "../../../client/hooks/use-toast";
import { useDebounce } from "../../../client/hooks/useDebounce";
import { CmsLayout } from "../../components/layout/CmsLayout";
import { Pagination } from "../../components/Pagination";
import { type CmsPostWithRelations } from "../../post/operations";

export function RecyclePage() {
  const [pageNum, setPageNum] = useState(1);
  const [titleKeyword, setTitleKeyword] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const debouncedTitle = useDebounce(titleKeyword, 300);

  useEffect(() => {
    setPageNum(1);
  }, [debouncedTitle]);

  const { data, isLoading, refetch } = useQuery(getCmsRecycleList, {
    pageNum,
    pageSize: 20,
    titleKeyword: debouncedTitle || undefined,
  });

  const posts: CmsPostWithRelations[] = data?.list ?? [];

  function toggleSelected(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleRevert(id: string, targetStatus: "draft" | "archived") {
    try {
      await revertCmsPostFromRecycle({ id, targetStatus });
      toast({ title: "已恢复" });
      void refetch();
    } catch (err) {
      toast({
        title: "恢复失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  async function handlePermanentDelete(id: string) {
    if (!window.confirm("确认永久删除该文章？此操作不可撤销。")) return;
    try {
      await permanentDeleteCmsPost({ id });
      toast({ title: "已永久删除" });
      void refetch();
    } catch (err) {
      toast({
        title: "删除失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  async function handleBatchRevert() {
    for (const id of selectedIds) {
      await revertCmsPostFromRecycle({ id, targetStatus: "archived" }).catch(() => undefined);
    }
    toast({ title: "批量恢复完成" });
    setSelectedIds([]);
    void refetch();
  }

  async function handleBatchPermanentDelete() {
    if (!window.confirm(`确认永久删除选中的 ${selectedIds.length} 篇文章？此操作不可撤销。`)) return;
    for (const id of selectedIds) {
      await permanentDeleteCmsPost({ id }).catch(() => undefined);
    }
    toast({ title: "批量永久删除完成" });
    setSelectedIds([]);
    void refetch();
  }

  return (
    <CmsLayout>
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold">回收站</h1>
          <p className="text-muted-foreground text-sm">回收站数据将在 7 天后自动永久清理。</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Input
            placeholder="搜索标题"
            value={titleKeyword}
            onChange={(e) => setTitleKeyword(e.currentTarget.value)}
            className="w-56"
          />
          {selectedIds.length > 0 && (
            <div className="ml-auto flex items-center gap-2">
              <span className="text-muted-foreground text-sm">已选 {selectedIds.length} 项</span>
              <Button size="sm" variant="outline" onClick={handleBatchRevert}>
                批量恢复
              </Button>
              <Button size="sm" variant="destructive" onClick={handleBatchPermanentDelete}>
                批量永久删除
              </Button>
            </div>
          )}
        </div>

        <div className="rounded-md border">
          <div className="bg-muted/40 grid grid-cols-12 gap-2 border-b px-4 py-3 text-sm font-medium">
            <div className="col-span-1" />
            <div className="col-span-4">标题</div>
            <div className="col-span-2">作者</div>
            <div className="col-span-2">移入回收站时间</div>
            <div className="col-span-3 text-right">操作</div>
          </div>

          {isLoading && <div className="text-muted-foreground p-4 text-sm">加载中...</div>}
          {!isLoading && posts.length === 0 && (
            <div className="text-muted-foreground p-4 text-sm">回收站为空</div>
          )}

          {posts.map((post) => (
            <div key={post.id} className="grid grid-cols-12 items-center gap-2 border-b px-4 py-3 text-sm">
              <div className="col-span-1">
                <Checkbox
                  checked={selectedIds.includes(post.id)}
                  onCheckedChange={() => toggleSelected(post.id)}
                />
              </div>
              <div className="col-span-4 font-medium">{post.title}</div>
              <div className="col-span-2">{post.author.nickName}</div>
              <div className="text-muted-foreground col-span-2 text-xs">
                {post.deleteTime ? new Date(post.deleteTime).toLocaleString() : "—"}
              </div>
              <div className="col-span-3 flex justify-end gap-1">
                <Button size="sm" variant="ghost" onClick={() => handleRevert(post.id, "draft")}>
                  恢复为草稿
                </Button>
                <Button size="sm" variant="ghost" onClick={() => handleRevert(post.id, "archived")}>
                  恢复为归档
                </Button>
                <Button size="sm" variant="destructive" onClick={() => handlePermanentDelete(post.id)}>
                  永久删除
                </Button>
              </div>
            </div>
          ))}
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
    </CmsLayout>
  );
}
