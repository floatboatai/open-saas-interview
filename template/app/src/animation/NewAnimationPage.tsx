import { ArrowLeft, Sparkles, WandSparkles } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { generateAnimation } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import { Textarea } from "../client/components/ui/textarea";
import { toast } from "../client/hooks/use-toast";

const examples = [
  "A luminous glass orb assembling from particles, with elegant typography revealing the words Build the future.",
  "A premium product launch animation for wireless headphones using deep navy, electric blue highlights, and smooth camera-like motion.",
  "An animated data story where three bars rise, transform into a line chart, and finish with a bold 42% growth callout.",
];

export function NewAnimationPage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [durationSeconds, setDurationSeconds] = useState(10);
  const [generating, setGenerating] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setGenerating(true);
    try {
      const animation = await generateAnimation({
        prompt,
        title: title.trim() || undefined,
        durationMs: durationSeconds * 1000,
        idempotencyKey: crypto.randomUUID(),
      });
      if (animation.generationStatus === "GENERATION_FAILED") {
        toast({
          title: "Generation failed",
          description:
            animation.generationErrorMessage ??
            "Please refine your prompt and retry.",
          variant: "destructive",
        });
      }
      navigate(`/animations/${animation.id}`);
    } catch (error) {
      toast({
        title: "Could not generate animation",
        description: String(error),
        variant: "destructive",
      });
    } finally {
      setGenerating(false);
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-6 py-10 lg:px-8 lg:py-14">
      <Button asChild variant="ghost" className="-ml-3 mb-6">
        <Link to={routes.AnimationsRoute.to}>
          <ArrowLeft className="mr-2 size-4" /> Back to animations
        </Link>
      </Button>
      <div className="grid gap-8 lg:grid-cols-[1.25fr_0.75fr]">
        <Card className="overflow-hidden">
          <div className="from-primary/15 via-primary/5 to-background border-b bg-gradient-to-r p-7">
            <div className="text-primary flex items-center gap-2 text-sm font-semibold">
              <WandSparkles className="size-4" /> New generation
            </div>
            <h1 className="mt-2 text-3xl font-bold tracking-tight">
              Describe the motion you imagine
            </h1>
            <p className="text-muted-foreground mt-2">
              Include visual style, colors, timing, text, and the story the
              animation should tell.
            </p>
          </div>
          <CardContent className="p-7">
            <form onSubmit={submit} className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="animation-title">Title (optional)</Label>
                <Input
                  id="animation-title"
                  maxLength={120}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Spring product reveal"
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="animation-prompt">Prompt</Label>
                  <span className="text-muted-foreground text-xs">
                    {prompt.length}/4000
                  </span>
                </div>
                <Textarea
                  id="animation-prompt"
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  minLength={10}
                  maxLength={4000}
                  rows={10}
                  required
                  placeholder="A refined kinetic typography animation…"
                  className="resize-none text-base leading-7"
                />
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label htmlFor="duration">Duration</Label>
                  <span className="text-sm font-medium">
                    {durationSeconds}s
                  </span>
                </div>
                <input
                  id="duration"
                  type="range"
                  min={1}
                  max={10}
                  step={1}
                  value={durationSeconds}
                  onChange={(event) =>
                    setDurationSeconds(Number(event.target.value))
                  }
                  className="accent-primary w-full"
                />
                <div className="text-muted-foreground flex justify-between text-xs">
                  <span>1 second</span>
                  <span>10 seconds maximum</span>
                </div>
              </div>
              <Button
                type="submit"
                size="lg"
                disabled={generating || prompt.trim().length < 10}
                className="w-full"
              >
                <Sparkles className="mr-2 size-5" />
                {generating
                  ? "Designing your animation…"
                  : "Generate animation"}
              </Button>
              <p className="text-muted-foreground text-center text-xs">
                Subscribers generate without credits. Other accounts use one
                credit after successful generation.
              </p>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Prompt starters</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {examples.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setPrompt(example)}
                  className="hover:border-primary/50 hover:bg-primary/5 w-full rounded-lg border p-3 text-left text-sm leading-6 transition-colors"
                >
                  {example}
                </button>
              ))}
            </CardContent>
          </Card>
          <div className="bg-muted/50 rounded-xl border p-5 text-sm">
            <h3 className="font-semibold">Secure by design</h3>
            <p className="text-muted-foreground mt-2 leading-6">
              Generated code runs in an isolated, network-disabled preview.
              External scripts, tracking, navigation, and remote assets are
              rejected before the animation is saved.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
