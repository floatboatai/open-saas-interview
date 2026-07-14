export const ANIMATION_CONTROL_CHANNEL = "ai-animation-control-v1";

export const ANIMATION_RUNTIME_SCRIPT = String.raw`
(() => {
  const CHANNEL = "ai-animation-control-v1";
  const instances = new Set();
  const originalAnime = window.anime;

  if (typeof originalAnime === "function") {
    const wrappedAnime = (...args) => {
      const instance = originalAnime(...args);
      instances.add(instance);
      return instance;
    };
    Object.assign(wrappedAnime, originalAnime);
    if (typeof originalAnime.timeline === "function") {
      wrappedAnime.timeline = (...args) => {
        const instance = originalAnime.timeline(...args);
        instances.add(instance);
        return instance;
      };
    }
    window.anime = wrappedAnime;
  }

  const cssAnimations = () => Array.from(document.getAnimations());
  const state = { currentTime: 0, playing: true };
  const invoke = (method, value) => {
    cssAnimations().forEach((animation) => {
      try {
        if (method === "seek") animation.currentTime = value;
        else animation[method]?.();
      } catch (_) {}
    });
    instances.forEach((animation) => {
      try {
        if (method === "seek") animation.seek(value);
        else animation[method]?.();
      } catch (_) {}
    });
  };

  const controller = {
    play() { state.playing = true; invoke("play"); },
    pause() { state.playing = false; invoke("pause"); },
    resume() { state.playing = true; invoke("play"); },
    seek(ms) {
      state.currentTime = Math.max(0, Number(ms) || 0);
      invoke("seek", state.currentTime);
    },
    restart() { this.seek(0); this.play(); },
    getState() { return { ...state }; }
  };
  window.__animationController = controller;

  const notify = () => parent.postMessage({
    channel: CHANNEL,
    type: "STATE",
    state: controller.getState()
  }, "*");

  addEventListener("message", (event) => {
    if (event.source !== parent || !event.data || event.data.channel !== CHANNEL) return;
    const { command, value } = event.data;
    if (command === "PLAY") controller.play();
    else if (command === "PAUSE") controller.pause();
    else if (command === "RESUME") controller.resume();
    else if (command === "SEEK") controller.seek(value);
    else if (command === "RESTART") controller.restart();
    else if (command !== "GET_STATE") return;
    notify();
  });

  addEventListener("DOMContentLoaded", () => {
    requestAnimationFrame(() => {
      parent.postMessage({ channel: CHANNEL, type: "READY" }, "*");
      notify();
    });
  });
})();`;

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "media-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

function escapeInlineScript(source: string) {
  return source.replace(/<\/script/gi, "<\\/script");
}

export function buildAnimationDocument({
  html,
  animeSource,
}: {
  html: string;
  animeSource: string;
}) {
  const headInjection = `<meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="referrer" content="no-referrer"><script>${escapeInlineScript(animeSource)}</script><script>${escapeInlineScript(ANIMATION_RUNTIME_SCRIPT)}</script>`;
  if (/<head(?:\s|>)/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${headInjection}`);
  }
  return html.replace(
    /<html([^>]*)>/i,
    `<html$1><head>${headInjection}</head>`,
  );
}
