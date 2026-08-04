import { type Task } from "wasp/entities";

import {
  convertAnimationToVideo,
  createTask,
  deleteTask,
  generateGptResponse,
  generateHtmlAnimation,
  getAllTasksByUser,
  getUserCredits,
  getVideoTaskStatus,
  optimizePrompt,
  retryVideoConversion,
  updateTask,
  useQuery,
} from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";

import {
  ArrowRight,
  Check,
  Download,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Video,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Checkbox } from "../client/components/ui/checkbox";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import { ToastAction } from "../client/components/ui/toast";
import { toast } from "../client/hooks/use-toast";
import { cn } from "../client/utils";
import type { OptimizedPromptResult } from "./operations";
import type {
  GeneratedSchedule,
  Task as ScheduleTask,
  TaskItem,
  TaskPriority,
} from "./schedule";

export function DemoAppPage() {
  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <CreditBalancePanel />
        <div className="mx-auto max-w-4xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            <span className="text-primary">AI</span> Day Scheduler
          </h2>
        </div>
        <p className="text-muted-foreground mx-auto mt-6 max-w-2xl text-center text-lg leading-8">
          This example app uses OpenAI's chat completions with function calling
          to return a structured JSON object. Try it out, enter your day's
          tasks, and let AI do the rest!
        </p>
        {/* begin AI-powered Todo List */}
        <Card className="bg-muted/10 my-8">
          <CardContent className="mx-auto my-8 space-y-10 px-6 py-10 sm:w-[90%] md:w-[70%] lg:w-[50%]">
            <NewTaskForm handleCreateTask={createTask} />
            <HtmlAnimationSection />
          </CardContent>
        </Card>
        {/* end AI-powered Todo List */}
      </div>
    </div>
  );
}

function CreditBalancePanel() {
  const { data: userCredits, isLoading } = useQuery(getUserCredits);

  return (
    <div className="mx-auto mb-6 max-w-4xl rounded-lg border border-primary/20 bg-primary/5 p-4 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-xs">
      <div className="flex items-center gap-2">
        <div className="rounded-full bg-primary/10 p-2 text-primary">
          <Zap className="h-5 w-5 fill-current" />
        </div>
        <div>
          <h4 className="text-sm font-semibold text-foreground">
            AI Credits & Rate Limit (AI 剩余额度)
          </h4>
          <p className="text-xs text-muted-foreground">
            Cost Rules: Prompt Optimize (1⚡), Schedule Gen (2⚡), Animation Gen (3⚡), Video Export (5⚡)
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 bg-background px-3 py-1.5 rounded-md border text-sm font-bold text-primary">
        <span>Balance:</span>
        {isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <span className="text-base font-extrabold">{userCredits?.balance ?? 100} ⚡</span>
        )}
      </div>
    </div>
  );
}

