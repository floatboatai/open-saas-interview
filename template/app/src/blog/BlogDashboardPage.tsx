import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleDot,
  ExternalLink,
  FilePlus2,
  FileText,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router";
import type { AuthUser } from "wasp/auth";
import { useAuth } from "wasp/client/auth";
import {
  createBlogPost,
  deleteBlogPost,
  getBlogPosts,
  publishBlogPost,
  saveBlogPost,
  submitBlogPostForReview,
  unpublishBlogPost,
  useQuery,
  validateBlogPost,
} from "wasp/client/operations";
import { DefaultLayout } from "../admin/layout/DefaultLayout";
import { Button } from "../client/components/ui/button";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import { Textarea } from "../client/components/ui/textarea";
import { toast } from "../client/hooks/use-toast";
import { cn } from "../client/utils";
import "./cms.css";
import type { CmsPost } from "./operations";
import { RichTextEditor } from "./RichTextEditor";
import {
  auditBlogPost,
  canonicalForSlug,
  type SeoFinding,
  type SeoReport,
} from "./seo";

type EditablePost = Pick<
  CmsPost,
  | "id"
  | "title"
  | "slug"
  | "excerpt"
  | "contentHtml"
  | "canonicalUrl"
  | "coverImageUrl"
  | "coverImageAlt"
  | "status"
  | "version"
  | "author"
  | "updatedAt"
  | "publishedAt"
>;

const siteUrl =
  import.meta.env.REACT_APP_BLOG_SITE_URL || "http://127.0.0.1:3000";

export function BlogCmsEntryPage() {
  const { data: user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 text-sm font-semibold text-slate-200">
        <Loader2 className="mr-2 animate-spin" size={18} /> Opening editorial
        workspace…
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login?next=/admin/blog" replace />;
  }

  return <BlogDashboardPage user={user} />;
}

