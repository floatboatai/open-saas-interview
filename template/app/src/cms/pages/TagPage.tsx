import { useState } from "react";
import { deleteCmsTag, getAllCmsTags, useQuery } from "wasp/client/operations";
import { type CmsTag } from "wasp/entities";
import { Button } from "../../client/components/ui/button";
import { toast } from "../../client/hooks/use-toast";
import { CmsLayout } from "../components/layout/CmsLayout";
import { TagDialog } from "../components/TagDialog";
import { useCmsAuthor } from "../hooks/useCmsAuthor";

export function TagPage() {
  const author = useCmsAuthor();
  const isAdmin = author?.role === "admin";
  const { data: tags, isLoading, refetch } = useQuery(getAllCmsTags);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingTag, setEditingTag] = useState<CmsTag | null>(null);

  function openCreateDialog() {
    setEditingTag(null);
    setIsDialogOpen(true);
  }

  function openEditDialog(tag: CmsTag) {
    setEditingTag(tag);
    setIsDialogOpen(true);
  }

  async function handleDelete(tag: CmsTag) {
    if (!window.confirm(`确认删除标签「${tag.tagName}」？`)) return;
    try {
      await deleteCmsTag({ id: tag.id });
      toast({ title: "标签已删除" });
      void refetch();
    } catch (err) {
      toast({
        title: "删除失败",
        description: err instanceof Error ? err.message : "该标签可能仍被文章使用",
        variant: "destructive",
      });
    }
  }

  return (
    <CmsLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">标签管理</h1>
          <Button onClick={openCreateDialog}>新增标签</Button>
        </div>

        <div className="rounded-md border">
          <div className="bg-muted/40 grid grid-cols-12 gap-2 border-b px-4 py-3 text-sm font-medium">
            <div className="col-span-6">名称</div>
            <div className="col-span-3">颜色</div>
            <div className="col-span-3 text-right">操作</div>
          </div>

          {isLoading && <div className="text-muted-foreground p-4 text-sm">加载中...</div>}
          {!isLoading && (tags?.length ?? 0) === 0 && (
            <div className="text-muted-foreground p-4 text-sm">暂无标签</div>
          )}

          {tags?.map((tag) => (
            <div key={tag.id} className="grid grid-cols-12 items-center gap-2 border-b px-4 py-3 text-sm">
              <div className="col-span-6 font-medium">{tag.tagName}</div>
              <div className="col-span-3 flex items-center gap-2">
                <span
                  className="inline-block size-4 rounded-full border"
                  style={{ backgroundColor: tag.color }}
                />
                <span className="text-muted-foreground text-xs">{tag.color}</span>
              </div>
              <div className="col-span-3 flex justify-end gap-1">
                {isAdmin ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => openEditDialog(tag)}>
                      编辑
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => handleDelete(tag)}>
                      删除
                    </Button>
                  </>
                ) : (
                  <span className="text-muted-foreground text-xs">仅管理员可编辑/删除</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <TagDialog
        open={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        tag={editingTag}
        onSaved={() => void refetch()}
      />
    </CmsLayout>
  );
}
