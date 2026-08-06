import { Buffer } from "node:buffer";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { URL } from "node:url";

const port = Number(process.env.FAKE_OPENAI_PORT ?? 4010);
let mode = "success";
let dispatchCount = 0;

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host}`);

  if (request.method === "POST" && url.pathname === "/__control/reset") {
    mode = "success";
    dispatchCount = 0;
    return json(response, 200, { mode, dispatchCount });
  }
  if (request.method === "POST" && url.pathname === "/__control/mode") {
    const body = await readJson(request);
    if (!isMode(body?.mode)) {
      return json(response, 400, { error: "unsupported mode" });
    }
    mode = body.mode;
    return json(response, 200, { mode, dispatchCount });
  }
  if (request.method === "GET" && url.pathname === "/__control/stats") {
    return json(response, 200, { mode, dispatchCount });
  }
  if (request.method !== "POST" || url.pathname !== "/v1/chat/completions") {
    return json(response, 404, { error: "not found" });
  }

  dispatchCount += 1;
  await readJson(request);

  if (mode === "disconnect") {
    request.socket.destroy();
    return;
  }
  if (mode === "rejected") {
    return json(
      response,
      429,
      {
        error: {
          message: "deterministic provider rejection",
          type: "rate_limit_error",
          code: "fake_rate_limit",
        },
      },
      { "x-request-id": `fake-rejected-${dispatchCount}` },
    );
  }
  if (mode === "invalid") {
    return json(
      response,
      200,
      completion({ finishReason: "stop", toolArguments: undefined }),
      { "x-request-id": `fake-invalid-${dispatchCount}` },
    );
  }
  if (mode === "delayed") {
    await delay(2_000);
  }

  return json(
    response,
    200,
    completion({
      finishReason: "tool_calls",
      toolArguments: JSON.stringify({
        tasks: [{ name: "Deterministic E2E task", priority: "high" }],
        taskItems: [
          {
            description: "Generated without a real Provider account",
            time: 1,
            taskName: "Deterministic E2E task",
          },
        ],
      }),
    }),
    { "x-request-id": `fake-success-${dispatchCount}` },
  );
});

server.listen(port, "0.0.0.0", () => {
  process.stdout.write(`fake OpenAI listening on ${port}\n`);
});

function completion({ finishReason, toolArguments }) {
  return {
    id: `chatcmpl-fake-${dispatchCount}`,
    object: "chat.completion",
    created: 0,
    model: "fake-openai-e2e",
    choices: [
      {
        index: 0,
        finish_reason: finishReason,
        message: {
          role: "assistant",
          content: null,
          ...(toolArguments === undefined
            ? {}
            : {
                tool_calls: [
                  {
                    id: `call-fake-${dispatchCount}`,
                    type: "function",
                    function: {
                      name: "parseTodaysSchedule",
                      arguments: toolArguments,
                    },
                  },
                ],
              }),
        },
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  };
}

function isMode(value) {
  return ["success", "rejected", "invalid", "disconnect", "delayed"].includes(
    value,
  );
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function json(response, status, body, headers = {}) {
  response.writeHead(status, {
    "content-type": "application/json",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

function shutdown() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