export function BlogDashboardPage({ user }: { user: AuthUser }) {
  const { data, isLoading, refetch } = useQuery(getBlogPosts);
  const [selectedPost, setSelectedPost] = useState<EditablePost | null>(null);
  const [draft, setDraft] = useState<EditablePost | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [serverReport, setServerReport] = useState<SeoReport | null>(null);

  useEffect(() => {
    if (!selectedPost && data?.posts[0]) selectPost(data.posts[0]);
  }, [data, selectedPost]);

  const visiblePosts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.posts || []).filter((post) => {
      const matchesTerm =
        !term ||
        post.title.toLowerCase().includes(term) ||
        post.slug.toLowerCase().includes(term) ||
        post.author.email?.toLowerCase().includes(term);
      const matchesStatus =
        statusFilter === "ALL" || post.status === statusFilter;
      return matchesTerm && matchesStatus;
    });
  }, [data?.posts, search, statusFilter]);

  const liveReport = useMemo(() => {
    if (!draft) return null;
    return auditBlogPost({
      ...draft,
      siteUrl,
    });
  }, [draft]);

  const hasUnsavedChanges = useMemo(
    () =>
      Boolean(
        draft &&
        selectedPost &&
        JSON.stringify(draft) !== JSON.stringify(selectedPost),
      ),
    [draft, selectedPost],
  );

  function selectPost(post: EditablePost) {
    setSelectedPost(post);
    setDraft({ ...post });
    setServerReport(null);
  }

  async function runAction<T>(label: string, action: () => Promise<T>) {
    setBusyAction(label);
    try {
      return await action();
    } catch (error) {
      toast({
        title: `${label} failed`,
        description: errorMessage(error),
        variant: "destructive",
      });
      return undefined;
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreate() {
    const created = await runAction("Create post", () =>
      createBlogPost({ title: "Untitled post" }),
    );
    if (!created) return;
    selectPost(created);
    await refetch();
  }

  async function handleSave() {
    if (!draft) return;
    const saved = await runAction("Save draft", () =>
      saveBlogPost({
        id: draft.id,
        version: draft.version,
        title: draft.title,
        slug: draft.slug,
        excerpt: draft.excerpt,
        contentHtml: draft.contentHtml,
        canonicalUrl: draft.canonicalUrl,
        coverImageUrl: draft.coverImageUrl,
        coverImageAlt: draft.coverImageAlt,
      }),
    );
    if (!saved) return;
    selectPost(saved);
    await refetch();
    toast({ title: "Draft saved", description: "SEO score was recalculated." });
  }

  async function handleServerCheck() {
    if (!draft) return;
    const report = await runAction("SEO check", () =>
      validateBlogPost({
        id: draft.id,
        title: draft.title,
        slug: draft.slug,
        excerpt: draft.excerpt,
        contentHtml: draft.contentHtml,
        canonicalUrl: draft.canonicalUrl,
        coverImageUrl: draft.coverImageUrl,
        coverImageAlt: draft.coverImageAlt,
      }),
    );
    if (report) setServerReport(report);
  }

  async function handleSubmit() {
    if (!draft) return;
    if (hasUnsavedChanges) {
      toast({
        title: "Save before review",
        description: "The review workflow only uses the latest saved version.",
      });
      return;
    }
    const post = await runAction("Submit for review", () =>
      submitBlogPostForReview({ id: draft.id, version: draft.version }),
    );
    if (!post) return;
    selectPost(post);
    await refetch();
  }

  async function handlePublish() {
    if (!draft) return;
    if (hasUnsavedChanges) {
      toast({
        title: "Save before publishing",
        description: "Publishing is locked to a saved version to avoid races.",
      });
      return;
    }
    const post = await runAction("Publish", () =>
      publishBlogPost({ id: draft.id, version: draft.version }),
    );
    if (!post) return;
    selectPost(post);
    await refetch();
    toast({
      title: "Post published",
      description: "The sitemap entry was updated in the same transaction.",
    });
  }

  async function handleUnpublish() {
    if (!draft) return;
    const post = await runAction("Return to draft", () =>
      unpublishBlogPost({ id: draft.id, version: draft.version }),
    );
    if (!post) return;
    selectPost(post);
    await refetch();
  }

  async function handleDelete() {
    if (
      !draft ||
      !window.confirm(`Delete “${draft.title}”? This cannot be undone.`)
    )
      return;
    const result = await runAction("Delete post", () =>
      deleteBlogPost({ id: draft.id }),
    );
    if (!result) return;
    setSelectedPost(null);
    setDraft(null);
    await refetch();
  }

  const editorLocked =
    draft?.status === "PUBLISHED" ||
    draft?.status === "ARCHIVED" ||
    (draft?.status === "IN_REVIEW" && !data?.capabilities.canReview);
  const effectiveReport = serverReport || liveReport;

  return (
    <DefaultLayout user={user} requiredPermission="cms">
      <div className="cms-shell">
        <header className="cms-overview">
          <div>
            <div className="cms-kicker">
              <Sparkles size={14} /> Editorial workflow
            </div>
            <h1>Blog CMS</h1>
            <p>Draft, review, validate, and publish search-ready stories.</p>
          </div>
          <div className="cms-overview-stats" aria-label="CMS summary">
            <SummaryStat label="Posts" value={data?.posts.length || 0} />
            <SummaryStat
              label="Published"
              value={
                data?.posts.filter((post) => post.status === "PUBLISHED")
                  .length || 0
              }
            />
            <SummaryStat
              label="In review"
              value={
                data?.posts.filter((post) => post.status === "IN_REVIEW")
                  .length || 0
              }
            />
          </div>
        </header>

        <div className="cms-workspace">
          <aside className="cms-library" aria-label="Post library">
            <div className="cms-library-header">
              <div>
                <span className="cms-section-label">Library</span>
                <strong>{visiblePosts.length} stories</strong>
              </div>
              <Button
                size="sm"
                onClick={handleCreate}
                disabled={Boolean(busyAction)}
              >
                <FilePlus2 size={16} /> New
              </Button>
            </div>

            <label className="cms-search">
              <Search size={16} aria-hidden="true" />
              <span className="sr-only">Search posts</span>
              <input
                value={search}
                onChange={(event) => setSearch(event.currentTarget.value)}
                placeholder="Search title or slug"
              />
            </label>

            <div className="cms-filter-row" aria-label="Filter by status">
              {["ALL", "DRAFT", "IN_REVIEW", "PUBLISHED"].map((status) => (
                <button
                  key={status}
                  type="button"
                  className={cn(statusFilter === status && "is-active")}
                  onClick={() => setStatusFilter(status)}
                >
                  {status === "IN_REVIEW" ? "Review" : titleCase(status)}
                </button>
              ))}
            </div>

            <div className="cms-post-list">
              {isLoading && (
                <div className="cms-empty">
                  <Loader2 className="animate-spin" /> Loading posts
                </div>
              )}
              {!isLoading && visiblePosts.length === 0 && (
                <div className="cms-empty">
                  <FileText /> No posts match this view.
                </div>
              )}
              {visiblePosts.map((post) => (
                <button
                  type="button"
                  key={post.id}
                  className={cn(
                    "cms-post-row",
                    selectedPost?.id === post.id && "is-active",
                  )}
                  onClick={() => selectPost(post)}
                >
                  <div className="cms-post-row-topline">
                    <StatusPill status={post.status} />
                    <span>{formatDate(post.updatedAt)}</span>
                  </div>
                  <strong>{post.title}</strong>
                  <span className="cms-post-slug">/{post.slug}</span>
                  <div className="cms-post-row-footer">
                    <span>
                      {post.author.username || post.author.email || "Unknown"}
                    </span>
                    <span
                      className={cn(
                        "cms-score-mini",
                        `cms-score-${seoScoreBand(post.seoScore).key}`,
                      )}
                    >
                      SEO {post.seoScore}
                    </span>
                    <ChevronRight size={15} />
                  </div>
                </button>
              ))}
            </div>
          </aside>

          <main className="cms-editor-column">
            {!draft ? (
              <div className="cms-editor-empty">
                <div className="cms-editor-empty-mark">
                  <FilePlus2 />
                </div>
                <h2>Create the next story</h2>
                <p>
                  Start a draft to open the editor and its live SEO quality
                  gate.
                </p>
                <Button onClick={handleCreate}>Create a draft</Button>
              </div>
            ) : (
              <>
                <div className="cms-editor-toolbar">
                  <div className="cms-document-state">
                    <StatusPill status={draft.status} />
                    <span>
                      {hasUnsavedChanges
                        ? "Unsaved changes"
                        : `Version ${draft.version}`}
                    </span>
                    <span>
                      by {draft.author.username || draft.author.email}
                    </span>
                  </div>
                  <div className="cms-toolbar-actions">
                    {draft.status === "PUBLISHED" ? (
                      <>
                        <Button variant="outline" asChild>
                          <a
                            href={canonicalForSlug(draft.slug, siteUrl)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <ExternalLink size={16} /> View live article
                          </a>
                        </Button>
                        <Button
                          variant="outline"
                          onClick={handleUnpublish}
                          disabled={Boolean(busyAction)}
                        >
                          <Undo2 size={16} /> Return to draft
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          variant="outline"
                          onClick={handleServerCheck}
                          disabled={Boolean(busyAction)}
                        >
                          <RefreshCw size={16} /> Recheck
                        </Button>
                        <Button
                          onClick={handleSave}
                          disabled={!hasUnsavedChanges || Boolean(busyAction)}
                        >
                          {busyAction === "Save draft" ? (
                            <Loader2 className="animate-spin" />
                          ) : (
                            <Save size={16} />
                          )}
                          Save
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {editorLocked && (
                  <div className="cms-lock-notice">
                    <Check size={17} /> Published content is read-only. Return
                    it to draft before editing.
                  </div>
                )}

                <section className="cms-editor-paper">
                  <div className="cms-title-block">
                    <Label htmlFor="post-title">Article title</Label>
                    <Textarea
                      id="post-title"
                      className="cms-title-input"
                      value={draft.title}
                      disabled={editorLocked}
                      onChange={(event) =>
                        setDraft({ ...draft, title: event.currentTarget.value })
                      }
                    />
                    <span>{draft.title.length}/100</span>
                  </div>

                  <div className="cms-metadata-grid">
                    <Field label="Slug" htmlFor="post-slug">
                      <Input
                        id="post-slug"
                        value={draft.slug}
                        disabled={editorLocked}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            slug: normalizeSlug(event.currentTarget.value),
                          })
                        }
                      />
                    </Field>
                    <Field label="Canonical URL" htmlFor="post-canonical">
                      <div className="cms-inline-field">
                        <Input
                          id="post-canonical"
                          value={draft.canonicalUrl}
                          disabled={editorLocked}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              canonicalUrl: event.currentTarget.value,
                            })
                          }
                        />
                        {!editorLocked && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                canonicalUrl: canonicalForSlug(
                                  draft.slug,
                                  siteUrl,
                                ),
                              })
                            }
                          >
                            Auto
                          </button>
                        )}
                      </div>
                    </Field>
                  </div>

                  <Field
                    label="Search excerpt"
                    htmlFor="post-excerpt"
                    hint={`${draft.excerpt.length}/320`}
                  >
                    <Textarea
                      id="post-excerpt"
                      rows={3}
                      value={draft.excerpt}
                      disabled={editorLocked}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          excerpt: event.currentTarget.value,
                        })
                      }
                      placeholder="Summarize the reader problem, answer, and concrete benefit."
                    />
                  </Field>

                  <div className="cms-metadata-grid">
                    <Field label="Cover image URL" htmlFor="cover-image-url">
                      <Input
                        id="cover-image-url"
                        value={draft.coverImageUrl || ""}
                        disabled={editorLocked}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            coverImageUrl: event.currentTarget.value || null,
                          })
                        }
                        placeholder="https://…"
                      />
                    </Field>
                    <Field label="Cover image alt" htmlFor="cover-image-alt">
                      <Input
                        id="cover-image-alt"
                        value={draft.coverImageAlt || ""}
                        disabled={editorLocked}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            coverImageAlt: event.currentTarget.value || null,
                          })
                        }
                        placeholder="Describe the meaningful visual"
                      />
                    </Field>
                  </div>

                  <div className="cms-body-label">
                    <div>
                      <Label>Article body</Label>
                      <p>
                        H1 is generated from the article title. Start sections
                        at H2.
                      </p>
                    </div>
                    <span>CKEditor 5</span>
                  </div>
                  <RichTextEditor
                    key={draft.id}
                    value={draft.contentHtml}
                    disabled={editorLocked}
                    onChange={(contentHtml) =>
                      setDraft((current) =>
                        current ? { ...current, contentHtml } : current,
                      )
                    }
                  />
                </section>

                <div className="cms-publication-bar">
                  <div>
                    <strong>Publication gate</strong>
                    <span>
                      {effectiveReport?.publishable
                        ? "All blocking checks pass. Warnings can ship with editorial judgment."
                        : "Resolve every red check before publishing."}
                    </span>
                  </div>
                  <div className="cms-publication-actions">
                    {data?.capabilities.canDelete && (
                      <Button
                        variant="outline"
                        onClick={handleDelete}
                        disabled={Boolean(busyAction)}
                      >
                        <Trash2 size={16} /> Delete
                      </Button>
                    )}
                    {draft.status === "DRAFT" && (
                      <Button
                        variant="outline"
                        onClick={handleSubmit}
                        disabled={hasUnsavedChanges || Boolean(busyAction)}
                      >
                        <Send size={16} /> Send to review
                      </Button>
                    )}
                    {data?.capabilities.canReview &&
                      draft.status === "IN_REVIEW" && (
                        <Button
                          className="cms-publish-button"
                          onClick={handlePublish}
                          disabled={
                            hasUnsavedChanges ||
                            !effectiveReport?.publishable ||
                            Boolean(busyAction)
                          }
                        >
                          <Check size={16} /> Publish & update sitemap
                        </Button>
                      )}
                  </div>
                </div>
              </>
            )}
          </main>

          <aside className="cms-seo-column" aria-label="SEO quality report">
            <SeoPanel
              report={effectiveReport}
              serverVerified={
                Boolean(serverReport) || draft?.status === "PUBLISHED"
              }
              post={draft}
            />
          </aside>
        </div>
      </div>
    </DefaultLayout>
  );
}

