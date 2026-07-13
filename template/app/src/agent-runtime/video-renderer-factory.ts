import ffmpegStatic from "ffmpeg-static";
import { getAgentRuntimeConfig } from "./config";
import {
  FakeVideoRenderer,
  PlaywrightFfmpegVideoRenderer,
  type VideoRenderer,
} from "./video-renderer";

/** Creates the server-configured renderer while keeping Fake mode explicit in CI. */
export function createConfiguredVideoRenderer(): VideoRenderer {
  const config = getAgentRuntimeConfig();
  return config.videoRendererMode === "fake"
    ? new FakeVideoRenderer()
    : new PlaywrightFfmpegVideoRenderer(
        config.videoFfmpegPath ?? ffmpegStatic ?? "ffmpeg",
        config.videoMaxOutputBytes,
      );
}
