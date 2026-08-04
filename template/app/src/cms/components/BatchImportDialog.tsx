import { useState } from "react";
import { batchImportCmsPostsFromMarkdown } from "wasp/client/operations";
import { Button } from "../../client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../client/components/ui/dialog";
import { toast } from "../../client/hooks/use-toast";

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

export function BatchImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported?: () => void;
}) {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isImporting, setIsImporting] = useState(false);

  async function handleImport() {
    if (selectedFiles.length === 0) return;
    setIsImporting(true);
    try {
      const files = await Promise.all(
        selectedFiles.map(async (file) => ({
          fileName: file.name,
          rawContent: await readFileAsText(file),
        })),
      );
      const result = await batchImportCmsPostsFromMarkdown({ files });
      toast({
        title: `导入完成：成功 ${result.created.length} 篇，失败 ${result.failed.length} 篇`,
      });
      setSelectedFiles([]);
      onOpenChange(false);
      onImported?.();
    } catch (err) {
      toast({
        title: "导入失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>批量导入 Markdown 文章</DialogTitle>
        </DialogHeader>
        <p className="text-muted-foreground text-sm">
          支持选择多个 .md 文件，每个文件生成一篇草稿。可选 frontmatter 字段：title、slug、summary。
        </p>
        <input
          type="file"
          accept=".md,text/markdown"
          multiple
          onChange={(e) => setSelectedFiles(Array.from(e.target.files ?? []))}
        />
        {selectedFiles.length > 0 && (
          <p className="text-muted-foreground text-xs">已选择 {selectedFiles.length} 个文件</p>
        )}
        <DialogFooter>
          <Button
            type="button"
            disabled={selectedFiles.length === 0 || isImporting}
            onClick={() => void handleImport()}
          >
            开始导入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
