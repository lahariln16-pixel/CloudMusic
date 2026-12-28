(() => {
  const tokenInput = document.getElementById("music-admin-token");
  const fileInput = document.getElementById("music-upload-files");
  const uploadButton = document.getElementById("music-upload-button");
  const status = document.getElementById("music-upload-status");
  if (!tokenInput || !fileInput || !uploadButton || !status) return;

  tokenInput.value = sessionStorage.getItem("cloudmusic-music-admin-token") || "";
  tokenInput.addEventListener("change", () => {
    sessionStorage.setItem("cloudmusic-music-admin-token", tokenInput.value.trim());
  });

  uploadButton.addEventListener("click", async () => {
    const files = [...(fileInput.files || [])];
    const token = tokenInput.value.trim();
    if (!files.length) { status.textContent = "Choose one or more audio files first."; return; }
    if (!token) { status.textContent = "Enter your Worker MUSIC_ADMIN_TOKEN first."; tokenInput.focus(); return; }

    uploadButton.disabled = true;
    let uploaded = 0;
    for (const file of files) {
      status.textContent = `Uploading ${file.name} (${uploaded + 1}/${files.length})…`;
      const form = new FormData();
      form.append("file", file, file.name);
      try {
        const response = await fetch("/music/upload", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: form
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.detail || result.error || `HTTP ${response.status}`);
        uploaded++;
      } catch (error) {
        status.textContent = `Upload stopped at ${file.name}: ${error.message}`;
        uploadButton.disabled = false;
        return;
      }
    }
    fileInput.value = "";
    status.textContent = `Uploaded ${uploaded} song${uploaded === 1 ? "" : "s"} into D1.`;
    window.dispatchEvent(new Event("cloudmusic-library-updated"));
    uploadButton.disabled = false;
  });
})();
