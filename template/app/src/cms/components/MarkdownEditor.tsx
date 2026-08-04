import { ImageIcon, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../client/components/ui/button";
import { Textarea } from "../../client/components/ui/textarea";
import { toast } from "../../client/hooks/use-toast";
import { uploadCmsImage } from "./imageUpload";
import { renderMarkdownToSafeHtml } from "./markdown";

interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
}

/**
 * Zero-dependency-on-a-WYSIWYG-library rich text editor: Markdown textarea +
 * sanitized preview + a toolbar that inserts Markdown syntax, with image
 * insertion wired to the existing S3 upload flow (src/cms/components/
 * imageUpload.ts). Sharing the Markdown content format with the batch
 * import bonus feature (src/cms/post/batchImportOperations.ts) means both
 * features work on the exact same `content` shape with no conversion step.
 */
export function MarkdownEditor({ value, onChange }: MarkdownEditorProps) {
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [isUploading, setIsUploading] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function insertAtCursor(before: string, after = "") {
    const textarea = textareaRef.current;
    if (!textarea) {
      onChange(value + before + after);
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = value.slice(start, end);
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onChange(next);

    requestAnimationFrame(() => {
      textarea.focus();
      const cursor = start + before.length + selected.length;
      textarea.setSelectionRange(cursor, cursor);
    });
  }

  async function handleImageSelected(file: File) {
    setIsUploading(true);
    try {
      const url = await uploadCmsImage(file);
      const altText = file.name.replace(/\.\w+$/, "");
      insertAtCursor(`![${altText}](${url})\n`);
    } catch (err) {
      toast({
        title: "图片上传失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <div className="rounded-md border">
      <div className="flex items-center justify-between border-b px-2 py-1">
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="sm" onClick={() => insertAtCursor("**", "**")}>
            <span className="font-bold">B</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => insertAtCursor("*", "*")}>
            <span className="italic">I</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => insertAtCursor("## ")}>
            H2
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => insertAtCursor("[", "](https://)")}
          >
            Link
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
            title="插入图片"
          >
            {isUploading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ImageIcon className="size-4" />
            )}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void handleImageSelected(file);
            }}
          />
        </div>
        <div className="flex gap-1">
          <Button
            type="button"
            variant={mode === "write" ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setMode("write")}
          >
            编写
          </Button>
          <Button
            type="button"
            variant={mode === "preview" ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setMode("preview")}
          >
            预览
          </Button>
        </div>
      </div>

      {mode === "write" ? (
        <Textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="使用 Markdown 撰写正文，可通过工具栏插入图片..."
          className="min-h-96 rounded-none border-0 font-mono text-sm focus-visible:ring-0"
        />
      ) : (
        <div
          className="prose prose-sm dark:prose-invert min-h-96 max-w-none p-4"
          dangerouslySetInnerHTML={{ __html: renderMarkdownToSafeHtml(value) }}
        />
      )}
    </div>
  );
}
