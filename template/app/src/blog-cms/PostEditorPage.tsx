import { PostStatus } from "@prisma/client";
import {
  getPost,
  publishPost,
  submitForReview,
  unpublishPost,
  updatePost,
  useQuery,
} from "wasp/client/operations";
import { routes } from "wasp/client/router";
import { config } from "wasp/client";
import { getSessionId } from "wasp/client/api";

import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Eye,
  ImagePlus,
  Info,
  Loader2,
  Save,
  Send,
  Sparkles,
  Upload,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import { Separator } from "../client/components/ui/separator";
import { Textarea } from "../client/components/ui/textarea";
import { toast } from "../client/hooks/use-toast";
import { cn } from "../client/utils";
import { formatDate, Markdown, StatusBadge } from "./components";

type ReviewIssue = {
  field: string;
  severity: "error" | "warning" | "info";
  message: string;
  suggestion: string;
};

type FormState = {
  title: string;
  slug: string;
  excerpt: string;
  coverImage: string;
  body: string;
  tagNames: string;
  metaTitle: string;
  metaDescription: string;
  keywords: string;
};

const EDITOR_SHELL = "mx-auto max-w-7xl px-6 py-10 lg:px-8";

export function PostEditorPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: post, isLoading, error, refetch } = useQuery(getPost, { id });

  const [form, setForm] = useState<FormState | null>(null);
  const [busy, setBusy] = useState<null | string>(null);
  // Live streaming state: `streamingText` holds the Markdown accumulated so far
  // during an SSE generation; when non-null the body area shows it read-only.
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [bodyView, setBodyView] = useState<"edit" | "preview">("edit");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  // The AI-generation brief typed into the box at the top of the editor.
  const [brief, setBrief] = useState("");

  // Sync local form state whenever the post (re)loads from the server.
  useEffect(() => {
    if (!post) return;
    setForm({
      title: post.title,
      slug: post.slug,
      excerpt: post.excerpt ?? "",
      coverImage: post.coverImage ?? "",
      body: post.body,
      tagNames: post.tags.map((t) => t.name).join(", "),
      metaTitle: post.metaTitle ?? "",
      metaDescription: post.metaDescription ?? "",
      keywords: post.keywords ?? "",
    });
  }, [post]);

  // The AI review runs in the background (submitForReview returns as soon as the
  // post is PENDING_REVIEW). Poll until the status flips to its verdict.
  useEffect(() => {
    if (post?.status !== PostStatus.PENDING_REVIEW) return;
    const timer = setInterval(() => void refetch(), 2500);
    return () => clearInterval(timer);
  }, [post?.status, refetch]);

  // Announce the verdict once, when the status transitions out of PENDING_REVIEW.
  const prevStatusRef = useRef<PostStatus | null>(null);
  useEffect(() => {
    const prev = prevStatusRef.current;
    const curr = post?.status ?? null;
    if (prev === PostStatus.PENDING_REVIEW && curr && curr !== prev) {
      const score = post?.reviews[0]?.score ?? "—";
      if (curr === PostStatus.APPROVED) {
        toast({ title: "✅ Approved", description: `Review score: ${score}/100` });
      } else if (curr === PostStatus.REJECTED) {
        toast({
          title: "❌ Changes requested",
          description: `Review score: ${score}/100`,
        });
      } else if (curr === PostStatus.DRAFT) {
        toast({
          title: "Review didn't complete",
          description: "The post was returned to draft — please try again.",
          variant: "destructive",
        });
      }
    }
    prevStatusRef.current = curr;
  }, [post?.status, post?.reviews]);

  const handleError = (err: unknown) => {
    const statusCode =
      err && typeof err === "object" && "statusCode" in err
        ? (err as { statusCode?: number }).statusCode
        : undefined;
    const title =
      statusCode === 402
        ? "⚠️ Out of AI credits"
        : statusCode === 429
          ? "⏳ Rate limit reached"
          : "Error";
    toast({
      title,
      description: err instanceof Error ? err.message : "Something went wrong",
      variant: "destructive",
    });
  };

  // Open the SSE stream for the current post, fill the body live from the token
  // deltas, then refetch so the title/body/SEO land in their final split-out
  // form. Driven by the "Generate with AI" box at the top of the editor.
  const startGeneration = async (prompt: string) => {
    const trimmed = prompt.trim();
    if (!trimmed || !id || streamingText !== null) return;
    setStreamingText("");
    let accumulated = "";
    try {
      const sessionId = getSessionId();
      const res = await fetch(
        `${config.apiUrl}/api/blog-cms/generate-stream`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(sessionId ? { Authorization: `Bearer ${sessionId}` } : {}),
          },
          body: JSON.stringify({ postId: id, prompt: trimmed }),
        },
      );

      // Pre-stream failures (auth / rate limit / credits) arrive as JSON.
      if (!res.ok || !res.body) {
        let message = "Generation failed. Please retry.";
        try {
          const body = (await res.json()) as { message?: string };
          if (body.message) message = body.message;
        } catch {
          /* body wasn't JSON */
        }
        toast({
          title:
            res.status === 402
              ? "⚠️ Out of AI credits"
              : res.status === 429
                ? "⏳ Rate limit reached"
                : "Error",
          description: message,
          variant: "destructive",
        });
        setStreamingText(null);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let stop = false;
      while (!stop) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const dataLine = frame
            .split("\n")
            .find((line) => line.startsWith("data:"));
          if (!dataLine) continue;
          const payload = JSON.parse(dataLine.slice(5).trim()) as {
            type: "delta" | "done" | "error";
            text?: string;
            message?: string;
            post?: { title?: string };
          };
          if (payload.type === "delta") {
            accumulated += payload.text ?? "";
            setStreamingText(accumulated);
          } else if (payload.type === "done") {
            toast({
              title: "✨ Draft generated",
              description: payload.post?.title,
            });
            await refetch();
            setStreamingText(null);
            setBrief("");
            stop = true;
          } else if (payload.type === "error") {
            toast({
              title: "Error",
              description: payload.message ?? "Generation failed.",
              variant: "destructive",
            });
            setStreamingText(null);
            stop = true;
          }
        }
      }
    } catch (err) {
      handleError(err);
      setStreamingText(null);
    }
  };

  if (isLoading) {
    return (
      <div className={EDITOR_SHELL}>
        <div className="text-muted-foreground flex items-center gap-2 py-20">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      </div>
    );
  }
  if (error || !post || !form) {
    return (
      <div className={EDITOR_SHELL}>
        <div className="py-20 text-center">
          <p className="text-muted-foreground">Post not found.</p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => navigate(routes.BlogCmsPostsRoute.to)}
          >
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to posts
          </Button>
        </div>
      </div>
    );
  }

  const set = (patch: Partial<FormState>) =>
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));

  // While streaming, the body area reflects the live token stream (read-only);
  // otherwise it's the editable form value.
  const isStreaming = streamingText !== null;
  const bodyValue = streamingText ?? form.body;

  const run = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    try {
      await fn();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleSave = () =>
    run("save", async () => {
      await updatePost({
        id: post.id,
        title: form.title,
        slug: form.slug,
        excerpt: form.excerpt,
        coverImage: form.coverImage || null,
        body: form.body,
        metaTitle: form.metaTitle,
        metaDescription: form.metaDescription,
        keywords: form.keywords,
        tagNames: form.tagNames
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      });
      toast({ title: "Saved" });
    });

  const handleSubmitReview = () =>
    run("review", async () => {
      // Kicks off a background review and returns immediately with the post now
      // in PENDING_REVIEW; the polling effect above watches for the verdict.
      await submitForReview({
        id: post.id,
        idempotencyKey: crypto.randomUUID(),
      });
      await refetch();
      toast({
        title: "🕒 Submitted for review",
        description:
          "The AI is reviewing your post in the background — this takes a few seconds.",
      });
    });

  const handlePublish = () =>
    run("publish", async () => {
      await publishPost({ id: post.id });
      toast({ title: "🚀 Published" });
    });

  const handleUnpublish = () =>
    run("unpublish", async () => {
      await unpublishPost({ id: post.id });
      toast({ title: "Unpublished — back to draft" });
    });

  // Upload raw image bytes to the local-disk media route and return the
  // absolute API-origin URL (config.apiUrl) so the embed resolves against the
  // server that serves the bytes, in dev and prod. Returns null on failure
  // (a toast is shown). Shared by the body-image and cover-image handlers.
  const uploadMedia = async (file: File): Promise<string | null> => {
    const sessionId = getSessionId();
    const res = await fetch(`${config.apiUrl}/api/blog-media`, {
      method: "POST",
      headers: {
        "Content-Type": file.type,
        ...(sessionId ? { Authorization: `Bearer ${sessionId}` } : {}),
      },
      body: file,
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      toast({
        title: "Upload failed",
        description: body.message ?? "Could not upload the image.",
        variant: "destructive",
      });
      return null;
    }
    const { url } = (await res.json()) as { url: string };
    return `${config.apiUrl}${url}`;
  };

  // Insert an uploaded image into the body as a Markdown image tag.
  const handleImageUpload = async (file: File) => {
    setUploading(true);
    try {
      const absUrl = await uploadMedia(file);
      if (!absUrl) return;
      const alt = file.name.replace(/\.[^.]+$/, "");
      const snippet = `\n\n![${alt}](${absUrl})\n`;
      set({ body: (form.body.trimEnd() + snippet).trimStart() });
      setBodyView("preview");
      toast({ title: "🖼️ Image inserted", description: "Remember to save." });
    } catch (err) {
      handleError(err);
    } finally {
      setUploading(false);
    }
  };

  // Set an uploaded image as the post's cover.
  const handleCoverUpload = async (file: File) => {
    setCoverUploading(true);
    try {
      const absUrl = await uploadMedia(file);
      if (!absUrl) return;
      set({ coverImage: absUrl });
      toast({ title: "🖼️ Cover set", description: "Remember to save." });
    } catch (err) {
      handleError(err);
    } finally {
      setCoverUploading(false);
    }
  };

  const latestReview = post.reviews[0];
  const issues: ReviewIssue[] = latestReview
    ? safeParseIssues(latestReview.issues)
    : [];
  const canSubmit =
    post.status === PostStatus.DRAFT || post.status === PostStatus.REJECTED;
  const isReviewing = post.status === PostStatus.PENDING_REVIEW;

  return (
    <div className={EDITOR_SHELL}>
      <div className="mb-6 flex items-center justify-between">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate(routes.BlogCmsPostsRoute.to)}
        >
          <ArrowLeft className="mr-2 h-4 w-4" /> Posts
        </Button>
        <StatusBadge status={post.status} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Editor column */}
        <div className="space-y-6 lg:col-span-2">
          {/* AI draft generation — type a brief and stream a full post into the
              fields below. Regenerating overwrites the current draft. */}
          <Card className="from-primary/5 border-primary/20 bg-gradient-to-br to-transparent">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="text-primary h-5 w-5" />
                Generate a draft from a brief
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Textarea
                placeholder="Describe your article in a few sentences — e.g. “A beginner's guide to keeping houseplants alive, covering light, watering and common mistakes.”"
                value={brief}
                rows={3}
                onChange={(e) => setBrief(e.currentTarget.value)}
                disabled={isStreaming}
                className="resize-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted-foreground text-sm">
                  The write agent turns your brief into a full Markdown post —
                  title, body & SEO metadata.
                </p>
                <Button
                  onClick={() => void startGeneration(brief)}
                  disabled={isStreaming || !brief.trim()}
                >
                  {isStreaming ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="mr-2 h-4 w-4" />
                  )}
                  Generate with AI
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-4 p-6">
              <div className="space-y-2">
                <Label>Cover image</Label>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    if (file) void handleCoverUpload(file);
                    e.currentTarget.value = "";
                  }}
                />
                {form.coverImage ? (
                  <div className="group relative overflow-hidden rounded-md">
                    <img
                      src={form.coverImage}
                      alt="Cover"
                      className="border-border max-h-60 w-full rounded-md border object-cover"
                    />
                    <div className="absolute right-2 top-2 flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => coverInputRef.current?.click()}
                        disabled={coverUploading}
                      >
                        Replace
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => set({ coverImage: "" })}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => coverInputRef.current?.click()}
                    disabled={coverUploading}
                    className="border-border text-muted-foreground hover:bg-muted/40 flex h-32 w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed text-sm transition-colors"
                  >
                    {coverUploading ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <ImagePlus className="h-5 w-5" />
                    )}
                    Upload a cover image
                  </button>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="title">Title</Label>
                <Input
                  id="title"
                  value={form.title}
                  onChange={(e) => set({ title: e.currentTarget.value })}
                  className="text-lg font-semibold"
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="slug">Slug</Label>
                  <Input
                    id="slug"
                    value={form.slug}
                    onChange={(e) => set({ slug: e.currentTarget.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tags">Tags (comma-separated)</Label>
                  <Input
                    id="tags"
                    value={form.tagNames}
                    onChange={(e) => set({ tagNames: e.currentTarget.value })}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="excerpt">Excerpt</Label>
                <Textarea
                  id="excerpt"
                  rows={2}
                  value={form.excerpt}
                  onChange={(e) => set({ excerpt: e.currentTarget.value })}
                  className="resize-none"
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="flex items-center gap-2 text-base">
                Body (Markdown)
                {isStreaming && (
                  <span className="text-primary flex items-center gap-1 text-xs font-normal">
                    <Loader2 className="h-3 w-3 animate-spin" /> Generating…
                  </span>
                )}
              </CardTitle>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    if (file) void handleImageUpload(file);
                    e.currentTarget.value = "";
                  }}
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading || isStreaming}
                >
                  {uploading ? (
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  ) : (
                    <ImagePlus className="mr-1 h-3 w-3" />
                  )}
                  Image
                </Button>
                <div className="bg-muted flex rounded-md p-0.5">
                <button
                  type="button"
                  onClick={() => setBodyView("edit")}
                  className={cn(
                    "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                    bodyView === "edit"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground",
                  )}
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => setBodyView("preview")}
                  className={cn(
                    "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                    bodyView === "preview"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground",
                  )}
                >
                  Preview
                </button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {bodyView === "preview" ? (
                <div className="border-border min-h-[33rem] rounded-md border p-4">
                  {bodyValue.trim() ? (
                    <Markdown source={bodyValue} />
                  ) : (
                    <p className="text-muted-foreground text-sm">
                      Nothing to preview yet.
                    </p>
                  )}
                </div>
              ) : (
                <Textarea
                  value={bodyValue}
                  rows={22}
                  readOnly={isStreaming}
                  onChange={(e) => set({ body: e.currentTarget.value })}
                  className="font-mono text-sm"
                />
              )}
            </CardContent>
          </Card>
        </div>

        {/* Workflow sidebar */}
        <div className="space-y-6">
          {/* Actions */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Workflow</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Button
                className="w-full justify-start"
                onClick={handleSave}
                disabled={busy !== null}
              >
                {busy === "save" ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Save changes
              </Button>
              <Separator />
              <Button
                variant="outline"
                className="w-full justify-start"
                onClick={handleSubmitReview}
                disabled={busy !== null || !canSubmit || isReviewing}
                title={
                  isReviewing
                    ? "Review in progress"
                    : canSubmit
                      ? undefined
                      : "Only drafts can be submitted"
                }
              >
                {busy === "review" || isReviewing ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                {isReviewing ? "AI is reviewing…" : "Submit for review (AI)"}
              </Button>
              <Separator />
              {post.status === PostStatus.PUBLISHED ? (
                <>
                  <Button
                    variant="outline"
                    className="w-full justify-start"
                    onClick={handleUnpublish}
                    disabled={busy !== null}
                  >
                    <Upload className="mr-2 h-4 w-4 rotate-180" />
                    Unpublish
                  </Button>
                  <a
                    href={`/blog/${post.slug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary flex items-center justify-center gap-2 text-sm hover:underline"
                  >
                    <ExternalLink className="h-4 w-4" /> View live post
                  </a>
                </>
              ) : (
                <Button
                  className="w-full justify-start"
                  onClick={handlePublish}
                  disabled={busy !== null || post.status !== PostStatus.APPROVED}
                  title={
                    post.status !== PostStatus.APPROVED
                      ? "Post must pass review before publishing"
                      : undefined
                  }
                >
                  {busy === "publish" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="mr-2 h-4 w-4" />
                  )}
                  Publish
                </Button>
              )}
              <p className="text-muted-foreground pt-1 text-xs leading-relaxed">
                Draft → Submit for AI review → Approved → Publish. Publishing
                requires SEO metadata and adds the post to the sitemap.
              </p>
            </CardContent>
          </Card>

          {/* SEO metadata */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Eye className="h-4 w-4" /> SEO metadata
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="metaTitle">
                  Meta title
                  <span className="text-muted-foreground ml-2 text-xs">
                    {form.metaTitle.length}/60
                  </span>
                </Label>
                <Input
                  id="metaTitle"
                  value={form.metaTitle}
                  onChange={(e) => set({ metaTitle: e.currentTarget.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="metaDescription">
                  Meta description
                  <span className="text-muted-foreground ml-2 text-xs">
                    {form.metaDescription.length}/160
                  </span>
                </Label>
                <Textarea
                  id="metaDescription"
                  rows={3}
                  value={form.metaDescription}
                  onChange={(e) =>
                    set({ metaDescription: e.currentTarget.value })
                  }
                  className="resize-none"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="keywords">Keywords</Label>
                <Input
                  id="keywords"
                  value={form.keywords}
                  onChange={(e) => set({ keywords: e.currentTarget.value })}
                />
              </div>
            </CardContent>
          </Card>

          {/* Latest review */}
          {latestReview && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between text-base">
                  <span>AI review</span>
                  <span
                    className={
                      latestReview.passed
                        ? "text-success flex items-center gap-1"
                        : "flex items-center gap-1 text-red-500"
                    }
                  >
                    {latestReview.passed ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <XCircle className="h-4 w-4" />
                    )}
                    {latestReview.score}/100
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-muted-foreground text-sm">
                  {latestReview.summary}
                </p>
                <p className="text-muted-foreground text-xs">
                  Reviewed {formatDate(latestReview.createdAt)}
                </p>
                {issues.length > 0 && (
                  <ul className="space-y-2">
                    {issues.map((issue, idx) => (
                      <li
                        key={idx}
                        className="border-border bg-muted/30 rounded-md border p-2 text-xs"
                      >
                        <div className="flex items-center gap-1.5 font-medium">
                          <SeverityIcon severity={issue.severity} />
                          <span className="capitalize">{issue.field}</span>
                        </div>
                        <p className="text-muted-foreground mt-1">
                          {issue.message}
                        </p>
                        <p className="mt-1 italic">💡 {issue.suggestion}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function SeverityIcon({ severity }: { severity: ReviewIssue["severity"] }) {
  if (severity === "error")
    return <XCircle className="h-3.5 w-3.5 text-red-500" />;
  if (severity === "warning")
    return <AlertTriangle className="text-warning h-3.5 w-3.5" />;
  return <Info className="text-primary h-3.5 w-3.5" />;
}

function safeParseIssues(raw: string): ReviewIssue[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
