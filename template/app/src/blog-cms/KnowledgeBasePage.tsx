import {
  addKnowledgeText,
  deleteKnowledgeDoc,
  getKnowledgeDocs,
  useQuery,
} from "wasp/client/operations";

import { FileText, Library, Loader2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Input } from "../client/components/ui/input";
import { toast } from "../client/hooks/use-toast";
import { formatDate, PageShell } from "./components";

// The RAG knowledge base UI. Authors paste in reference material (docs, past
// posts, product facts); each document is chunked + embedded + stored, and the
// write agent retrieves the relevant chunks to ground generated articles. Text
// only for now — image ingestion is intentionally out of scope (see PR notes).
export function KnowledgeBasePage() {
  const { data: docs, isLoading } = useQuery(getKnowledgeDocs);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const handleAdd = async () => {
    const t = title.trim();
    const c = content.trim();
    if (!t || !c) return;
    setIsSaving(true);
    try {
      const doc = await addKnowledgeText({ title: t, content: c });
      setTitle("");
      setContent("");
      toast({
        title: "Added to knowledge base",
        description: `“${doc.title}” indexed into ${doc.chunkCount} chunk${
          doc.chunkCount === 1 ? "" : "s"
        }.`,
      });
    } catch (err) {
      toast({
        title: "Couldn't add document",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string, label: string) => {
    if (!window.confirm(`Delete “${label}” from the knowledge base?`)) return;
    try {
      await deleteKnowledgeDoc({ id });
      toast({ title: "Document deleted" });
    } catch (err) {
      toast({
        title: "Couldn't delete document",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    }
  };

  return (
    <PageShell
      title="Knowledge Base"
      subtitle="Add your own reference material. When you generate an article, the writer retrieves the most relevant passages and grounds the draft in your facts — with inline citations."
    >
      <div className="flex flex-col gap-8">
        {/* Add document */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Plus className="h-4 w-4" /> Add reference material
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Input
              placeholder="Title, e.g. “Product one-pager” or “Brand voice guide”"
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
            />
            <textarea
              className="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring min-h-[180px] w-full rounded-md border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
              placeholder="Paste the text to remember. It gets split into overlapping chunks, embedded, and stored for retrieval at write time."
              value={content}
              maxLength={200_000}
              onChange={(e) => setContent(e.target.value)}
            />
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground text-xs">
                {content.length.toLocaleString()} characters
              </span>
              <Button
                onClick={handleAdd}
                disabled={isSaving || !title.trim() || !content.trim()}
              >
                {isSaving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="mr-2 h-4 w-4" />
                )}
                Add to knowledge base
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Document list */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your documents</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="text-muted-foreground flex items-center gap-2 py-10 text-sm">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading documents…
              </div>
            ) : !docs || docs.length === 0 ? (
              <div className="text-muted-foreground flex flex-col items-center gap-2 py-10 text-center text-sm">
                <Library className="h-8 w-8 opacity-40" />
                No documents yet. Add reference material above to ground your
                generated articles.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted-foreground border-border border-b text-left">
                      <th className="pb-3 pr-4 font-medium">Title</th>
                      <th className="pb-3 pr-4 font-medium">Chunks</th>
                      <th className="pb-3 pr-4 font-medium">Size</th>
                      <th className="pb-3 pr-4 font-medium">Added</th>
                      <th className="pb-3 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {docs.map((doc) => (
                      <tr
                        key={doc.id}
                        className="border-border/60 border-b last:border-0"
                      >
                        <td className="text-foreground py-3 pr-4 font-medium">
                          <span className="flex items-center gap-2">
                            <FileText className="text-muted-foreground h-4 w-4" />
                            {doc.title}
                          </span>
                        </td>
                        <td className="text-muted-foreground py-3 pr-4">
                          {doc.chunkCount}
                        </td>
                        <td className="text-muted-foreground py-3 pr-4">
                          {doc.charCount.toLocaleString()} chars
                        </td>
                        <td className="text-muted-foreground py-3 pr-4">
                          {formatDate(doc.createdAt)}
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDelete(doc.id, doc.title)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
