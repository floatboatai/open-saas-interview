import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  createAuthor,
  deleteAuthor,
  getAuthors,
  updateAuthor,
  useQuery,
} from "wasp/client/operations";
import { Button } from "../../../client/components/ui/button";
import { Input } from "../../../client/components/ui/input";
import { Label } from "../../../client/components/ui/label";
import { Textarea } from "../../../client/components/ui/textarea";
import { toast } from "../../../client/hooks/use-toast";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { LoadingSpinner } from "../../layout/LoadingSpinner";

export function AuthorsDashboardPage({ user }: { user: AuthUser }) {
  const { data: authors, isLoading, error } = useQuery(getAuthors);
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  function resetForm() {
    setName("");
    setBio("");
    setEditingId(null);
  }

  function startEdit(author: { id: string; name: string; bio: string | null }) {
    setEditingId(author.id);
    setName(author.name);
    setBio(author.bio ?? "");
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setIsSaving(true);
    try {
      if (editingId) {
        await updateAuthor({ id: editingId, name, bio });
        toast({ title: "Author updated" });
      } else {
        await createAuthor({ name, bio });
        toast({ title: "Author created" });
      }
      resetForm();
    } catch (err: unknown) {
      toast({
        title: "Failed to save author",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this author?")) return;
    try {
      await deleteAuthor({ id });
      toast({ title: "Author deleted" });
      if (editingId === id) resetForm();
    } catch (err: unknown) {
      toast({
        title: "Failed to delete author",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    }
  }

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="Authors" />
      <form onSubmit={handleSubmit} className="mb-8 flex max-w-xl flex-col gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="author-name">Name</Label>
          <Input id="author-name" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="author-bio">Bio</Label>
          <Textarea id="author-bio" value={bio} onChange={(e) => setBio(e.target.value)} rows={3} />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={isSaving}>
            {isSaving ? "Saving..." : editingId ? "Update Author" : "Add Author"}
          </Button>
          {editingId && (
            <Button type="button" variant="outline" onClick={resetForm}>
              Cancel
            </Button>
          )}
        </div>
      </form>
      {isLoading && <LoadingSpinner />}
      {error && <p className="text-destructive">{error.message}</p>}
      {authors && (
        <div className="border-border overflow-hidden rounded-lg border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Bio</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {authors.length === 0 && (
                <tr>
                  <td colSpan={3} className="text-muted-foreground px-4 py-6 text-center">
                    No authors yet
                  </td>
                </tr>
              )}
              {authors.map((author) => (
                <tr key={author.id} className="border-border border-t">
                  <td className="px-4 py-3">{author.name}</td>
                  <td className="text-muted-foreground max-w-md truncate px-4 py-3">
                    {author.bio || "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => startEdit(author)}>
                        Edit
                      </Button>
                      <Button variant="destructive" size="sm" onClick={() => handleDelete(author.id)}>
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DefaultLayout>
  );
}
