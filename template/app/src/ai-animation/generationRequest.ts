import { api, handleApiError } from "wasp/client/api";
import { deserialize, serialize } from "wasp/core/serialization";
import { GENERATION_TIMEOUT_MS } from "./constants";

/**
 * Calls the `generateHtmlAnimation` operation endpoint directly through
 * Wasp's public `api` (ky) client instead of the generated operation wrapper.
 *
 * The wrapper inherits ky's 10-second default timeout and accepts no
 * per-request options, so long LLM generations get aborted client-side while
 * the server still finishes, stores the record and charges a credit the user
 * never sees. The payload and response handling below mirror the wrapper's
 * transport (superjson serialize/deserialize, `handleApiError`), with only the
 * timeout raised to GENERATION_TIMEOUT_MS.
 */
export async function requestAnimationGeneration(args: {
  prompt: string;
}): Promise<string> {
  try {
    const json = await api
      .post("/operations/generate-html-animation", {
        json: serialize(args),
        timeout: GENERATION_TIMEOUT_MS,
      })
      .json();
    return deserialize(json as never) as string;
  } catch (error) {
    throw handleApiError(error);
  }
}
