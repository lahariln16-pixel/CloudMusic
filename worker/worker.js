const MUSIC_FOLDER_ID = "1lCplFe3QucFKChEX8hXTz9lcfZM3pfkA";
const VIDEO_FOLDER_ID = "1Dsk4udZgNny-ZsROcLrIsGOoWSG9NmJa";
const GALLERY_FOLDER_ID = "1fC5zqm6oENDHbG-emZ-JtCAFyyTSzqrj";

const ALLOWED_ORIGIN = "*";

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type, Authorization",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges"
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders()
    }
  });
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\\u0026/gi, "&")
    .replace(/\\\//g, "/")
    .replace(/\\x26/gi, "&")
    .trim();
}

async function listDriveFiles(folderId, extensions) {
  const folderUrl = `https://drive.google.com/drive/folders/${folderId}?usp=sharing`;
  const response = await fetch(folderUrl, {
    headers: {
      "Accept": "text/html,application/xhtml+xml",
      "User-Agent": "Mozilla/5.0 (compatible; CloudMusic/1.0)"
    },
    redirect: "follow"
  });

  if (!response.ok) {
    throw new Error(`Google Drive returned HTTP ${response.status} while listing folder files.`);
  }

  const html = await response.text();
  if (!html || /accounts\.google\.com\/ServiceLogin|Sign in - Google Accounts/i.test(html)) {
    throw new Error("The Google Drive folder is private or requires sign-in. Set the folder to 'Anyone with the link' can view.");
  }
  if (!/drive\.google\.com|googleusercontent\.com/i.test(response.url)) {
    throw new Error("Google Drive redirected to an unexpected page.");
  }

  const extensionPattern = extensions.map(ext => ext.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const filenamePattern = new RegExp(
    `(?:data-tooltip|aria-label|title|name)=[\\\"']([^\\\"']+\\.(?:${extensionPattern}))(?:\\s+[^\\\"']*)?[\\\"']|([A-Za-z0-9 _.,()\\[\\]{}!@#$%^&+=~-]+\\.(?:${extensionPattern}))(?:\\\\u0026|&|\\s|<|>|\\\\")`,
    "gi"
  );

  const files = [];
  const seen = new Set();

  // Drive's folder HTML has changed several times. Find file IDs and pair them
  // with the closest supported filename in the surrounding row/serialized data.
  const idPattern = /data-id=["']([A-Za-z0-9_-]{20,})["']/gi;
  const idMatches = [...html.matchAll(idPattern)];

  for (const idMatch of idMatches) {
    const id = idMatch[1];
    if (!id || seen.has(id)) continue;

    const idPosition = idMatch.index ?? 0;
    const from = Math.max(0, idPosition - 1800);
    const to = Math.min(html.length, idPosition + 3200);
    const nearby = html.slice(from, to);

    let filename = "";
    let bestDistance = Number.POSITIVE_INFINITY;
    filenamePattern.lastIndex = 0;
    let nameMatch;

    while ((nameMatch = filenamePattern.exec(nearby)) !== null) {
      const rawName = decodeHtml(nameMatch[1] || nameMatch[2]);
      const supported = rawName.match(new RegExp(`\\.(?:${extensionPattern})$`, "i"));
      if (!supported) continue;

      const namePosition = from + nameMatch.index;
      const distance = Math.abs(namePosition - idPosition);
      if (distance < bestDistance) {
        filename = rawName.replace(/\\\\u003[cC]/g, "<").replace(/\\\\u003[eE]/g, ">");
        bestDistance = distance;
      }
    }

    // Fallback for common serialized Drive data where the filename is stored
    // after a "name":"..." field instead of in an HTML attribute.
    if (!filename) {
      const jsonNamePattern = new RegExp(
        `["']name["']\\s*:\\s*["']([^"']+\\.(?:${extensionPattern}))["']`,
        "gi"
      );
      jsonNamePattern.lastIndex = 0;
      let jsonMatch;
      while ((jsonMatch = jsonNamePattern.exec(nearby)) !== null) {
        filename = decodeHtml(jsonMatch[1]);
        break;
      }
    }

    if (!filename) continue;
    seen.add(id);
    files.push({
      id,
      title: filename.replace(new RegExp(`\\.(?:${extensionPattern})$`, "i"), ""),
      filename
    });
  }

  // A public folder page that loads but contains no supported files should
  // return an empty list; callers can distinguish it from a failed request.
  return files;
}

async function listDriveMusicFiles(folderId, extensions, env) {
  if (!env.GOOGLE_DRIVE_API_KEY) {
    throw new Error("GOOGLE_DRIVE_API_KEY is not configured in the CloudMusic Worker.");
  }

  const files = [];
  let pageToken = null;

  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: "nextPageToken,files(id,name,mimeType,modifiedTime)",
      pageSize: "1000",
      orderBy: "modifiedTime desc",
      key: env.GOOGLE_DRIVE_API_KEY,
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true"
    });
    if (pageToken) params.set("pageToken", pageToken);

    const response = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`);
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Google Drive API returned HTTP ${response.status}: ${detail}`);
    }

    const data = await response.json();
    for (const file of data.files || []) {
      const filename = file.name || "";
      const lower = filename.toLowerCase();
      if (!extensions.some(ext => lower.endsWith("." + ext.toLowerCase()))) continue;
      files.push({
        id: file.id,
        title: filename.replace(/\\.[^.]+$/, ""),
        filename,
        modifiedTime: file.modifiedTime || null
      });
    }
    pageToken = data.nextPageToken || null;
  } while (pageToken);

  return files;
}

async function listSongs(env) {
  const songs = await listDriveMusicFiles(MUSIC_FOLDER_ID, ["mp3", "m4a", "wav", "flac"], env);
  return songs.map(song => ({ ...song, artist: "Unknown Artist" }));
}

