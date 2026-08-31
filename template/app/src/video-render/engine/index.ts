import { HeadlessPuppeteerEngine } from "./puppeteerEngine";
import { SimulatedFastEngine } from "./simulatedEngine";
import type { IVideoRenderEngine } from "./types";

export * from "./puppeteerEngine";
export * from "./simulatedEngine";
export * from "./types";

let currentEngine: IVideoRenderEngine = new SimulatedFastEngine();

export function getDefaultRenderEngine(): IVideoRenderEngine {
  return currentEngine;
}

export function setRenderEngine(engine: IVideoRenderEngine): void {
  currentEngine = engine;
}

export function createRenderEngine(
  type: "simulated" | "puppeteer" = "simulated",
): IVideoRenderEngine {
  if (type === "puppeteer") {
    return new HeadlessPuppeteerEngine();
  }
  return new SimulatedFastEngine();
}
