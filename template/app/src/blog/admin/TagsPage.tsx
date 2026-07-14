import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  createTag,
  deleteTag,
  getTags,
  updateTag,
  useQuery,
} from "wasp/client/operations";
import { Breadcrumb } from "../../admin/layout/Breadcrumb";
import { DefaultLayout } from "../../admin/layout/DefaultLayout";
import { Button } from "../../client/components/ui/button";
import { Input } from "../../client/components/ui/input";
import { toast } from "../../client/hooks/use-toast";
import { slugify } from "../validation";

type TagForm = { id?: string; name: string; slug: string };
const empty: TagForm = { name: "", slug: "" };

export function TagsPage({ user }: { user: AuthUser }) {
  const { data, refetch } = useQuery(getTags);
  const [form, setForm] = useState<TagForm>(empty);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    try {
      const { id, ...values } = form;
      if (id) await updateTag({ id, ...values });
      else await createTag(values);
      setForm(empty);
      await refetch();
      toast({ title: id ? "Tag updated" : "Tag created" });
    } catch (error) {
      toast({
        title: "Could not save tag",
        description: String(error),
        variant: "destructive",
      });
    }
  }
  async function remove(id: string, name: string) {
    if (!window.confirm(`Delete tag “${name}”?`)) return;
    try {
      await deleteTag({ id });
      await refetch();
    } catch (error) {
      toast({
        title: "Could not delete tag",
        description: String(error),
        variant: "destructive",
      });
    }
  }
  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="Blog Tags" />
      <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
        <form
          onSubmit={save}
          className="border-border bg-card space-y-4 rounded-sm border p-5 shadow-sm"
        >
          <h2 className="font-semibold">{form.id ? "Edit tag" : "New tag"}</h2>
          <Input
            aria-label="Tag name"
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
            aria-label="Tag slug"
            placeholder="slug"
            required
            value={form.slug}
            onChange={(e) =>
              setForm((v) => ({ ...v, slug: e.target.value.toLowerCase() }))
            }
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
          {data?.map((tag) => (
            <div
              key={tag.id}
              className="flex items-center justify-between gap-4 p-5"
            >
              <div>
                <p className="font-medium">{tag.name}</p>
                <p className="text-muted-foreground text-sm">/{tag.slug}</p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setForm({ id: tag.id, name: tag.name, slug: tag.slug })
                  }
                >
                  Edit
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => remove(tag.id, tag.name)}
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
