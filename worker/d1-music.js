const CHUNK_SIZE = 1_000_000;
const MAX_UPLOAD_BYTES = 95 * 1024 * 1024;
const AUDIO_EXTENSIONS = new Set(["mp3","m4a","aac","wav","flac","ogg","opus","webm"]);

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

function isAdmin(request, env) {
  const expected = env.MUSIC_ADMIN_TOKEN;
  const supplied = request.headers.get("Authorization") || "";
  return !!expected && supplied === `Bearer ${expected}`;
}

function extensionOf(name) {
  return (String(name).split(".").pop() || "").toLowerCase();
}

async function listTracks(env) {
  const result = await env.MUSIC_DB.prepare(
    "SELECT id, filename, title, artist, mime_type AS mimeType, byte_size AS size, created_at AS modifiedTime FROM music_tracks ORDER BY created_at DESC"
  ).all();
  return json(result.results || []);
}

async function uploadTrack(request, env) {
  if (!isAdmin(request, env)) return json({ error: "Admin authorization required. Configure MUSIC_ADMIN_TOKEN and enter it in the upload panel." }, 401);
  const form = await request.formData();
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function") return json({ error: "Choose an audio file to upload." }, 400);
  if (!file.size || file.size > MAX_UPLOAD_BYTES) return json({ error: "Each audio file must be smaller than 95 MiB." }, 413);
  if (!AUDIO_EXTENSIONS.has(extensionOf(file.name)) && !String(file.type).startsWith("audio/")) {
    return json({ error: "Unsupported audio file. Use MP3, M4A, AAC, WAV, FLAC, OGG, OPUS or WEBM audio." }, 415);
  }

  const id = crypto.randomUUID();
  const filename = String(file.name || "audio").replace(/[\\/\0-\x1f]/g, "_").slice(0, 240);
  const title = String(form.get("title") || filename.replace(/\.[^.]+$/, "")).trim().slice(0, 200);
  const artist = String(form.get("artist") || "Unknown Artist").trim().slice(0, 160);
  const mimeType = String(file.type || "application/octet-stream").slice(0, 120);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunkCount = Math.ceil(bytes.byteLength / CHUNK_SIZE);

  await env.MUSIC_DB.prepare(
    "INSERT INTO music_tracks (id, filename, title, artist, mime_type, byte_size, chunk_count) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, filename, title || "Untitled", artist || "Unknown Artist", mimeType, bytes.byteLength, chunkCount).run();

  try {
    const statements = [];
    for (let index = 0; index < chunkCount; index++) {
      const start = index * CHUNK_SIZE;
      const chunk = bytes.slice(start, Math.min(start + CHUNK_SIZE, bytes.byteLength));
      statements.push(env.MUSIC_DB.prepare(
        "INSERT INTO music_chunks (track_id, chunk_index, data) VALUES (?, ?, ?)"
      ).bind(id, index, chunk));
    }
    for (let offset = 0; offset < statements.length; offset += 80) {
      await env.MUSIC_DB.batch(statements.slice(offset, offset + 80));
    }
  } catch (error) {
    await env.MUSIC_DB.prepare("DELETE FROM music_tracks WHERE id = ?").bind(id).run();
    throw error;
  }

  return json({ id, filename, title: title || "Untitled", artist: artist || "Unknown Artist", size: bytes.byteLength }, 201);
}

function parseRange(header, size) {
  if (!header) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!suffix) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return null;
  return { start, end: Math.min(end, size - 1), partial: true };
}

async function streamTrack(request, env, id) {
  const track = await env.MUSIC_DB.prepare(
    "SELECT id, filename, mime_type, byte_size, chunk_count FROM music_tracks WHERE id = ?"
  ).bind(id).first();
  if (!track) return new Response("Track not found", { status: 404 });

  const range = parseRange(request.headers.get("Range"), track.byte_size);
  if (!range) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${track.byte_size}`, "Accept-Ranges": "bytes" } });

  const length = range.end - range.start + 1;
  const headers = {
    "Content-Type": track.mime_type || "application/octet-stream",
    "Content-Length": String(length),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "Content-Disposition": "inline",
    "X-Content-Type-Options": "nosniff"
  };
  if (range.partial) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${track.byte_size}`;
  if (request.method === "HEAD") return new Response(null, { status: range.partial ? 206 : 200, headers });

  let cursor = range.start;
  const firstChunk = Math.floor(range.start / CHUNK_SIZE);
  const lastChunk = Math.floor(range.end / CHUNK_SIZE);
  let chunkIndex = firstChunk;
  const body = new ReadableStream({
    async pull(controller) {
      try {
        if (cursor > range.end || chunkIndex > lastChunk) {
          controller.close();
          return;
        }
        const row = await env.MUSIC_DB.prepare(
          "SELECT data FROM music_chunks WHERE track_id = ? AND chunk_index = ?"
        ).bind(id, chunkIndex).first();
        if (!row || row.data == null) throw new Error("Audio chunk is missing from D1.");
        const chunk = row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data);
        const chunkStart = chunkIndex * CHUNK_SIZE;
        const from = Math.max(0, cursor - chunkStart);
        const to = Math.min(chunk.byteLength, range.end - chunkStart + 1);
        if (to <= from) throw new Error("Invalid audio chunk range.");
        controller.enqueue(chunk.slice(from, to));
        cursor = chunkStart + to;
        chunkIndex++;
      } catch (error) {
        controller.error(error);
      }
    }
  });
  return new Response(body, { status: range.partial ? 206 : 200, headers });
}

async function deleteTrack(request, env, id) {
  if (!isAdmin(request, env)) return json({ error: "Admin authorization required." }, 401);
  await env.MUSIC_DB.batch([
    env.MUSIC_DB.prepare("DELETE FROM music_chunks WHERE track_id = ?").bind(id),
    env.MUSIC_DB.prepare("DELETE FROM music_tracks WHERE id = ?").bind(id)
  ]);
  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204 });
    try {
      if (url.pathname === "/list" && request.method === "GET") return await listTracks(env);
      if (url.pathname === "/music/upload" && request.method === "POST") return await uploadTrack(request, env);
      if (url.pathname === "/music/stream" && (request.method === "GET" || request.method === "HEAD")) {
        const id = url.searchParams.get("id");
        return id ? await streamTrack(request, env, id) : new Response("Missing track ID", { status: 400 });
      }
      const deleteMatch = /^\/music\/([0-9a-f-]+)$/.exec(url.pathname);
      if (deleteMatch && request.method === "DELETE") return await deleteTrack(request, env, deleteMatch[1]);
      return json({ error: "Not found" }, 404);
    } catch (error) {
      console.error("CloudMusic D1 music error:", error);
      return json({ error: "D1 music operation failed", detail: error instanceof Error ? error.message : "Unknown error" }, 500);
    }
  }
};