function SeoPanel({
  report,
  serverVerified,
  post,
}: {
  report: SeoReport | null;
  serverVerified: boolean;
  post: EditablePost | null;
}) {
  if (!report) {
    return (
      <div className="cms-seo-panel cms-empty">
        Select a post to run the quality gate.
      </div>
    );
  }
  const errors = report.findings.filter(
    (finding) => finding.severity === "error",
  );
  const warnings = report.findings.filter(
    (finding) => finding.severity === "warning",
  );
  const scoreBand = seoScoreBand(report.score);
  const checks = [
    {
      label: "Title",
      value: `${report.facts.titleLength} chars`,
      field: "title",
    },
    {
      label: "Excerpt",
      value: `${report.facts.excerptLength} chars`,
      field: "excerpt",
    },
    {
      label: "H1 / H2",
      value: `${report.facts.h1Count} / ${report.facts.h2Count}`,
      field: "headings",
    },
    {
      label: "Image alt",
      value: `${report.facts.imagesMissingAlt} missing`,
      field: "imageAlt",
    },
    {
      label: "Internal links",
      value: `${report.facts.internalLinks.length} found`,
      field: "internalLinks",
    },
    { label: "Canonical", value: "Absolute URL", field: "canonical" },
  ];

  return (
    <div className="cms-seo-panel">
      <div className={cn("cms-seo-score", `cms-score-${scoreBand.key}`)}>
        <div
          className="cms-score-ring"
          style={{ "--score": report.score } as React.CSSProperties}
        >
          <strong>{report.score}</strong>
          <span>/ 100</span>
        </div>
        <div>
          <span className="cms-section-label">SEO quality</span>
          <strong>
            {report.publishable ? scoreBand.label : "Needs attention"}
          </strong>
          <small>{serverVerified ? "Server verified" : "Live preview"}</small>
        </div>
      </div>

      <div className="cms-check-grid">
        {checks.map((check) => {
          const finding = report.findings.find(
            (item) => item.field === check.field,
          );
          return (
            <div
              key={check.field}
              className={cn("cms-check-row", finding?.severity)}
            >
              {finding?.severity === "error" ? (
                <AlertTriangle />
              ) : finding ? (
                <CircleDot />
              ) : (
                <Check />
              )}
              <div>
                <strong>{check.label}</strong>
                <span>{check.value}</span>
              </div>
            </div>
          );
        })}
      </div>

      {post && (
        <section className="cms-generated-output">
          <div className="cms-generated-output-heading">
            <div>
              <span className="cms-section-label">Published output</span>
              <h2>Meta &amp; structured data</h2>
            </div>
            <Check size={16} />
          </div>
          <div className="cms-serp-preview">
            <strong>{post.title || "Untitled article"}</strong>
            <span>{post.canonicalUrl}</span>
            <p>{post.excerpt || "Add a search excerpt to preview metadata."}</p>
          </div>
          <div className="cms-schema-badges" aria-label="Generated SEO output">
            <span>Meta tags</span>
            <span>Open Graph</span>
            <span>Twitter Card</span>
            <span>BlogPosting</span>
            <span>BreadcrumbList</span>
          </div>
        </section>
      )}

      <FindingGroup
        title="Blocking issues"
        findings={errors}
        empty="No blocking issues."
      />
      <FindingGroup
        title="Suggestions"
        findings={warnings}
        empty="No additional suggestions."
      />

      <a
        className="cms-sitemap-link"
        href={`${siteUrl.replace(/\/$/, "")}/sitemap.xml`}
        target="_blank"
        rel="noreferrer"
      >
        <span>
          <ExternalLink size={15} /> View generated sitemap
        </span>
        <ChevronRight size={16} />
      </a>
    </div>
  );
}

