import { readFileSync } from "node:fs";

type AliyunCredentials = {
  apiKey: string;
  baseUrl: string;
};

function decodeCsvValue(value: string) {
  const trimmed = value.trim().replace(/\r$/, "");
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed;
}

export function parseAliyunConfigCsv(csv: string): AliyunCredentials {
  const values = new Map<string, string>();
  for (const line of csv.replace(/^\uFEFF/, "").split("\n")) {
    const separator = line.indexOf(",");
    if (separator < 1) continue;
    values.set(
      decodeCsvValue(line.slice(0, separator)),
      decodeCsvValue(line.slice(separator + 1)),
    );
  }

  const apiKey = values.get("apiKey") ?? "";
  const baseUrl = values.get("openAiCompatible") ?? "";
  if (!apiKey.startsWith("sk-") || apiKey.length < 20) {
    throw new Error("Alibaba Cloud CSV contains an invalid apiKey");
  }
  const endpoint = new URL(baseUrl);
  if (
    endpoint.protocol !== "https:" ||
    !endpoint.hostname.endsWith(".aliyuncs.com")
  ) {
    throw new Error(
      "Alibaba Cloud CSV contains an invalid compatible endpoint",
    );
  }
  return { apiKey, baseUrl: baseUrl.replace(/\/$/, "") };
}

export function resolveAliyunCredentials({
  apiKey,
  baseUrl,
  csvPath,
}: {
  apiKey: string;
  baseUrl: string;
  csvPath: string;
}): AliyunCredentials {
  if (csvPath.trim()) {
    return parseAliyunConfigCsv(readFileSync(csvPath, "utf8"));
  }
  return { apiKey, baseUrl };
}
