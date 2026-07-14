import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  createAuthor,
  deleteAuthor,
  getAuthors,
  updateAuthor,
  useQuery,
} from "wasp/client/operations";
import { Breadcrumb } from "../../admin/layout/Breadcrumb";
import { DefaultLayout } from "../../admin/layout/DefaultLayout";
import { Button } from "../../client/components/ui/button";
import { Input } from "../../client/components/ui/input";
import { Textarea } from "../../client/components/ui/textarea";
import { toast } from "../../client/hooks/use-toast";
import { slugify } from "../validation";

type AuthorForm = {
  id?: string;
  name: string;
  slug: string;
  bio: string;
  avatarUrl: string;
};
const empty: AuthorForm = { name: "", slug: "", bio: "", avatarUrl: "" };

export function AuthorsPage({ user }: { user: AuthUser }) {
  const { data, refetch } = useQuery(getAuthors);
  const [form, setForm] = useState<AuthorForm>(empty);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    try {
      const { id, ...values } = form;
      if (id) await updateAuthor({ id, ...values });
      else await createAuthor(values);
      setForm(empty);
      await refetch();
      toast({ title: id ? "Author updated" : "Author created" });
    } catch (error) {
      toast({
        title: "Could not save author",
        description: String(error),
        variant: "destructive",
      });
    }
  }
  async function remove(id: string, name: string) {
    if (!window.confirm(`Delete author “${name}”?`)) return;
    try {
      await deleteAuthor({ id });
      await refetch();
    } catch (error) {
      toast({
        title: "Could not delete author",
        description: String(error),
        variant: "destructive",
      });
    }
  }
  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="Blog Authors" />
      <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
        <form
          onSubmit={save}
          className="border-border bg-card space-y-4 rounded-sm border p-5 shadow-sm"
        >
          <h2 className="font-semibold">
            {form.id ? "Edit author" : "New author"}
          </h2>
          <Input
            aria-label="Author name"
            placeholder="Name"
            required
            value={form.name}
            onChange={(e) =>
              setForm((v) => ({
                ...v,
                name: e.target.value,
                slug: v.id ? v.slug : slugify(e.target.value),
              }))
            }
          />
          <Input
            aria-label="Author slug"
            placeholder="slug"
            required
            value={form.slug}
            onChange={(e) =>
              setForm((v) => ({ ...v, slug: e.target.value.toLowerCase() }))
            }
          />
          <Input
            aria-label="Avatar URL"
            type="url"
            placeholder="Avatar URL"
            value={form.avatarUrl}
            onChange={(e) =>
              setForm((v) => ({ ...v, avatarUrl: e.target.value }))
            }
          />
          <Textarea
            aria-label="Author bio"
            placeholder="Biography"
            value={form.bio}
            onChange={(e) => setForm((v) => ({ ...v, bio: e.target.value }))}
          />
          <div className="flex gap-2">
            <Button type="submit">{form.id ? "Update" : "Create"}</Button>
            {form.id && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setForm(empty)}
              >
                Cancel
              </Button>
            )}
          </div>
        </form>
        <div className="border-border bg-card divide-border divide-y rounded-sm border shadow-sm">
          {data?.map((author) => (
            <div
              key={author.id}
              className="flex items-center justify-between gap-4 p-5"
            >
              <div>
                <p className="font-medium">{author.name}</p>
                <p className="text-muted-foreground text-sm">/{author.slug}</p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setForm({
                      id: author.id,
                      name: author.name,
                      slug: author.slug,
                      bio: author.bio ?? "",
                      avatarUrl: author.avatarUrl ?? "",
                    })
                  }
                >
                  Edit
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => remove(author.id, author.name)}
                >
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </DefaultLayout>
  );
}
