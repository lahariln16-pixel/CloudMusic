import apiWorker from "./worker.js";

const API_PATHS = new Set([
  "/list",
  "/videos",
  "/gallery",
  "/audius/search",
  "/audius/trending",
  "/audius/stream"
]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const isDriveStream = url.pathname === "/" && url.searchParams.has("id");
    const isApiRequest = API_PATHS.has(url.pathname) || isDriveStream;

    if (isApiRequest) {
      return apiWorker.fetch(request, env, ctx);
    }

    // All other requests are served by Workers Static Assets.
    return env.ASSETS.fetch(request);
  }
};
