import type { GeneratedArtifact } from "./contract";

export function createTestArtifact(
  overrides: Partial<GeneratedArtifact> = {},
): GeneratedArtifact {
  return {
    optimizedPrompt:
      "Create a six-second 16:9 marketing animation with one clear product outcome and call to action.",
    title: "Test marketing animation",
    summary: "A fixed-canvas motion scene for the animation studio test suite.",
    motionBrief: {
      goal: "Validate generated animation artifacts.",
      audience: "Engineers and reviewers",
      visualMetaphor: "A claim moves through proof into action.",
      sceneTimeline: [
        "Open with the product claim.",
        "Reveal two supporting proof points.",
        "Close with the call to action.",
      ],
      colorPalette: ["#172554", "#0ea5e9"],
      typographyNotes: "Use a high-contrast display hierarchy.",
    },
    bodyHtml:
      '<section class="scene"><h1>Test marketing animation</h1><p>Fixed canvas scene</p></section>',
    css: `.scene{width:100%;height:100%;background:#f8fafc}.scene h1{color:#172554}`,
    javascript: "(function(){document.title=document.title;})();",
    accessibilityNotes:
      "The scene has a text alternative and reduced-motion support.",
    ...overrides,
  };
}
