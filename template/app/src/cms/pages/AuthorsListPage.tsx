import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  getAllAuthors,
  createAuthor,
  updateAuthor,
  deleteAuthor,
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

export function AuthorsListPage({ user }: { user: AuthUser }) {
  const { data: authors, isLoading } = useQuery(getAllAuthors);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");

  const resetForm = () => {
    setName("");
    setTitle("");
    setUrl("");
    setAvatarUrl("");
    setEditingId(null);
  };

  const openCreate = () => {
    resetForm();
    setDialogOpen(true);
  };

  const openEdit = (author: any) => {
    setName(author.name);
    setTitle(author.title || "");
    setUrl(author.url || "");
    setAvatarUrl(author.avatarUrl || "");
    setEditingId(author.id);
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!name.trim()) {
      toast({ title: "请输入作者名称" });
      return;
    }
    try {
      if (editingId) {
        await updateAuthor({
          id: editingId,
          name,
          title: title || undefined,
          url: url || undefined,
          avatarUrl: avatarUrl || undefined,
        });
        toast({ title: "作者已更新" });
      } else {
        await createAuthor({
          name,
          title: title || undefined,
          url: url || undefined,
          avatarUrl: avatarUrl || undefined,
        });
        toast({ title: "作者已创建" });
      }
      setDialogOpen(false);
      resetForm();
    } catch (err: any) {
      toast({ title: "保存失败", description: err?.message || "未知错误" });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteAuthor({ id });
      toast({ title: "作者已删除" });
      setDeletingId(null);
    } catch (err: any) {
      toast({ title: "删除失败", description: err?.message || "未知错误" });
    }
  };

  return (
    <CmsLayout user={user}>
      <Breadcrumb pageName="作者管理" />

      <div className="flex flex-col gap-4">
        <div className="flex justify-end">
          {user.isAdmin && (
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger asChild>
                <Button onClick={openCreate}>新建作者</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{editingId ? "编辑作者" : "新建作者"}</DialogTitle>
                </DialogHeader>
                <div className="flex flex-col gap-4 pt-4">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="author-name">名称 *</Label>
                    <Input
                      id="author-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="作者名称"
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="author-title">头衔</Label>
                    <Input
                      id="author-title"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="如：创始人 & CEO"
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="author-url">个人链接</Label>
                    <Input
                      id="author-url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://..."
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="author-avatar">头像 URL</Label>
                    <Input
                      id="author-avatar"
                      value={avatarUrl}
                      onChange={(e) => setAvatarUrl(e.target.value)}
                      placeholder="/avatar.png 或 https://..."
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
          <div className="border-border py-4.5 grid grid-cols-8 border-b px-4 md:px-6">
            <div className="col-span-2 flex items-center">
              <p className="text-sm font-medium">名称 / 头衔</p>
            </div>
            <div className="col-span-2 flex items-center">
              <p className="text-sm font-medium">个人链接</p>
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

          {authors?.length === 0 && !isLoading && (
            <div className="py-8 text-center text-muted-foreground">暂无作者</div>
          )}

          {authors?.map((author: any) => (
            <div
              key={author.id}
              className="py-4.5 grid grid-cols-8 items-center gap-2 border-b px-4 md:px-6 last:border-b-0"
            >
              <div className="col-span-2 flex flex-col gap-0.5">
                <p className="text-sm font-medium">{author.name}</p>
                {author.title && (
                  <p className="text-muted-foreground text-xs">{author.title}</p>
                )}
              </div>
              <div className="col-span-2">
                <p className="text-muted-foreground truncate text-sm">
                  {author.url || "—"}
                </p>
              </div>
              <div className="col-span-1">
                <p className="text-sm">{author._count?.posts ?? 0}</p>
              </div>
              <div className="col-span-2">
                <p className="text-muted-foreground text-xs">
                  {new Date(author.createdAt).toLocaleDateString("zh-CN")}
                </p>
              </div>
              <div className="col-span-1 flex gap-1">
                {user.isAdmin && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openEdit(author)}
                    >
                      编辑
                    </Button>
                    {deletingId === author.id ? (
                      <div className="flex gap-1">
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => handleDelete(author.id)}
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
                        onClick={() => setDeletingId(author.id)}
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
