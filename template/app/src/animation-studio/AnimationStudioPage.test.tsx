import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { getAnimationStudioData } from "wasp/client/operations";
import { mockServer, renderInContext } from "wasp/client/test";
import { AnimationStudioPage } from "./AnimationStudioPage";
import type { AnimationExportDTO, AnimationStudioData } from "./types";

const { mockQuery: mockStudioQuery } = mockServer();

describe("AnimationStudioPage", () => {
  it("starts empty and renders a selected asset in a sandboxed preview", async () => {
    mockStudioQuery(getAnimationStudioData, createStudioData());
    renderInContext(<AnimationStudioPage />);

    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(
      screen.getByRole("button", { name: "生成动画" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("输入营销意图，生成第一条动画"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /资产库/ })[0]);
    expect(
      await screen.findByRole("heading", { name: /Test marketing animation/ }),
    ).toBeInTheDocument();
    fireEvent.click(document.querySelector(".arow") as HTMLElement);

    const preview = await screen.findByTitle(
      "Test marketing animation preview",
    );
    expect(preview).toHaveAttribute("sandbox", "allow-scripts");
    expect(
      screen.queryByRole("button", { name: /下载 HTML|查看代码/ }),
    ).not.toBeInTheDocument();
    expect(preview).not.toHaveAttribute("allow-same-origin");

    fireEvent.click(screen.getAllByRole("button", { name: "工作台" })[0]);
    expect(
      screen.getByText("输入营销意图，生成第一条动画"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTitle("Test marketing animation preview"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "生成动画" }),
    ).toBeInTheDocument();
  });

  it("matches the review-mode header and prompt behavior", async () => {
    mockStudioQuery(getAnimationStudioData, createStudioData());
    renderInContext(<AnimationStudioPage />);

    expect(screen.getAllByRole("button", { name: "工作台" })[0]).toHaveClass(
      "nav-it",
      "is-on",
    );
    expect(screen.getByRole("button", { name: "16:9" })).toHaveClass(
      "seg-it",
      "is-on",
    );
    expect(screen.getByRole("button", { name: "标注" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "演示状态" })).toBeEnabled();
    expect(screen.getByText("高保真原型 v0.9 · 评审用")).toBeInTheDocument();
    expect(
      screen.getByText(/生成 \/ 导出 \/ 额度均为交互演示/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "演示状态" }));
    expect(
      screen.getByRole("heading", { name: /演示状态 · 评审辅助/ }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "生产状态（真实服务）" }),
    );
    expect(screen.getByText("生产模式 · 方案 C")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "演示状态" }));
    fireEvent.click(screen.getByRole("button", { name: "默认演示数据" }));
    expect(screen.getByText("高保真原型 v0.9 · 评审用")).toBeInTheDocument();

    const quotaNote = screen.getByText(
      (_, element) => element?.classList.contains("quota-note") ?? false,
    );
    await waitFor(() =>
      expect(quotaNote).toHaveTextContent("今日剩余 3 / 20 次 · 每日 0 点重置"),
    );

    const promptField = screen.getByRole("textbox") as HTMLTextAreaElement;
    const rawPrompt = "为官网 Hero 生成专业、可信、强调自动化的宣传动画";
    fireEvent.change(promptField, { target: { value: rawPrompt } });
    fireEvent.click(screen.getByRole("button", { name: "AI 优化" }));
    expect(promptField.value).toMatch(/^「电商大促」主视觉：/);
    expect(screen.getByText("Prompt 优化对比")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "使用原始" }));
    expect(promptField.value).toBe(rawPrompt);
    fireEvent.click(screen.getByRole("button", { name: "使用优化后" }));
    expect(promptField.value).toMatch(/^「电商大促」主视觉：/);
  });

  it("renders queue counts, references, errors, and visible thumbnails", async () => {
    const data = createStudioData();
    data.exports = [
      createExport("export-0001", "RENDERING", 90, null),
      createExport(
        "export-0002",
        "FAILED",
        95,
        "Client network socket disconnected",
      ),
    ];
    mockStudioQuery(getAnimationStudioData, data);
    renderInContext(<AnimationStudioPage />);

    fireEvent.click(screen.getAllByRole("button", { name: /导出队列/ })[0]);
    expect(await screen.findByText("T-0001")).toBeInTheDocument();
    expect(screen.getByText("T-0002")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /全部\s*2/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /进行中\s*1/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /失败\s*1/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "× 清除已结束" }),
    ).toBeInTheDocument();
    expect(screen.getByText("EXPORT_NETWORK_ERROR")).toBeInTheDocument();
    expect(
      screen.getByText(/导出服务网络连接中断，产物未上传/),
    ).toBeInTheDocument();

    const thumbnails = document.querySelectorAll(".tthumb .scene-holder");
    expect(thumbnails).toHaveLength(2);
    expect(thumbnails[0]).toHaveAttribute("sandbox", "allow-scripts");
  });
});

function createExport(
  id: string,
  status: AnimationExportDTO["status"],
  progress: number,
  errorMessage: string | null,
): AnimationExportDTO {
  const now = new Date("2026-01-01T00:00:00.000Z");
  return {
    id,
    createdAt: now,
    updatedAt: now,
    animationId: "test-animation",
    format: "MP4",
    resolution: "STANDARD",
    width: 1920,
    height: 1080,
    fps: 30,
    loops: 2,
    status,
    stage: status,
    progress,
    errorMessage,
    outputS3Key: null,
    fileSizeBytes: null,
    startedAt: now,
    completedAt: status === "RENDERING" ? null : now,
    creditReserved: true,
    creditRefunded: false,
    retryOfId: null,
  };
}

function createStudioData(): AnimationStudioData {
  const now = new Date("2026-01-01T00:00:00.000Z");
  return {
    user: {
      username: "林reviewer",
      email: "reviewer@example.com",
      credits: 3,
      isSubscribed: false,
      dailyAttemptsRemaining: 20,
    },
    animations: [
      {
        id: "test-animation",
        createdAt: now,
        updatedAt: now,
        originalPrompt:
          "Promote an AI workflow that turns prompts into HTML motion.",
        optimizedPrompt:
          "Create a six-second 16:9 animation that shows prompts becoming HTML motion.",
        motionBrief: {
          goal: "Show prompt to motion value.",
          audience: "Growth engineers",
          visualMetaphor: "A prompt becomes a measurable scene.",
          sceneTimeline: [
            "Open with the prompt.",
            "Reveal the scene.",
            "Close with download.",
          ],
          colorPalette: ["#172554", "#0ea5e9"],
          typographyNotes: "Use high contrast display type.",
        },
        title: "Test marketing animation",
        summary: "A fixed-canvas motion scene for tests.",
        category: "ecom",
        aspectRatio: "16:9",
        durationSeconds: 6,
        loop: true,
        width: 1280,
        height: 720,
        documentHtml: `<!doctype html><html><head><meta charset="utf-8"><style>html,body{width:100%;height:100%;margin:0}.scene{width:100%;height:100%;background:#e2e8f0;display:grid;place-items:center}</style></head><body><section class="scene"><h1>Test</h1></section></body></html>`,
        accessibilityNotes: "Text alternative available.",
        modelProvider: "mock",
        modelName: "deterministic-animation-fixture",
        promptTokens: 0,
        completionTokens: 0,
        status: "SUCCEEDED",
        requestKey: "test-request",
        creditReserved: true,
        creditRefunded: false,
        error: null,
      },
    ],
    exports: [],
  };
}
