import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  getAllTags,
  createTag,
  updateTag,
  deleteTag,
  useQuery,
} from "wasp/client/operations";
import { Button } from "../../client/components/ui/button";
import { Input } from "../../client/components/ui/input";
import { Label } from "../../client/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../client/components/ui/dialog";
import { Breadcrumb } from "../../admin/layout/Breadcrumb";
import { LoadingSpinner } from "../../admin/layout/LoadingSpinner";
import { CmsLayout } from "./CmsLayout";
import { toast } from "../../client/hooks/use-toast";

export function TagsListPage({ user }: { user: AuthUser }) {
  const { data: tags, isLoading } = useQuery(getAllTags);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");

  const resetForm = () => {
    setName("");
    setSlug("");
    setEditingId(null);
  };

  const openCreate = () => {
    resetForm();
    setDialogOpen(true);
  };

  const openEdit = (tag: any) => {
    setName(tag.name);
    setSlug(tag.slug);
    setEditingId(tag.id);
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!name.trim()) {
      toast({ title: "请输入标签名称" });
      return;
    }
    if (!slug.trim()) {
      toast({ title: "请输入标签别名" });
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      toast({ title: "别名格式不正确", description: "只能包含小写字母、数字和连字符，且不能以连字符开头或结尾" });
      return;
    }
    try {
      if (editingId) {
        await updateTag({
          id: editingId,
          name,
          slug,
        });
        toast({ title: "标签已更新" });
      } else {
        await createTag({ name, slug });
        toast({ title: "标签已创建" });
      }
      setDialogOpen(false);
      resetForm();
    } catch (err: any) {
      toast({ title: "保存失败", description: err?.message || "未知错误" });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteTag({ id });
      toast({ title: "标签已删除" });
      setDeletingId(null);
    } catch (err: any) {
      toast({ title: "删除失败", description: err?.message || "未知错误" });
    }
  };

  return (
    <CmsLayout user={user}>
      <Breadcrumb pageName="标签管理" />

      <div className="flex flex-col gap-4">
        <div className="flex justify-end">
          {user.isAdmin && (
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger asChild>
                <Button onClick={openCreate}>新建标签</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{editingId ? "编辑标签" : "新建标签"}</DialogTitle>
                </DialogHeader>
                <div className="flex flex-col gap-4 pt-4">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="tag-name">名称 *</Label>
                    <Input
                      id="tag-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="标签名称"
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="tag-slug">
                      别名 *
                      <span className="ml-1 text-muted-foreground text-xs">
                        (小写字母、数字和连字符)
                      </span>
                    </Label>
                    <Input
                      id="tag-slug"
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                      placeholder="my-tag-slug"
                    />
                  </div>
                  <div className="flex justify-end gap-3 pt-4">
                    <Button
                      variant="outline"
                      onClick={() => {
                        setDialogOpen(false);
                        resetForm();
                      }}
                    >
                      取消
                    </Button>
                    <Button onClick={handleSave}>
                      {editingId ? "保存" : "创建"}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          )}
        </div>

        {/* ─── Table ───────────────────────────────────────── */}
        <div className="border-border bg-card rounded-sm border shadow-sm">
          <div className="border-border py-4.5 grid grid-cols-6 border-b px-4 md:px-6">
            <div className="col-span-2 flex items-center">
              <p className="text-sm font-medium">名称 / 别名</p>
            </div>
            <div className="col-span-1 flex items-center">
              <p className="text-sm font-medium">文章数</p>
            </div>
            <div className="col-span-2 flex items-center">
              <p className="text-sm font-medium">创建时间</p>
            </div>
            <div className="col-span-1 flex items-center">
              <p className="text-sm font-medium">操作</p>
            </div>
          </div>

          {isLoading && <LoadingSpinner />}

          {tags?.length === 0 && !isLoading && (
            <div className="py-8 text-center text-muted-foreground">暂无标签</div>
          )}

          {tags?.map((tag: any) => (
            <div
              key={tag.id}
              className="py-4.5 grid grid-cols-6 items-center gap-2 border-b px-4 md:px-6 last:border-b-0"
            >
              <div className="col-span-2 flex flex-col gap-0.5">
                <p className="text-sm font-medium">{tag.name}</p>
                <p className="text-muted-foreground text-xs">/{tag.slug}</p>
              </div>
              <div className="col-span-1">
                <p className="text-sm">{tag._count?.posts ?? 0}</p>
              </div>
              <div className="col-span-2">
                <p className="text-muted-foreground text-xs">
                  {new Date(tag.createdAt).toLocaleDateString("zh-CN")}
                </p>
              </div>
              <div className="col-span-1 flex gap-1">
                {user.isAdmin && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openEdit(tag)}
                    >
                      编辑
                    </Button>
                    {deletingId === tag.id ? (
                      <div className="flex gap-1">
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => handleDelete(tag.id)}
                        >
                          确认
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setDeletingId(null)}
                        >
                          取消
                        </Button>
                      </div>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-destructive"
                        onClick={() => setDeletingId(tag.id)}
                      >
                        删除
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </CmsLayout>
  );
}
