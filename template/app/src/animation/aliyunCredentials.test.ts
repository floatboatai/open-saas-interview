import { describe, expect, it } from "vitest";
import { parseAliyunConfigCsv } from "./aliyunCredentials";

describe("Alibaba Cloud credential CSV", () => {
  it("reads the API key and workspace-compatible endpoint", () => {
    const credentials = parseAliyunConfigCsv(`id,6136974
apiKey,sk-${"a".repeat(40)}
openAiCompatible,https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1
workspaceName,default`);

    expect(credentials.apiKey).toHaveLength(43);
    expect(credentials.baseUrl).toContain("cn-beijing.maas.aliyuncs.com");
  });

  it("rejects non-Alibaba endpoints", () => {
    expect(() =>
      parseAliyunConfigCsv(`apiKey,sk-${"a".repeat(40)}
openAiCompatible,https://example.com/v1`),
    ).toThrow(/invalid compatible endpoint/);
  });
});
