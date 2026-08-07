import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  createAnimationToVideoTask,
  getAsyncTask,
  useQuery,
} from "wasp/client/operations";

import { Loader2 } from "lucide-react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import { Progress } from "../client/components/ui/progress";
import { toast } from "../client/hooks/use-toast";

type TaskDetails = {
  progress: number;
  sourceFileName?: string;
  sourceFilePath?: string;
  outputFilePath?: string;
  errorMessage?: string;
};

function asDetails(value: unknown): TaskDetails {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) {
    return { progress: 0 };
  }
  return value as TaskDetails;
}

function isActiveStatus(status: string): boolean {
  return status === "queued" || status === "running";
}

export function AnimationToVideoPage() {
  const [taskId, setTaskId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [shouldPoll, setShouldPoll] = useState(false);

  const taskQuery = useQuery(
    getAsyncTask,
    taskId ? { id: taskId } : undefined,
    {
      enabled: !!taskId,
      refetchInterval: shouldPoll ? 1000 : false,
    },
  );

  useEffect(() => {
    if (!taskQuery.data) {
      return;
    }
    setShouldPoll(isActiveStatus(taskQuery.data.status));
  }, [taskQuery.data]);

  const details = useMemo(
    () => asDetails(taskQuery.data?.details),
    [taskQuery.data?.details],
  );

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);
    const file = formData.get("animation-file");

    if (!(file instanceof File) || file.size === 0) {
      toast({
        title: "No file selected",
        description: "Please select an HTML animation file.",
        variant: "destructive",
      });
      return;
    }

    if (!file.name.toLowerCase().endsWith(".html")) {
      toast({
        title: "Invalid file type",
        description: "Only .html files are supported.",
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const html = await file.text();
      const task = await createAnimationToVideoTask({
        html,
        fileName: file.name,
      });
      setTaskId(task.id);
      setShouldPoll(true);
      form.reset();
      toast({
        title: "Conversion queued",
        description: "Your animation is being converted to video.",
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Failed to start conversion";
      toast({
        title: "Error",
        description: message,
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-3xl px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            Animation to <span className="text-primary">Video</span>
          </h2>
          <p className="text-muted-foreground mx-auto mt-6 max-w-xl text-lg leading-8">
            Upload an HTML animation file. We convert it to WebM in the
            background and show the saved file path when done.
          </p>
        </div>

        <Card className="bg-muted/10 my-8">
          <CardHeader>
            <CardTitle>Upload HTML animation</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="animation-file">HTML file</Label>
                <Input
                  id="animation-file"
                  name="animation-file"
                  type="file"
                  accept=".html,text/html"
                  disabled={isSubmitting}
                />
              </div>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Queuing...
                  </>
                ) : (
                  "Convert to video"
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        {taskQuery.data && (
          <Card className="bg-muted/10 my-8">
            <CardHeader>
              <CardTitle>Conversion progress</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="text-sm">
                <span className="text-muted-foreground">Status: </span>
                <span className="font-medium">{taskQuery.data.status}</span>
              </div>
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Progress</span>
                  <span>{details.progress}%</span>
                </div>
                <Progress value={details.progress} />
              </div>
              {taskQuery.data.status === "succeeded" && details.outputFilePath && (
                <div className="rounded-md border p-3 text-sm break-all">
                  <div className="text-muted-foreground mb-1">
                    Generated video path
                  </div>
                  <code>{details.outputFilePath}</code>
                </div>
              )}
              {taskQuery.data.status === "failed" && details.errorMessage && (
                <div className="text-destructive text-sm">
                  {details.errorMessage}
                </div>
              )}
              {isActiveStatus(taskQuery.data.status) && (
                <div className="text-muted-foreground flex items-center gap-2 text-sm">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Processing...
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