/* Legacy public-folder listing is retained for video and gallery assets. */
async function listVideos() {
  return await listDriveFiles(VIDEO_FOLDER_ID, ["mp4", "webm", "mov", "mkv", "m4v"]);
}

async function listGallery() {
  return await listDriveFiles(GALLERY_FOLDER_ID, ["jpg", "jpeg", "png", "webp", "gif", "bmp"]);
}


async function audiusRequest(path) {
  const response = await fetch(`https://api.audius.co/v1${path}`, {
    headers: { "Accept": "application/json" },
    redirect: "follow"
  });
  if (!response.ok) throw new Error(`Audius returned HTTP ${response.status}`);
  return await response.json();
}

async function streamAudiusTrack(request, trackId) {
  const streamUrl = new URL(`https://api.audius.co/v1/tracks/${encodeURIComponent(trackId)}/stream`);
  streamUrl.searchParams.set("app_name", "CloudMusic");
  const headers = new Headers();
  const range = request.headers.get("Range");
  if (range) headers.set("Range", range);
  const upstream = await fetch(streamUrl, { headers, redirect: "follow" });
  if (!upstream.ok) {
    return jsonResponse({ error: "Audius stream unavailable", detail: `HTTP ${upstream.status}` }, upstream.status);
  }
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.set("Content-Type", upstream.headers.get("Content-Type") || "audio/mpeg");
  responseHeaders.set("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  responseHeaders.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  responseHeaders.set("Access-Control-Allow-Headers", "Range, Content-Type, Authorization");
  responseHeaders.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
  responseHeaders.set("Cross-Origin-Resource-Policy", "cross-origin");
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

async function streamFile(request, fileId, env) {
  if (!env.GOOGLE_DRIVE_API_KEY) {
    return new Response("Google Drive API key is not configured.", { status: 503, headers: corsHeaders() });
  }

  // Use Drive's media API rather than the browser download URL. The latter can
  // redirect through confirmation/interstitial pages and is unreliable for
  // seeking and continuous audio playback.
  const driveUrl = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  driveUrl.searchParams.set("alt", "media");
  driveUrl.searchParams.set("key", env.GOOGLE_DRIVE_API_KEY);

  const requestHeaders = new Headers({ "Accept": "*/*" });
  const range = request.headers.get("Range");
  if (range) requestHeaders.set("Range", range);

  const upstream = await fetch(driveUrl.toString(), {
    method: "GET",
    headers: requestHeaders,
    redirect: "follow"
  });

  const responseHeaders = new Headers();
  for (const name of [
    "Content-Type", "Content-Length", "Content-Range", "Accept-Ranges",
    "Last-Modified", "ETag"
  ]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  responseHeaders.set("Content-Type", upstream.headers.get("Content-Type") || "audio/mpeg");
  responseHeaders.set("Content-Disposition", "inline");
  responseHeaders.set("Accept-Ranges", upstream.headers.get("Accept-Ranges") || "bytes");
  responseHeaders.set("Cache-Control", "private, no-store");
  responseHeaders.set("Cross-Origin-Resource-Policy", "cross-origin");
  for (const [key, value] of Object.entries(corsHeaders())) responseHeaders.set(key, value);

  if (!upstream.ok && upstream.status !== 206) {
    const detail = await upstream.text().catch(() => "");
    console.error("Google Drive media request failed:", upstream.status, detail.slice(0, 500));
    return new Response("Google Drive could not stream this audio file.", {
      status: upstream.status,
      headers: { ...corsHeaders(), "Content-Type": "text/plain; charset=utf-8" }
    });
  }

  if (request.method === "HEAD") {
    await upstream.body?.cancel();
    return new Response(null, { status: upstream.status, headers: responseHeaders });
  }
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    try {
      if (url.pathname === "/list") return jsonResponse(await listSongs(env));
      if (url.pathname === "/videos") return jsonResponse(await listVideos());
      if (url.pathname === "/gallery") return jsonResponse(await listGallery());
      if (url.pathname === "/audius/search") {
        const query = (url.searchParams.get("q") || "").trim();
        if (!query) return jsonResponse({ data: [] });
        const params = new URLSearchParams({ query, limit: "24" });
        return jsonResponse(await audiusRequest(`/tracks/search?${params}`));
      }
      if (url.pathname === "/audius/trending") {
        const params = new URLSearchParams({ limit: "24", time: "week" });
        return jsonResponse(await audiusRequest(`/tracks/trending?${params}`));
      }
    } catch (error) {
      console.error("CloudMusic Drive listing failed:", error);
      return jsonResponse({
        error: "Google Drive listing failed",
        detail: error instanceof Error ? error.message : "Unknown upstream error"
      }, 502);
    }

    if (url.pathname === "/audius/stream") {
      const trackId = url.searchParams.get("id");
      if (!trackId) return new Response("Missing Audius track ID", { status: 400, headers: corsHeaders() });
      try {
        return await streamAudiusTrack(request, trackId);
      } catch (error) {
        console.error("CloudMusic Audius stream failed:", error);
        return jsonResponse({ error: "Audius stream failed", detail: error instanceof Error ? error.message : "Unknown error" }, 502);
      }
    }

    const fileId = url.searchParams.get("id");
    if (!fileId) {
      return new Response("Missing Google Drive file ID", { status: 400, headers: corsHeaders() });
    }

    try {
      return await streamFile(request, fileId, env);
    } catch (error) {
      console.error("CloudMusic Drive stream failed:", error);
      return new Response("Google Drive could not stream this file.", { status: 502, headers: corsHeaders() });
    }
  }
};