function NewTaskForm({
  handleCreateTask,
}: {
  handleCreateTask: typeof createTask;
}) {
  const [description, setDescription] = useState<string>("");
  const [todaysHours, setTodaysHours] = useState<number>(8);
  const [response, setResponse] = useState<GeneratedSchedule | null>({
    tasks: [
      {
        name: "Respond to emails",
        priority: "high" as TaskPriority,
      },
      {
        name: "Learn WASP",
        priority: "low" as TaskPriority,
      },
      {
        name: "Read a book",
        priority: "medium" as TaskPriority,
      },
    ],
    taskItems: [
      {
        description: "Read introduction and chapter 1",
        time: 0.5,
        taskName: "Read a book",
      },
      {
        description: "Read chapter 2 and take notes",
        time: 0.3,
        taskName: "Read a book",
      },
      {
        description: "Read chapter 3 and summarize key points",
        time: 0.2,
        taskName: "Read a book",
      },
      {
        description: "Check and respond to important emails",
        time: 1,
        taskName: "Respond to emails",
      },
      {
        description: "Organize and prioritize remaining emails",
        time: 0.5,
        taskName: "Respond to emails",
      },
      {
        description: "Draft responses to urgent emails",
        time: 0.5,
        taskName: "Respond to emails",
      },
      {
        description: "Watch tutorial video on WASP",
        time: 0.5,
        taskName: "Learn WASP",
      },
      {
        description: "Complete online quiz on the basics of WASP",
        time: 1.5,
        taskName: "Learn WASP",
      },
      {
        description: "Review quiz answers and clarify doubts",
        time: 1,
        taskName: "Learn WASP",
      },
    ],
  });
  const [isPlanGenerating, setIsPlanGenerating] = useState<boolean>(false);
  const [isOptimizing, setIsOptimizing] = useState<boolean>(false);
  const [optimizedResult, setOptimizedResult] = useState<OptimizedPromptResult | null>(null);
  const [showOptimizationModal, setShowOptimizationModal] = useState<boolean>(false);

  const { data: tasks, isLoading: isTasksLoading } =
    useQuery(getAllTasksByUser);

  const handleOptimizePrompt = async () => {
    if (!description.trim()) return;
    try {
      setIsOptimizing(true);
      const result = await optimizePrompt({ prompt: description });
      if (result) {
        setOptimizedResult(result);
        setShowOptimizationModal(true);
      }
    } catch (err) {
      toast({
        title: "Prompt Optimization Failed",
        description: err instanceof Error ? err.message : "Something went wrong",
        variant: "destructive",
      });
    } finally {
      setIsOptimizing(false);
    }
  };

  const handleApplyOptimizedPrompt = () => {
    if (optimizedResult) {
      setDescription(optimizedResult.optimizedPrompt);
      setShowOptimizationModal(false);
      toast({
        title: "Prompt Updated",
        description: "Optimized prompt has been applied to input box.",
      });
    }
  };

  const handleSubmit = async () => {
    try {
      await handleCreateTask({ description });
      setDescription("");
      setShowOptimizationModal(false);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Something went wrong";
      window.alert("Error: " + message);
    }
  };

  const handleGeneratePlan = async () => {
    try {
      setIsPlanGenerating(true);
      const response = await generateGptResponse({
        hours: todaysHours,
      });
      if (response) {
        setResponse(response);
      }
    } catch (err) {
      const statusCode =
        err && typeof err === "object" && "statusCode" in err
          ? err.statusCode
          : undefined;
      if (statusCode === 402) {
        toast({
          title: "⚠️ You are out of credits!",
          style: {
            minWidth: "400px",
          },
          action: (
            <ToastAction
              altText="Go to pricing page to buy credits/subscription"
              asChild
            >
              <Link to={routes.PricingPageRoute.to}>
                Go to pricing page <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </ToastAction>
          ),
        });
      } else {
        toast({
          title: "Error",
          description:
            err instanceof Error ? err.message : "Something went wrong",
          variant: "destructive",
        });
      }
    } finally {
      setIsPlanGenerating(false);
    }
  };

  return (
    <div className="flex flex-col justify-center gap-10">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <Input
            type="text"
            id="description"
            className="flex-1"
            placeholder="Enter task description or prompt"
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                handleSubmit();
              }
            }}
          />
          <Button
            type="button"
            onClick={handleOptimizePrompt}
            disabled={!description || isOptimizing}
            variant="outline"
            size="default"
            className="gap-1 border-primary/40 text-primary hover:bg-primary/10"
          >
            {isOptimizing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Optimizing...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Optimize Prompt
              </>
            )}
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={!description}
            variant="default"
            size="default"
          >
            Add Task
          </Button>
        </div>

        {showOptimizationModal && optimizedResult && (
          <Card className="border-primary/30 bg-primary/5 mt-4 p-5">
            <CardHeader className="p-0 pb-3">
              <CardTitle className="text-primary flex items-center justify-between text-base font-semibold">
                <span className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5" />
                  Prompt Optimization Comparison (Prompt 优化前后对比)
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  onClick={() => setShowOptimizationModal(false)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 p-0">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Original Prompt */}
                <div className="bg-background rounded-lg border p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      Original Prompt (原始)
                    </span>
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                      Score: {optimizedResult.originalScore}/100
                    </span>
                  </div>
                  <p className="text-sm text-foreground whitespace-pre-wrap">
                    {optimizedResult.originalPrompt}
                  </p>
                </div>

                {/* Optimized Prompt */}
                <div className="bg-background rounded-lg border-2 border-primary/50 p-3 shadow-sm">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-primary uppercase tracking-wider">
                      Optimized Prompt (优化后)
                    </span>
                    <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                      Score: {optimizedResult.optimizedScore}/100
                    </span>
                  </div>
                  <p className="text-sm font-medium text-foreground whitespace-pre-wrap">
                    {optimizedResult.optimizedPrompt}
                  </p>
                </div>
              </div>

              {/* Improvements */}
              {optimizedResult.improvements.length > 0 && (
                <div className="rounded-md bg-muted/40 p-3 text-xs">
                  <span className="font-semibold text-foreground">
                    Improvements Made (优化改进点):
                  </span>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-muted-foreground">
                    {optimizedResult.improvements.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-3 pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowOptimizationModal(false)}
                >
                  Keep Original (保留原始)
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={handleApplyOptimizedPrompt}
                  className="gap-1"
                >
                  <Check className="h-4 w-4" />
                  Use Optimized Prompt (使用优化版本)
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <div className="col-span-full space-y-10">
        {isTasksLoading && (
          <div className="text-muted-foreground">Loading...</div>
        )}
        {tasks! && tasks.length > 0 ? (
          <div className="space-y-4">
            {tasks.map((task: Task) => (
              <Todo
                key={task.id}
                id={task.id}
                isDone={task.isDone}
                description={task.description}
                time={task.time}
              />
            ))}
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <Label
                  htmlFor="time"
                  className="text-muted-foreground text-nowrap text-sm font-semibold"
                >
                  How many hours will you work today?
                </Label>
                <Input
                  type="number"
                  id="time"
                  step={0.5}
                  min={1}
                  max={24}
                  className="min-w-28 text-center"
                  value={todaysHours}
                  onChange={(e) => setTodaysHours(+e.currentTarget.value)}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="text-muted-foreground text-center">
            Add tasks to begin
          </div>
        )}
      </div>

      <Button
        type="button"
        disabled={isPlanGenerating || tasks?.length === 0}
        onClick={() => handleGeneratePlan()}
        variant="default"
        size="default"
        className="w-full"
        data-testid="generate-schedule-button"
      >
        {isPlanGenerating ? (
          <>
            <Loader2 className="mr-2 inline-block animate-spin" />
            Generating...
          </>
        ) : (
          "Generate Schedule"
        )}
      </Button>

      {!!response && (
        <div className="flex flex-col">
          <h3 className="text-foreground mb-4 text-lg font-semibold">
            Today's Schedule
          </h3>
          <Schedule schedule={response} />
        </div>
      )}
    </div>
  );
}

type TodoProps = Pick<Task, "id" | "isDone" | "description" | "time">;

function Todo({ id, isDone, description, time }: TodoProps) {
  const handleCheckboxChange = async (checked: boolean) => {
    await updateTask({
      id,
      isDone: checked,
    });
  };

  const handleTimeChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await updateTask({
      id,
      time: e.currentTarget.value,
    });
  };

  const handleDeleteClick = async () => {
    await deleteTask({ id });
  };

  return (
    <Card className="p-4">
      <div className="flex w-full items-center justify-between">
        <div className="flex w-full items-center justify-between gap-5">
          <div className="flex items-center gap-3">
            <Checkbox
              checked={isDone}
              onCheckedChange={handleCheckboxChange}
              className="data-[state=checked]:bg-primary data-[state=checked]:border-primary"
            />
            <span
              className={cn("text-foreground", {
                "text-muted-foreground line-through": isDone,
              })}
            >
              {description}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Input
              id="time"
              type="number"
              min={0.5}
              step={0.5}
              className={cn("w-18 h-8 text-center text-xs", {
                "pointer-events-none opacity-50": isDone,
              })}
              value={time}
              onChange={handleTimeChange}
            />
            <span
              className={cn("text-muted-foreground text-xs italic", {
                "text-muted-foreground": isDone,
              })}
            >
              hrs
            </span>
          </div>
        </div>
        <div className="w-15 flex items-center justify-end">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleDeleteClick}
            title="Remove task"
            className="text-destructive hover:text-destructive/80 h-auto p-1"
          >
            <Trash2 size="20" />
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Schedule({ schedule }: { schedule: GeneratedSchedule }) {
  return (
    <div className="flex flex-col gap-6 py-6" data-testid="schedule">
      <div className="space-y-4">
        {schedule.tasks ? (
          schedule.tasks
            .map((task) => (
              <TaskCard
                key={task.name}
                task={task}
                taskItems={schedule.taskItems}
              />
            ))
            .sort((a, b) => {
              const priorityOrder: TaskPriority[] = ["low", "medium", "high"];
              if (a.props.task.priority && b.props.task.priority) {
                return (
                  priorityOrder.indexOf(b.props.task.priority) -
                  priorityOrder.indexOf(a.props.task.priority)
                );
              } else {
                return 0;
              }
            })
        ) : (
          <div className="text-muted-foreground text-center">
            OpenAI didn't return any Tasks. Try again.
          </div>
        )}
      </div>
    </div>
  );
}

function TaskCard({
  task,
  taskItems,
}: {
  task: ScheduleTask;
  taskItems: TaskItem[];
}) {
  const taskPriorityToColorMap: Record<TaskPriority, string> = {
    high: "bg-destructive/10 border-destructive/20 text-red-500",
    medium: "bg-warning/10 border-warning/20 text-warning",
    low: "bg-success/10 border-success/20 text-success",
  };

  return (
    <Card className={cn("border-2", taskPriorityToColorMap[task.priority])}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between text-base">
          <span>{task.name}</span>
          <span className="text-xs font-medium italic">
            {" "}
            {task.priority} priority
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {taskItems ? (
          <ul className="space-y-2">
            {taskItems.map((taskItem) => {
              if (taskItem.taskName === task.name) {
                return (
                  <TaskCardItem key={taskItem.description} {...taskItem} />
                );
              }
              return null;
            })}
          </ul>
        ) : (
          <div className="text-muted-foreground text-center">
            OpenAI didn't return any Task Items. Try again.
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function TaskCardItem({ description, time }: TaskItem) {
  const [isDone, setIsDone] = useState<boolean>(false);

  const formattedTime = useMemo(() => {
    if (time === 0) return "0min";
    const hours = Math.floor(time);
    const minutes = Math.round((time - hours) * 60);

    const parts: string[] = [];
    if (hours > 0) parts.push(`${hours}hr`);
    if (minutes > 0) parts.push(`${minutes}min`);

    return parts.join(" ");
  }, [time]);

  const handleCheckedChange = (checked: boolean | "indeterminate") => {
    setIsDone(checked === true);
  };

  return (
    <li className="flex items-center justify-between gap-4 rounded-md p-2">
      <div className="flex flex-1 items-center gap-3">
        <Checkbox
          checked={isDone}
          onCheckedChange={handleCheckedChange}
          className="data-[state=checked]:bg-primary data-[state=checked]:border-primary"
        />
        <span
          className={cn("text-sm leading-tight", {
            "text-muted-foreground line-through opacity-50": isDone,
          })}
        >
          {description}
        </span>
      </div>
      <span
        className={cn("text-muted-foreground text-sm", {
          "line-through opacity-50": isDone,
        })}
      >
        {formattedTime}
      </span>
    </li>
  );
}

function HtmlAnimationSection() {
  const [animPrompt, setAnimPrompt] = useState<string>("");
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [currentAnimation, setCurrentAnimation] = useState<{
    id: string;
    title: string;
    description: string;
    htmlContent: string;
  } | null>(null);

  const handleGenerateAnimation = async () => {
    if (!animPrompt.trim()) return;
    try {
      setIsGenerating(true);
      const animation = await generateHtmlAnimation({ prompt: animPrompt });
      if (animation) {
        setCurrentAnimation(animation);
        toast({
          title: "Animation Generated",
          description: `Successfully generated "${animation.title}"`,
        });
      }
    } catch (err) {
      toast({
        title: "Generation Failed",
        description: err instanceof Error ? err.message : "Something went wrong",
        variant: "destructive",
      });
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="border-t border-border pt-8 mt-8 space-y-6">
      <div className="flex items-center gap-2">
        <Film className="h-5 w-5 text-primary" />
        <h3 className="text-lg font-semibold text-foreground">
          AI HTML Animation Generator (AI HTML 动画生成)
        </h3>
      </div>
      <p className="text-sm text-muted-foreground">
        Enter a prompt to generate a standalone HTML/CSS/JS animation with live iframe preview.
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Input
          type="text"
          placeholder="Describe animation (e.g. 'bouncing colorful spheres')"
          value={animPrompt}
          onChange={(e) => setAnimPrompt(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              handleGenerateAnimation();
            }
          }}
          className="flex-1"
        />
        <Button
          type="button"
          onClick={handleGenerateAnimation}
          disabled={!animPrompt.trim() || isGenerating}
          variant="default"
          className="gap-1 text-nowrap"
        >
          {isGenerating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Generating Animation...
            </>
          ) : (
            <>
              <Play className="h-4 w-4 fill-current" />
              Generate HTML Animation
            </>
          )}
        </Button>
      </div>

      {currentAnimation && (
        <Card className="bg-background border-primary/40 mt-6 p-4 space-y-3">
          <CardHeader className="p-0 pb-2">
            <CardTitle className="text-primary text-base font-semibold">
              {currentAnimation.title}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {currentAnimation.description}
            </p>
          </CardHeader>
          <CardContent className="p-0">
            <iframe
              srcDoc={currentAnimation.htmlContent}
              title={currentAnimation.title}
              sandbox="allow-scripts"
              className="w-full h-80 rounded-md border border-muted bg-white shadow-inner"
            />
            <VideoTaskControl animationId={currentAnimation.id} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function VideoTaskControl({ animationId }: { animationId: string }) {
  const [isStarting, setIsStarting] = useState(false);
  const [videoTask, setVideoTask] = useState<{
    id: string;
    status: string;
    videoUrl?: string | null;
    errorReason?: string | null;
    retryCount: number;
  } | null>(null);

  const handleStartConversion = async () => {
    try {
      setIsStarting(true);
      const task = await convertAnimationToVideo({ animationId });
      setVideoTask(task);
      toast({
        title: "Video Export Started",
        description: "Task submitted. Converting HTML animation to MP4...",
      });
    } catch (err) {
      toast({
        title: "Export Failed",
        description: err instanceof Error ? err.message : "Failed to start video conversion",
        variant: "destructive",
      });
    } finally {
      setIsStarting(false);
    }
  };

  const handleRetryConversion = async () => {
    if (!videoTask) return;
    try {
      setIsStarting(true);
      const task = await retryVideoConversion({ videoTaskId: videoTask.id });
      setVideoTask(task);
      toast({
        title: "Retry Initiated",
        description: `Retrying conversion (Attempt ${task.retryCount + 1}/3)...`,
      });
    } catch (err) {
      toast({
        title: "Retry Failed",
        description: err instanceof Error ? err.message : "Failed to retry conversion",
        variant: "destructive",
      });
    } finally {
      setIsStarting(false);
    }
  };

  useEffect(() => {
    if (!videoTask || (videoTask.status !== "PENDING" && videoTask.status !== "PROCESSING")) {
      return;
    }
    const timer = setInterval(async () => {
      try {
        const latest = await getVideoTaskStatus({ animationId });
        if (latest) {
          setVideoTask(latest);
        }
      } catch (err) {
        console.error("Status poll error:", err);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [videoTask?.status, animationId]);

  return (
    <div className="border-t border-border/60 pt-3 mt-3 flex flex-wrap items-center justify-between gap-3">
      {!videoTask ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleStartConversion}
          disabled={isStarting}
          className="gap-1.5 text-xs"
        >
          {isStarting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Video className="h-3.5 w-3.5 text-primary" />
          )}
          Export to MP4 Video (导出 MP4 视频)
        </Button>
      ) : (
        <div className="flex flex-wrap items-center gap-3 w-full justify-between">
          <div className="flex items-center gap-2 text-xs font-medium">
            <span className="text-muted-foreground">Video Export Status:</span>
            {videoTask.status === "PENDING" && (
              <span className="rounded bg-amber-100 px-2 py-0.5 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> PENDING (排队中)
              </span>
            )}
            {videoTask.status === "PROCESSING" && (
              <span className="rounded bg-blue-100 px-2 py-0.5 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300 flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> PROCESSING (转换中...)
              </span>
            )}
            {videoTask.status === "COMPLETED" && (
              <span className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 flex items-center gap-1">
                <Check className="h-3 w-3" /> COMPLETED (已完成)
              </span>
            )}
            {videoTask.status === "FAILED" && (
              <span className="rounded bg-rose-100 px-2 py-0.5 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300">
                FAILED ({videoTask.errorReason || "转换失败"})
              </span>
            )}
          </div>

          {videoTask.status === "COMPLETED" && videoTask.videoUrl && (
            <Button asChild variant="default" size="sm" className="gap-1 text-xs">
              <a href={videoTask.videoUrl} download target="_blank" rel="noreferrer">
                <Download className="h-3.5 w-3.5" />
                Download MP4 (下载 MP4 视频)
              </a>
            </Button>
          )}

          {videoTask.status === "FAILED" && (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={handleRetryConversion}
              disabled={isStarting || videoTask.retryCount >= 3}
              className="gap-1 text-xs"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", isStarting && "animate-spin")} />
              {videoTask.retryCount >= 3
                ? "Retry Limit Reached (已达重试上限)"
                : `Retry (${videoTask.retryCount}/3)`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
