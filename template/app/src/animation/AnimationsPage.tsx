import { Film, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link as ReactRouterLink } from "react-router";
import {
  deleteAnimation,
  getAnimations,
  useQuery,
} from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../client/components/ui/dialog";
import { toast } from "../client/hooks/use-toast";
import { AnimationStatus } from "./AnimationStatus";

export function AnimationsPage() {
  const animations = useQuery(getAnimations, { pageSize: 50 });
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function confirmDelete() {
    if (!deletingId) return;
    try {
      await deleteAnimation({ id: deletingId });
      await animations.refetch();
      toast({ title: "Animation deleted" });
    } catch (error) {
      toast({
        title: "Could not delete animation",
        description: String(error),
        variant: "destructive",
      });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-6 py-10 lg:px-8 lg:py-14">
      <section className="from-primary/15 via-background to-background relative overflow-hidden rounded-3xl border bg-gradient-to-br p-8 shadow-sm lg:p-12">
        <div className="bg-primary/10 absolute -right-16 -top-20 size-64 rounded-full blur-3xl" />
        <div className="relative max-w-3xl">
          <div className="text-primary mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.18em]">
            <Sparkles className="size-4" /> AI Animator
          </div>
          <h1 className="text-foreground text-4xl font-bold tracking-tight sm:text-5xl">
            Turn an idea into motion.
          </h1>
          <p className="text-muted-foreground mt-4 max-w-2xl text-lg leading-8">
            Generate a secure HTML animation, preview it instantly, then export
            polished MP4 and WebM video in the background.
          </p>
          <Button asChild size="lg" className="mt-7">
            <Link to={routes.NewAnimationRoute.to}>
              <Plus className="mr-2 size-5" /> Create animation
            </Link>
          </Button>
        </div>
      </section>

      <section className="mt-10">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-semibold">Your animations</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              HTML previews and rendered files remain private to your account.
            </p>
          </div>
        </div>

        {animations.isLoading ? (
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((item) => (
              <div
                key={item}
                className="bg-muted h-64 animate-pulse rounded-xl border"
              />
            ))}
          </div>
        ) : !animations.data?.items.length ? (
          <div className="border-muted-foreground/25 rounded-2xl border border-dashed px-6 py-20 text-center">
            <Film className="text-muted-foreground mx-auto size-10" />
            <h3 className="mt-4 text-lg font-semibold">No animations yet</h3>
            <p className="text-muted-foreground mt-2 text-sm">
              Describe a scene and your first preview will be ready in moments.
            </p>
          </div>
        ) : (
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {animations.data.items.map((animation) => (
              <Card key={animation.id} className="group overflow-hidden">
                <ReactRouterLink
                  to={routes.AnimationDetailRoute.build({
                    params: { id: animation.id },
                  })}
                >
                  <div className="from-primary/25 via-primary/5 to-muted grid aspect-video place-items-center bg-gradient-to-br">
                    <Film className="text-primary/70 size-12 transition-transform group-hover:scale-110" />
                  </div>
                </ReactRouterLink>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <CardTitle className="line-clamp-1 text-base">
                      {animation.title}
                    </CardTitle>
                    <AnimationStatus
                      generationStatus={animation.generationStatus}
                      renderStatus={animation.render?.status}
                    />
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-muted-foreground line-clamp-2 min-h-10 text-sm">
                    {animation.prompt}
                  </p>
                  <div className="text-muted-foreground mt-5 flex items-center justify-between text-xs">
                    <span>{animation.durationMs / 1000}s · 1080p</span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label="Delete animation"
                      onClick={() => setDeletingId(animation.id)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <Dialog
        open={Boolean(deletingId)}
        onOpenChange={() => setDeletingId(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this animation?</DialogTitle>
            <DialogDescription>
              Its HTML, MP4, WebM, and poster will be permanently removed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletingId(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete}>
              Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
