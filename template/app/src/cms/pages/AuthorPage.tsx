import { useState } from "react";
import { getCmsAuthorList, useQuery } from "wasp/client/operations";
import { Button } from "../../client/components/ui/button";
import { type CmsAuthorProfileWithUser } from "../author/operations";
import { CmsLayout } from "../components/layout/CmsLayout";
import { AuthorDialog } from "../components/AuthorDialog";
import { Pagination } from "../components/Pagination";
import { ResetAuthorPasswordDialog } from "../components/ResetAuthorPasswordDialog";

export function AuthorPage() {
  const [pageNum, setPageNum] = useState(1);
  const { data, isLoading, refetch } = useQuery(getCmsAuthorList, {
    pageNum,
    pageSize: 10,
  });
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingAuthor, setEditingAuthor] = useState<CmsAuthorProfileWithUser | null>(null);
  const [resettingAuthor, setResettingAuthor] = useState<CmsAuthorProfileWithUser | null>(null);

  const authors: CmsAuthorProfileWithUser[] = data?.list ?? [];

  function openCreateDialog() {
    setEditingAuthor(null);
    setIsDialogOpen(true);
  }

  function openEditDialog(author: CmsAuthorProfileWithUser) {
    setEditingAuthor(author);
    setIsDialogOpen(true);
  }

  return (
    <CmsLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">账号管理</h1>
          <Button onClick={openCreateDialog}>新增作者</Button>
        </div>

        <div className="rounded-md border">
          <div className="bg-muted/40 grid grid-cols-12 gap-2 border-b px-4 py-3 text-sm font-medium">
            <div className="col-span-3">账号 / 邮箱</div>
            <div className="col-span-2">昵称</div>
            <div className="col-span-2">角色</div>
            <div className="col-span-2">状态</div>
            <div className="col-span-3 text-right">操作</div>
          </div>

          {isLoading && <div className="text-muted-foreground p-4 text-sm">加载中...</div>}

          {authors.map((author) => (
            <div
              key={author.id}
              className="grid grid-cols-12 items-center gap-2 border-b px-4 py-3 text-sm"
            >
              <div className="col-span-3">
                <div>{author.user?.username}</div>
                <div className="text-muted-foreground text-xs">{author.user?.email}</div>
              </div>
              <div className="col-span-2">{author.nickName}</div>
              <div className="col-span-2">{author.role === "admin" ? "管理员" : "编辑者"}</div>
              <div className="col-span-2">
                {author.status === "normal" ? (
                  <span className="text-green-600">正常</span>
                ) : (
                  <span className="text-red-600">已禁用</span>
                )}
              </div>
              <div className="col-span-3 flex justify-end gap-1">
                <Button size="sm" variant="ghost" onClick={() => openEditDialog(author)}>
                  编辑
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setResettingAuthor(author)}>
                  重置密码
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

      <AuthorDialog
        open={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        author={editingAuthor}
        onSaved={() => void refetch()}
      />
      <ResetAuthorPasswordDialog
        open={!!resettingAuthor}
        onOpenChange={(open) => !open && setResettingAuthor(null)}
        authorId={resettingAuthor?.id ?? null}
        authorNickName={resettingAuthor?.nickName}
      />
    </CmsLayout>
  );
}
