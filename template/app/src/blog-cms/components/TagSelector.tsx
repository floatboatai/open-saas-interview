import { useState } from "react";
import { X, Plus } from "lucide-react";
import { cn } from "../../client/utils";

interface Tag {
  id: string;
  name: string;
  slug: string;
}

interface TagSelectorProps {
  availableTags: Tag[];
  selectedTagIds: string[];
  onChange: (tagIds: string[]) => void;
  onCreateTag: (name: string) => Promise<Tag | null>;
}

export function TagSelector({
  availableTags,
  selectedTagIds,
  onChange,
  onCreateTag,
}: TagSelectorProps) {
  const [newTagName, setNewTagName] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const selectedTags = availableTags.filter((t) => selectedTagIds.includes(t.id));
  const unselectedTags = availableTags.filter((t) => !selectedTagIds.includes(t.id));

  const handleSelect = (tagId: string) => {
    onChange([...selectedTagIds, tagId]);
  };

  const handleRemove = (tagId: string) => {
    onChange(selectedTagIds.filter((id) => id !== tagId));
  };

  const handleCreateTag = async () => {
    const name = newTagName.trim();
    if (!name) return;
    setIsCreating(true);
    try {
      const tag = await onCreateTag(name);
      if (tag) {
        onChange([...selectedTagIds, tag.id]);
        setNewTagName("");
      }
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="space-y-2">
      {/* Selected tags */}
      {selectedTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedTags.map((tag) => (
            <span
              key={tag.id}
              className="bg-primary/10 text-primary inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
            >
              {tag.name}
              <button
                type="button"
                onClick={() => handleRemove(tag.id)}
                className="hover:text-destructive ml-0.5 rounded-full"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Dropdown for unselected tags */}
      {unselectedTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {unselectedTags.map((tag) => (
            <button
              key={tag.id}
              type="button"
              onClick={() => handleSelect(tag.id)}
              className="bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors"
            >
              <Plus size={10} className="mr-1" />
              {tag.name}
            </button>
          ))}
        </div>
      )}

      {/* Create new tag */}
      <div className="flex gap-2">
        <input
          type="text"
          value={newTagName}
          onChange={(e) => setNewTagName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleCreateTag();
            }
          }}
          placeholder="New tag name..."
          className="border-input bg-background flex h-8 w-full rounded-md border px-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
        />
        <button
          type="button"
          onClick={handleCreateTag}
          disabled={isCreating || !newTagName.trim()}
          className={cn(
            "inline-flex h-8 items-center gap-1 rounded-md px-3 text-xs font-medium transition-colors",
            "bg-primary text-primary-foreground hover:bg-primary/90",
            "disabled:opacity-50 disabled:cursor-not-allowed",
          )}
        >
          <Plus size={12} />
          Add
        </button>
      </div>
    </div>
  );
}
