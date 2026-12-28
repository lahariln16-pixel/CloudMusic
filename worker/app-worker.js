import apiWorker from "./worker.js";
import d1MusicWorker from "./d1-music.js";

const API_PATHS = new Set([
  "/videos",
  "/gallery",
  "/audius/search",
  "/audius/trending",
  "/audius/stream"
]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // The personal music library (including /list) is backed only by D1.
    if (url.pathname === "/list" || url.pathname.startsWith("/music/")) {
      return d1MusicWorker.fetch(request, env, ctx);
    }

    const isLegacyMediaStream = url.pathname === "/" && url.searchParams.has("id");
    if (API_PATHS.has(url.pathname) || isLegacyMediaStream) {
      return apiWorker.fetch(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  }
};