function FindingGroup({
  title,
  findings,
  empty,
}: {
  title: string;
  findings: SeoFinding[];
  empty: string;
}) {
  return (
    <section className="cms-findings">
      <h2>
        {title}
        <span>{findings.length}</span>
      </h2>
      {findings.length === 0 ? (
        <p className="cms-finding-empty">
          <Check size={15} /> {empty}
        </p>
      ) : (
        findings.map((finding) => (
          <article key={finding.rule} className={finding.severity}>
            <strong>{finding.message}</strong>
            <p>{finding.suggestion}</p>
          </article>
        ))
      )}
    </section>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="cms-field">
      <div>
        <Label htmlFor={htmlFor}>{label}</Label>
        {hint && <span>{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function SummaryStat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <strong>{String(value).padStart(2, "0")}</strong>
      <span>{label}</span>
    </div>
  );
}

function seoScoreBand(score: number) {
  if (score >= 90) return { key: "excellent", label: "Excellent" };
  if (score >= 70) return { key: "good", label: "Good — polish suggested" };
  if (score >= 50) return { key: "fair", label: "Needs improvement" };
  return { key: "poor", label: "Critical issues" };
}

function StatusPill({ status }: { status: string }) {
  return (
    <span className={`cms-status cms-status-${status.toLowerCase()}`}>
      {status === "IN_REVIEW" ? "IN REVIEW" : status}
    </span>
  );
}

function normalizeSlug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+/, "");
}

function titleCase(value: string) {
  return value[0] + value.slice(1).toLowerCase();
}

function formatDate(value: Date | string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}
