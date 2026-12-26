(() => {
  "use strict";
  const API = "https://cloud-music-proxy.mylahari.workers.dev";
  const STORAGE_KEY = "cloudmusic-playlists-v1";
  const $ = id => document.getElementById(id);
  let songs = [];
  let playlists = readPlaylists();
  let activePlaylistId = null;
  let selectedIds = new Set();

  function readPlaylists() {
    try {
      const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(value) ? value.filter(p => p && p.id && p.name && Array.isArray(p.songIds)) : [];
    } catch { return []; }
  }
  function save() { localStorage.setItem(STORAGE_KEY, JSON.stringify(playlists)); }
  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  }
  function setStatus(message) { $("playlist-status").textContent = message; }
  function songsFor(playlist) {
    const byId = new Map(songs.map(song => [String(song.id), song]));
    return playlist.songIds.map(id => byId.get(String(id))).filter(Boolean);
  }
  function render() {
    const grid = $("playlist-grid");
    grid.replaceChildren();
    $("playlist-count").textContent = playlists.length + (playlists.length === 1 ? " playlist" : " playlists");
    if (!playlists.length) {
      const empty = document.createElement("div");
      empty.className = "col-span-full rounded-xl bg-surface-container p-space-lg text-on-surface-variant";
      empty.textContent = "No playlists yet. Create one above, then add several songs at once.";
      grid.appendChild(empty);
      return;
    }
    playlists.forEach(playlist => {
      const available = songsFor(playlist);
      const card = document.createElement("article");
      card.className = "rounded-2xl border border-outline-variant/20 bg-surface-container p-space-md flex flex-col gap-3";
      card.innerHTML =
        '<div class="flex items-start justify-between gap-3"><div class="min-w-0"><div class="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-3"><span class="material-symbols-outlined text-2xl">queue_music</span></div><h3 class="font-headline-sm text-headline-sm text-on-surface truncate">'+esc(playlist.name)+'</h3><p class="text-sm text-on-surface-variant mt-1">'+available.length+' '+(available.length===1?'song':'songs')+'</p></div><button type="button" class="playlist-delete text-on-surface-variant hover:text-error p-1" aria-label="Delete playlist" title="Delete playlist"><span class="material-symbols-outlined">delete</span></button></div>'+
        '<div class="flex gap-2 mt-auto"><button type="button" class="playlist-play flex-1 inline-flex items-center justify-center gap-2 rounded-full bg-primary-container text-on-primary-fixed px-4 py-2.5 font-label-md hover:brightness-110 disabled:opacity-40" '+(available.length?'':'disabled')+'><span class="material-symbols-outlined text-lg">play_arrow</span>Play</button><button type="button" class="playlist-add inline-flex items-center justify-center gap-1 rounded-full bg-surface-container-high hover:bg-surface-container-highest text-on-surface px-4 py-2.5 font-label-md"><span class="material-symbols-outlined text-lg">playlist_add</span>Add songs</button></div>';
      card.querySelector(".playlist-play").addEventListener("click", () => {
        const tracks = songsFor(playlist);
        if (!tracks.length) { setStatus("There are no available songs in this playlist."); return; }
        if (!window.CloudMusicPlayer?.playPlaylist) { setStatus("The player is still loading. Try again in a moment."); return; }
        window.CloudMusicPlayer.playPlaylist(tracks);
        setStatus("Playing “" + playlist.name + "” · " + tracks.length + " songs");
      });
      card.querySelector(".playlist-add").addEventListener("click", () => openPicker(playlist.id));
      card.querySelector(".playlist-delete").addEventListener("click", () => {
        if (!confirm('Delete playlist "' + playlist.name + '"? Your Drive songs will not be deleted.')) return;
        playlists = playlists.filter(item => item.id !== playlist.id);
        save(); render(); setStatus("Playlist deleted. Your Drive songs are untouched.");
      });
      grid.appendChild(card);
    });
  }
  function openPicker(playlistId) {
    activePlaylistId = playlistId;
    selectedIds = new Set();
    $("playlist-picker-title").textContent = "Add songs to " + playlists.find(p => p.id === playlistId)?.name;
    $("playlist-picker-search").value = "";
    renderPicker();
    $("playlist-picker").classList.remove("hidden");
    $("playlist-picker").setAttribute("aria-hidden", "false");
    $("playlist-picker-search").focus();
  }
  function closePicker() {
    $("playlist-picker").classList.add("hidden");
    $("playlist-picker").setAttribute("aria-hidden", "true");
    activePlaylistId = null;
    selectedIds.clear();
  }
  function renderPicker() {
    const query = $("playlist-picker-search").value.trim().toLowerCase();
    const list = $("playlist-picker-list");
    list.replaceChildren();
    const matches = songs.filter(song => ((song.title || song.name || "") + " " + (song.artist || "")).toLowerCase().includes(query));
    $("playlist-picker-visible-count").textContent = matches.length + " songs";
    $("playlist-selected-count").textContent = selectedIds.size + " selected";
    if (!matches.length) {
      const empty = document.createElement("p");
      empty.className = "py-6 text-center text-on-surface-variant";
      empty.textContent = songs.length ? "No songs match your search." : "No Drive songs are available yet.";
      list.appendChild(empty);
      return;
    }
    matches.forEach(song => {
      const id = String(song.id);
      const label = document.createElement("label");
      label.className = "flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-surface-container-high cursor-pointer";
      label.innerHTML = '<input type="checkbox" class="playlist-song-check h-4 w-4 accent-[var(--tw-prose-links)]" '+(selectedIds.has(id)?'checked':'')+'><span class="material-symbols-outlined text-primary">music_note</span><span class="min-w-0 flex-1"><span class="block truncate text-sm font-semibold text-on-surface">'+esc(song.title || song.name || "Untitled")+'</span><span class="block truncate text-xs text-on-surface-variant">'+esc(song.artist || "Unknown artist")+'</span></span>';
      label.querySelector("input").addEventListener("change", event => {
        if (event.target.checked) selectedIds.add(id); else selectedIds.delete(id);
        $("playlist-selected-count").textContent = selectedIds.size + " selected";
        $("playlist-select-all").textContent = matches.every(item => selectedIds.has(String(item.id))) ? "Deselect visible" : "Select visible";
      });
      list.appendChild(label);
    });
    $("playlist-select-all").textContent = matches.length && matches.every(item => selectedIds.has(String(item.id))) ? "Deselect visible" : "Select visible";
  }
  $("playlist-create-form").addEventListener("submit", event => {
    event.preventDefault();
    const input = $("playlist-new-name");
    const name = input.value.trim();
    if (!name) return;
    const playlist = { id: "pl-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2,7), name, songIds: [] };
    playlists.unshift(playlist);
    save(); render(); input.value = "";
    setStatus("Created playlist “" + name + "”. Add songs whenever you're ready.");
  });
  $("playlist-picker-search").addEventListener("input", renderPicker);
  $("playlist-select-all").addEventListener("click", () => {
    const query = $("playlist-picker-search").value.trim().toLowerCase();
    const matches = songs.filter(song => ((song.title || song.name || "") + " " + (song.artist || "")).toLowerCase().includes(query));
    const allSelected = matches.length && matches.every(song => selectedIds.has(String(song.id)));
    matches.forEach(song => allSelected ? selectedIds.delete(String(song.id)) : selectedIds.add(String(song.id)));
    renderPicker();
  });
  $("playlist-picker-close").addEventListener("click", closePicker);
  $("playlist-picker-cancel").addEventListener("click", closePicker);
  $("playlist-picker-save").addEventListener("click", () => {
    const playlist = playlists.find(p => p.id === activePlaylistId);
    if (!playlist) return closePicker();
    const existing = new Set(playlist.songIds.map(String));
    let added = 0;
    selectedIds.forEach(id => { if (!existing.has(id)) { playlist.songIds.push(id); existing.add(id); added++; } });
    save(); closePicker(); render();
    setStatus(added ? "Added " + added + " song" + (added===1?"":"s") + " to “" + playlist.name + "”." : "No new songs added. Selected songs may already be in this playlist.");
  });
  $("playlist-picker").addEventListener("click", event => {
    if (event.target === $("playlist-picker")) closePicker();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !$("playlist-picker").classList.contains("hidden")) closePicker();
  });

  async function loadSongs() {
    try {
      const response = await fetch(API + "/list", { cache: "no-store" });
      if (!response.ok) throw new Error("Drive returned HTTP " + response.status);
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("Unexpected Drive library response");
      songs = data.filter(song => song && song.id).map(song => ({...song, title: song.title || song.name || "Untitled", artist: song.artist || "Unknown artist"}));
      render();
      setStatus(songs.length + " Drive songs available. Playlists are saved in this browser.");
    } catch (error) {
      console.error("CloudMusic playlists:", error);
      setStatus("Could not load Drive songs: " + (error.message || "Unknown error"));
      render();
    }
  }
  render();
  loadSongs();
})();