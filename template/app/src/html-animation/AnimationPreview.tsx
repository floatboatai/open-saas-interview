import { ANIMATION_IFRAME_SANDBOX } from "./htmlSecurity";

export function AnimationPreview({ htmlContent }: { htmlContent: string }) {
  return (
    <iframe
      title="HTML animation preview"
      sandbox={ANIMATION_IFRAME_SANDBOX}
      srcDoc={htmlContent}
      className="border-border bg-background h-72 w-full rounded-md border"
    />
  );
}
