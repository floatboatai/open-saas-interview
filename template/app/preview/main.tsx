import React from "react";
import ReactDOM from "react-dom/client";
import { Toaster } from "../src/client/components/ui/toaster";
import { VideoRenderPage } from "../src/video-render/VideoRenderPage";

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("[Studio Preview Error]", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center p-6 text-center">
          <div className="border-destructive/30 bg-destructive/10 max-w-lg rounded-lg border p-6">
            <h2 className="text-destructive text-lg font-bold">
              Preview Component Exception
            </h2>
            <p className="text-muted-foreground mt-2 font-mono text-xs">
              {this.state.error?.message}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="bg-primary text-primary-foreground mt-4 rounded-md px-4 py-2 text-xs font-semibold"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppPreview() {
  return (
    <ErrorBoundary>
      <div className="bg-background text-foreground min-h-screen">
        {/* Minimal Header */}
        <header className="border-border/40 bg-background/80 sticky top-0 z-50 border-b backdrop-blur">
          <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3">
              <div className="bg-primary text-primary-foreground flex h-8 w-8 items-center justify-center rounded-lg font-bold">
                FB
              </div>
              <span className="text-foreground font-semibold tracking-tight">
                Floatboat Open SaaS
              </span>
              <span className="bg-primary/10 text-primary rounded-md px-2 py-0.5 text-xs font-medium">
                Studio Interactive Preview
              </span>
            </div>
            <div className="text-muted-foreground text-xs">
              Local Live Interactive Mode
            </div>
          </div>
        </header>

        {/* Main Studio Page */}
        <main>
          <VideoRenderPage />
        </main>

        <Toaster />
      </div>
    </ErrorBoundary>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppPreview />
  </React.StrictMode>,
);
