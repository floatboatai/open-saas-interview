import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import { createTag, deleteTag, getTags, updateTag, useQuery } from "wasp/client/operations";
import { Button } from "../../../client/components/ui/button";
import { Input } from "../../../client/components/ui/input";
import { Label } from "../../../client/components/ui/label";
import { toast } from "../../../client/hooks/use-toast";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { LoadingSpinner } from "../../layout/LoadingSpinner";

export function TagsDashboardPage({ user }: { user: AuthUser }) {
  const { data: tags, isLoading, error } = useQuery(getTags);
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  function resetForm() {
    setName("");
    setEditingId(null);
  }

  function startEdit(tag: { id: string; name: string }) {
    setEditingId(tag.id);
    setName(tag.name);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setIsSaving(true);
    try {
      if (editingId) {
        await updateTag({ id: editingId, name });
        toast({ title: "Tag updated" });
      } else {
        await createTag({ name });
        toast({ title: "Tag created" });
      }
      resetForm();
    } catch (err: unknown) {
      toast({
        title: "Failed to save tag",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this tag?")) return;
    try {
      await deleteTag({ id });
      toast({ title: "Tag deleted" });
      if (editingId === id) resetForm();
    } catch (err: unknown) {
      toast({
        title: "Failed to delete tag",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    }
  }

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="Tags" />
      <form onSubmit={handleSubmit} className="mb-8 flex max-w-xl flex-col gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="tag-name">Name</Label>
          <Input id="tag-name" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={isSaving}>
            {isSaving ? "Saving..." : editingId ? "Update Tag" : "Add Tag"}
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
      {tags && (
        <div className="border-border overflow-hidden rounded-lg border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {tags.length === 0 && (
                <tr>
                  <td colSpan={2} className="text-muted-foreground px-4 py-6 text-center">
                    No tags yet
                  </td>
                </tr>
              )}
              {tags.map((tag) => (
                <tr key={tag.id} className="border-border border-t">
                  <td className="px-4 py-3">{tag.name}</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => startEdit(tag)}>
                        Edit
                      </Button>
                      <Button variant="destructive" size="sm" onClick={() => handleDelete(tag.id)}>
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
