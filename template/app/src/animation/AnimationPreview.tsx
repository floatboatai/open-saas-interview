import animeSource from "animejs/lib/anime.min.js?raw";
import { Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../client/components/ui/button";
import { ANIMATION_CONTROL_CHANNEL, buildAnimationDocument } from "./runtime";

type Command = "PLAY" | "PAUSE" | "RESUME" | "RESTART" | "GET_STATE";

export function AnimationPreview({
  html,
  title,
}: {
  html: string;
  title: string;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(true);
  const srcDoc = useMemo(
    () => buildAnimationDocument({ html, animeSource }),
    [html],
  );

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const resize = () => setScale(element.clientWidth / 1920);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.source !== iframeRef.current?.contentWindow ||
        event.data?.channel !== ANIMATION_CONTROL_CHANNEL
      ) {
        return;
      }
      if (event.data.type === "READY") setReady(true);
      if (event.data.type === "STATE") {
        setPlaying(Boolean(event.data.state?.playing));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  function send(command: Command) {
    iframeRef.current?.contentWindow?.postMessage(
      { channel: ANIMATION_CONTROL_CHANNEL, command },
      "*",
    );
  }

  return (
    <div className="space-y-4">
      <div
        ref={containerRef}
        className="bg-muted relative aspect-video w-full overflow-hidden rounded-xl border shadow-inner"
      >
        <iframe
          ref={iframeRef}
          title={`${title} preview`}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
          onLoad={() => send("GET_STATE")}
          className="absolute border-0"
          style={{
            width: 1920,
            height: 1080,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        />
        {!ready && (
          <div className="bg-background/80 absolute inset-0 grid place-items-center backdrop-blur-sm">
            <span className="text-muted-foreground text-sm">
              Preparing secure preview…
            </span>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!ready}
          onClick={() => send(playing ? "PAUSE" : "RESUME")}
        >
          {playing ? (
            <Pause className="mr-2 size-4" />
          ) : (
            <Play className="mr-2 size-4" />
          )}
          {playing ? "Pause" : "Continue"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!ready}
          onClick={() => send("RESTART")}
        >
          <RotateCcw className="mr-2 size-4" />
          Replay
        </Button>
        <span className="text-muted-foreground ml-auto text-xs">
          Sandboxed preview · no network access
        </span>
      </div>
    </div>
  );
}
