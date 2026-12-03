// 動画管理ウィジェット（URLからサムネイル自動抽出・タイル表示・検索/タグフィルタ）
const VideoWidget = (() => {
  const STORAGE_KEY = "growdash_widget_videos_v1";

  let videos = [];
  let activeTag = "all";
  let searchQuery = "";
  let editingId = null;

  function loadVideos() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // 無視
    }
    return [];
  }

  function saveVideos() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(videos));
    } catch {
      // 無視
    }
  }

  function notify(msg) {
    if (typeof window.showToast === "function") window.showToast(msg);
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // YouTube / Vimeo / Dailymotion などのURLからサムネイル候補を即座に抽出
  function parseVideoUrl(rawUrl) {
    let urlStr = rawUrl.trim();
    if (!/^https?:\/\//i.test(urlStr)) urlStr = `https://${urlStr}`;

    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      return null;
    }

    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    let provider = host;
    let thumb = "";
    let fallbackTitle = host;

    // YouTube (watch, youtu.be, shorts, embed, live)
    let ytId = "";
    if (host === "youtu.be") {
      ytId = parsed.pathname.split("/").filter(Boolean)[0] || "";
    } else if (host.endsWith("youtube.com")) {
      if (parsed.searchParams.get("v")) {
        ytId = parsed.searchParams.get("v");
      } else {
        const m = parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})/);
        if (m) ytId = m[1];
      }
    }
    if (ytId && /^[a-zA-Z0-9_-]{11}$/.test(ytId)) {
      provider = "YouTube";
      thumb = `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`;
      fallbackTitle = `YouTube (${ytId})`;
    }

    // Dailymotion
    if (!thumb && (host === "dailymotion.com" || host === "dai.ly")) {
      const m = parsed.pathname.match(/\/(?:video\/)?([a-zA-Z0-9]+)/);
      if (m) {
        provider = "Dailymotion";
        thumb = `https://www.dailymotion.com/thumbnail/video/${m[1]}`;
        fallbackTitle = `Dailymotion (${m[1]})`;
      }
    }

    // Vimeo
    if (host.endsWith("vimeo.com")) {
      provider = "Vimeo";
    }

    // Niconico
    if (host.endsWith("nicovideo.jp") || host === "nico.ms") {
      provider = "ニコニコ動画";
    }

    // TikTok
    if (host.endsWith("tiktok.com")) {
      provider = "TikTok";
    }

    return { url: urlStr, provider, thumb, fallbackTitle };
  }

  // oEmbed (noembed.com / Vimeo) からタイトルとサムネイルを自動取得
  async function fetchVideoMetadata(info) {
    let title = "";
    let thumb = info.thumb;
    let provider = info.provider;

    try {
      const endpoint =
        provider === "Vimeo"
          ? `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(info.url)}`
          : `https://noembed.com/embed?url=${encodeURIComponent(info.url)}`;

      const res = await fetch(endpoint);
      if (res.ok) {
        const data = await res.json();
        if (!data.error) {
          if (data.title) title = String(data.title);
          if (!thumb && data.thumbnail_url) thumb = String(data.thumbnail_url);
          if (data.provider_name) provider = String(data.provider_name);
        }
      }
    } catch {
      // ネットワーク・CORS不可サイトはフォールバック
    }

    return {
      title: title || info.fallbackTitle,
      thumb,
      provider,
    };
  }

  function renderTags() {
    const bar = document.getElementById("videoTagBar");
    if (!bar) return;

    const tagSet = new Set();
    videos.forEach((v) => {
      if (v.tag) tagSet.add(v.tag);
    });
    const tags = ["all", ...Array.from(tagSet)];
    if (!tags.includes(activeTag)) activeTag = "all";

    bar.innerHTML = tags
      .map(
        (t) => `
        <button type="button" class="video-tag-chip ${activeTag === t ? "is-active" : ""}" data-video-tag="${escapeHtml(t)}">
          ${t === "all" ? `すべて (${videos.length})` : escapeHtml(t)}
        </button>`
      )
      .join("");
  }

  function renderGrid() {
    const grid = document.getElementById("videoTileGrid");
    const countEl = document.getElementById("videoCountLabel");
    if (!grid) return;

    const q = searchQuery.toLowerCase();
    const filtered = videos.filter((v) => {
      if (activeTag !== "all" && v.tag !== activeTag) return false;
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        (v.tag || "").toLowerCase().includes(q) ||
        (v.provider || "").toLowerCase().includes(q) ||
        v.url.toLowerCase().includes(q)
      );
    });

    if (countEl) countEl.textContent = `${filtered.length}件`;

    if (!filtered.length) {
      grid.innerHTML = `<div class="video-empty-state">${
        videos.length
          ? "条件に一致する動画がありません。"
          : "まだ動画が登録されていません。上の入力欄に動画URLを貼り付けて追加してください。"
      }</div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((v) => {
        const hasThumb = Boolean(v.thumb);
        return `
          <article class="video-tile" data-video-id="${escapeHtml(v.id)}">
            <a class="video-tile-thumb" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer" title="動画を開く">
              ${
                hasThumb
                  ? `<img src="${escapeHtml(v.thumb)}" alt="${escapeHtml(v.title)}" loading="lazy" onerror="this.remove();this.parentElement.classList.add('is-fallback')" />`
                  : ""
              }
              <span class="video-tile-fallback" aria-hidden="true">▶</span>
              <span class="video-tile-play" aria-hidden="true">▶</span>
              <span class="video-tile-provider">${escapeHtml(v.provider || "VIDEO")}</span>
            </a>
            <div class="video-tile-body">
              <div class="video-tile-top">
                <a class="video-tile-title" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(v.title)}">
                  ${escapeHtml(v.title)}
                </a>
                <div class="video-tile-actions">
                  <button type="button" class="widget-mini-btn" data-edit-video="${escapeHtml(v.id)}" title="編集" aria-label="編集">✎</button>
                  <button type="button" class="widget-mini-btn is-danger" data-del-video="${escapeHtml(v.id)}" title="削除" aria-label="削除">✕</button>
                </div>
              </div>
              <div class="video-tile-meta">
                ${v.tag ? `<span class="widget-cat-tag">${escapeHtml(v.tag)}</span>` : ""}
                <span class="video-tile-date">${escapeHtml(v.addedAt || "")}</span>
              </div>
            </div>
          </article>`;
      })
      .join("");
  }

  function renderAll() {
    renderTags();
    renderGrid();
  }

  function resetForm() {
    editingId = null;
    const form = document.getElementById("videoAddForm");
    if (form) form.reset();
    const submitBtn = document.getElementById("videoSubmitBtn");
    const cancelBtn = document.getElementById("videoCancelEditBtn");
    if (submitBtn) submitBtn.textContent = "追加";
    if (cancelBtn) cancelBtn.hidden = true;
  }

  function startEdit(id) {
    const target = videos.find((v) => v.id === id);
    if (!target) return;
    editingId = id;
    document.getElementById("videoUrlInput").value = target.url;
    document.getElementById("videoTitleInput").value = target.title;
    document.getElementById("videoTagInput").value = target.tag || "";
    document.getElementById("videoThumbInput").value = target.thumb || "";
    document.getElementById("videoSubmitBtn").textContent = "更新";
    document.getElementById("videoCancelEditBtn").hidden = false;
    document.getElementById("videoTitleInput").focus();
  }

  function init() {
    videos = loadVideos();
    renderAll();

    const form = document.getElementById("videoAddForm");
    const submitBtn = document.getElementById("videoSubmitBtn");
    const cancelBtn = document.getElementById("videoCancelEditBtn");
    const searchInput = document.getElementById("videoSearchInput");
    const tagBar = document.getElementById("videoTagBar");
    const grid = document.getElementById("videoTileGrid");

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const rawUrl = document.getElementById("videoUrlInput").value.trim();
      const manualTitle = document.getElementById("videoTitleInput").value.trim();
      const tag = document.getElementById("videoTagInput").value.trim();
      const manualThumb = document.getElementById("videoThumbInput").value.trim();

      const info = parseVideoUrl(rawUrl);
      if (!info) {
        notify("正しい動画URLを入力してください");
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "取得中...";
      }

      try {
        let title = manualTitle;
        let thumb = manualThumb || info.thumb;
        let provider = info.provider;

        if (!title || !thumb) {
          const meta = await fetchVideoMetadata(info);
          if (!title) title = meta.title;
          if (!thumb) thumb = meta.thumb;
          if (meta.provider) provider = meta.provider;
        }

        if (editingId) {
          const target = videos.find((v) => v.id === editingId);
          if (target) {
            target.url = info.url;
            target.title = title;
            target.tag = tag;
            target.thumb = thumb;
            target.provider = provider;
            notify(`「${title}」を更新しました`);
          }
        } else {
          const today = new Date().toISOString().slice(0, 10);
          videos.unshift({
            id: `vid-${Date.now().toString(36)}`,
            url: info.url,
            title,
            tag,
            thumb,
            provider,
            addedAt: today,
          });
          notify(`「${title}」を追加しました`);
        }

        saveVideos();
        resetForm();
        renderAll();
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = editingId ? "更新" : "追加";
        }
      }
    });

    cancelBtn?.addEventListener("click", resetForm);

    searchInput?.addEventListener("input", (e) => {
      searchQuery = e.target.value.trim();
      renderGrid();
    });

    tagBar?.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-video-tag]");
      if (!chip) return;
      activeTag = chip.dataset.videoTag;
      renderAll();
    });

    grid?.addEventListener("click", (e) => {
      const delBtn = e.target.closest("[data-del-video]");
      if (delBtn) {
        const id = delBtn.dataset.delVideo;
        const target = videos.find((v) => v.id === id);
        videos = videos.filter((v) => v.id !== id);
        if (editingId === id) resetForm();
        saveVideos();
        renderAll();
        if (target) notify(`「${target.title}」を削除しました`);
        return;
      }
      const editBtn = e.target.closest("[data-edit-video]");
      if (editBtn) {
        startEdit(editBtn.dataset.editVideo);
      }
    });
  }

  return { init };
})();

document.addEventListener("DOMContentLoaded", () => VideoWidget.init());
