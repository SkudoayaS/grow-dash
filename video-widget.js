// 動画管理ウィジェット（URLサムネイル自動抽出・お気に入り・星評価・カテゴリー管理・再生数ソート）
const VideoWidget = (() => {
  const STORAGE_KEY = "growdash_widget_videos_v1";
  const CATEGORIES_KEY = "growdash_widget_video_cats_v1";
  const FOLDERS_KEY = "growdash_widget_video_folders_v1";
  const DEFAULT_CATEGORIES = ["参考", "競合", "企画ネタ"];
  const SYSTEM_FOLDERS = [
    { id: "main", name: "メイン", icon: "📁", system: true },
    { id: "deleted", name: "削除済み動画", icon: "🗑", system: true },
  ];

  let videos = [];
  let categories = [];
  let customFolders = [];
  let activeFolder = "main";
  let activeCategory = "all";
  let onlyFavorites = false;
  let sortBy = "newest";
  let searchQuery = "";
  let catSearchQuery = "";
  let catModalVideoId = null;
  let editingId = null;
  let draggingFolderId = null;
  let isExtFetching = false;
  let microlinkRateLimited = false;
  let gasOgpWarned = false;

  function normalizeCats(v) {
    if (Array.isArray(v.categories)) {
      return [...new Set(v.categories.map((c) => String(c || "").trim()).filter(Boolean))];
    }
    const single = String(v.category ?? v.tag ?? "").trim();
    return single ? [single] : [];
  }

  function loadVideos() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map((v) => ({
            ...v,
            folder: v.folder || "main",
            categories: normalizeCats(v),
            favorite: Boolean(v.favorite),
            rating: Math.min(5, Math.max(0, Number(v.rating) || 0)),
            views: Math.max(0, Number(v.views) || 0),
            myPlays: Math.max(0, Number(v.myPlays) || 0),
          }));
        }
      }
    } catch {
      // 無視
    }
    return [];
  }

  function loadCategories() {
    let list = [...DEFAULT_CATEGORIES];
    try {
      const raw = localStorage.getItem(CATEGORIES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed.filter((c) => typeof c === "string" && c.trim());
      }
    } catch {
      // 無視
    }
    videos.forEach((v) => {
      (v.categories || []).forEach((c) => {
        if (c && !list.includes(c)) list.push(c);
      });
    });
    return list;
  }

  function saveVideos() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(videos));
    } catch {
      // 無視
    }
  }

  function loadCustomFolders() {
    try {
      const raw = localStorage.getItem(FOLDERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((f) => f && f.id && f.name && f.id !== "main" && f.id !== "deleted");
        }
      }
    } catch {
      // 無視
    }
    return [];
  }

  function saveCustomFolders() {
    try {
      localStorage.setItem(FOLDERS_KEY, JSON.stringify(customFolders));
    } catch {
      // 無視
    }
  }

  function getAllFolders() {
    return [SYSTEM_FOLDERS[0], ...customFolders, SYSTEM_FOLDERS[1]];
  }

  function getFolderName(folderId) {
    const f = getAllFolders().find((item) => item.id === folderId);
    return f ? f.name : "メイン";
  }

  function saveCategories() {
    try {
      localStorage.setItem(CATEGORIES_KEY, JSON.stringify(categories));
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

  function formatViews(num) {
    const n = Number(num) || 0;
    if (n <= 0) return "";
    if (n >= 10000) return `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}万回`;
    return `${n.toLocaleString("ja-JP")}回`;
  }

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

    if (!thumb && (host === "dailymotion.com" || host === "dai.ly")) {
      const m = parsed.pathname.match(/\/(?:video\/)?([a-zA-Z0-9]+)/);
      if (m) {
        provider = "Dailymotion";
        thumb = `https://www.dailymotion.com/thumbnail/video/${m[1]}`;
        fallbackTitle = `Dailymotion (${m[1]})`;
      }
    }

    if (host.endsWith("vimeo.com")) provider = "Vimeo";
    if (host.endsWith("nicovideo.jp") || host === "nico.ms") provider = "ニコニコ動画";
    if (host.endsWith("tiktok.com")) provider = "TikTok";

    return { url: urlStr, provider, thumb, fallbackTitle };
  }

  function getEmbedSource(rawUrl) {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return null;
    }
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();

    // 直接動画ファイル
    if (/\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(parsed.pathname)) {
      return { type: "video", src: rawUrl };
    }

    // YouTube
    let ytId = "";
    if (host === "youtu.be") {
      ytId = parsed.pathname.split("/").filter(Boolean)[0] || "";
    } else if (host.endsWith("youtube.com")) {
      ytId =
        parsed.searchParams.get("v") ||
        (parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})/) || [])[1] ||
        "";
    }
    if (ytId && /^[a-zA-Z0-9_-]{11}$/.test(ytId)) {
      return { type: "iframe", src: `https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0` };
    }

    // Vimeo
    if (host.endsWith("vimeo.com")) {
      const m = parsed.pathname.match(/\/(?:video\/)?(\d+)/);
      if (m) return { type: "iframe", src: `https://player.vimeo.com/video/${m[1]}?autoplay=1` };
    }

    // Dailymotion
    if (host === "dailymotion.com" || host === "dai.ly") {
      const m = parsed.pathname.match(/\/(?:video\/)?([a-zA-Z0-9]+)/);
      if (m) return { type: "iframe", src: `https://www.dailymotion.com/embed/video/${m[1]}?autoplay=1` };
    }

    // ニコニコ動画
    if (host.endsWith("nicovideo.jp") || host === "nico.ms") {
      const m = parsed.pathname.match(/\/(?:watch\/)?((?:sm|nm|so)\d+)/i);
      if (m) return { type: "iframe", src: `https://embed.nicovideo.jp/watch/${m[1]}` };
    }

    return null;
  }

  // oEmbed → GAS OGP抽出 → Microlink OGP抽出 の順にタイトル・サムネイルを自動取得
  async function fetchVideoMetadata(info) {
    let title = "";
    let thumb = info.thumb;
    let provider = info.provider;
    let views = 0;

    // 1. oEmbed (Vimeo / noembed)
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
      // 次へフォールバック
    }

    // 2. GAS 経由 OGP 抽出（1日20,000回まで無料・実質無制限）
    if ((!thumb || !title) && typeof GscApi !== "undefined" && GscApi.isConfigured()) {
      try {
        const cfg = GscApi.loadConfig();
        const gasEndpoint = new URL(cfg.gasUrl.trim());
        gasEndpoint.searchParams.set("action", "ogp");
        gasEndpoint.searchParams.set("url", info.url);
        if (cfg.apiToken.trim()) gasEndpoint.searchParams.set("token", cfg.apiToken.trim());

        const res = await fetch(gasEndpoint.toString());
        if (res.ok) {
          const data = await res.json();
          if (data && data.mode === "ogp" && !data.error) {
            if (!title && data.title) title = String(data.title);
            if (!thumb && data.thumb) thumb = String(data.thumb);
            if (!views && data.views) views = Math.max(0, Number(data.views) || 0);
          } else if (data && !data.mode && !gasOgpWarned) {
            gasOgpWarned = true;
            notify("GASが旧バージョンのためOGP抽出が無効です。Code.gsを新バージョンで再デプロイしてください");
          }
        }
      } catch {
        // 次へフォールバック
      }
    }

    // 3. Microlink 公開 OGP API フォールバック（429制限検知時はスキップ）
    if ((!thumb || !title) && !microlinkRateLimited) {
      try {
        const res = await fetch(`https://api.microlink.io/?url=${encodeURIComponent(info.url)}`);
        if (res.status === 429) {
          microlinkRateLimited = true;
          notify("Microlinkの回数制限に達しました。GASのCode.gs更新または「🔖 1クリック登録」をご利用ください");
        } else if (res.ok) {
          const json = await res.json();
          const d = json?.data;
          if (d) {
            if (!title && d.title) title = String(d.title);
            if (!thumb && d.image?.url) thumb = String(d.image.url);
            if (!thumb && d.logo?.url) thumb = String(d.logo.url);
          }
        }
      } catch {
        // フォールバック終了
      }
    }

    return { title: title || info.fallbackTitle, thumb, provider, views };
  }

  function renderCategorySelect(selected = "") {
    const html =
      `<option value="">カテゴリー未設定</option>` +
      categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");

    const sel = document.getElementById("videoCategorySelect");
    if (sel) {
      const currentVal = selected || sel.value || "";
      sel.innerHTML = html;
      sel.value = categories.includes(currentVal) ? currentVal : "";
    }
    const bulkSel = document.getElementById("videoBulkCategorySelect");
    if (bulkSel) {
      const curBulk = bulkSel.value || "";
      bulkSel.innerHTML = html;
      bulkSel.value = categories.includes(curBulk) ? curBulk : "";
    }
  }

  function renderFolders() {
    const bar = document.getElementById("videoFolderBar");
    if (!bar) return;

    const allFolders = getAllFolders();
    if (activeFolder !== "all" && !allFolders.some((f) => f.id === activeFolder)) {
      activeFolder = "main";
    }

    const counts = new Map();
    videos.forEach((v) => {
      const fid = v.folder || "main";
      counts.set(fid, (counts.get(fid) || 0) + 1);
    });

    const tabs = allFolders.map((f) => {
      const isActive = activeFolder === f.id;
      const cnt = counts.get(f.id) || 0;
      const cls = f.id === "deleted" ? "is-deleted-tab" : "";
      if (f.system) {
        return `<button type="button" class="video-folder-tab ${cls} ${isActive ? "is-active" : ""}" data-video-folder="${escapeHtml(f.id)}">${f.icon} ${escapeHtml(f.name)} (${cnt})</button>`;
      }
      return `
        <span class="video-cat-chip-wrap video-folder-chip-wrap ${isActive ? "is-active" : ""}" draggable="true" data-folder-drag-id="${escapeHtml(f.id)}" title="ドラッグしてフォルダを並べ替え">
          <button type="button" class="video-folder-tab ${isActive ? "is-active" : ""}" data-video-folder="${escapeHtml(f.id)}">📁 ${escapeHtml(f.name)} (${cnt})</button>
          <button type="button" class="video-cat-del-btn" data-del-folder="${escapeHtml(f.id)}" title="フォルダを削除（中の動画はメインへ戻ります）" aria-label="フォルダを削除">×</button>
        </span>`;
    });

    tabs.push(
      `<button type="button" class="video-folder-tab ${activeFolder === "all" ? "is-active" : ""}" data-video-folder="all">すべて (${videos.length})</button>`
    );

    bar.innerHTML = tabs.join("");
  }

  function renderCategories() {
    const bar = document.getElementById("videoTagBar");
    const catBtn = document.getElementById("videoCatModalBtn");
    const modalTitle = document.getElementById("videoCatModalTitle");

    if (activeCategory !== "all" && activeCategory !== "__none__" && !categories.includes(activeCategory)) {
      activeCategory = "all";
    }

    if (catBtn) {
      const label = activeCategory === "all" ? "すべて" : activeCategory === "__none__" ? "未分類" : activeCategory;
      catBtn.textContent = `🏷 カテゴリー: ${label}`;
      catBtn.classList.toggle("is-active", activeCategory !== "all");
    }

    if (!bar) {
      renderCategorySelect();
      return;
    }

    const editingVideo = catModalVideoId ? videos.find((v) => v.id === catModalVideoId) : null;
    if (modalTitle) {
      modalTitle.textContent = editingVideo
        ? `カテゴリー設定（複数選択可）: ${editingVideo.title.slice(0, 22)}`
        : "カテゴリー絞り込み・管理";
    }

    const cq = catSearchQuery.toLowerCase();
    const visibleCats = cq ? categories.filter((c) => c.toLowerCase().includes(cq)) : categories;

    if (editingVideo) {
      const assigned = new Set(editingVideo.categories || []);
      bar.innerHTML = visibleCats.length
        ? visibleCats
            .map((c) => {
              const isOn = assigned.has(c);
              return `
                <button type="button" class="video-tag-chip ${isOn ? "is-active" : ""}" data-assign-cat="${escapeHtml(c)}">
                  ${isOn ? "✓ " : "＋ "}${escapeHtml(c)}
                </button>`;
            })
            .join("")
        : `<span class="video-uncat-tag">該当するカテゴリーがありません。右から新規追加できます。</span>`;
      renderCategorySelect();
      return;
    }

    const folderVideos = activeFolder === "all" ? videos : videos.filter((v) => (v.folder || "main") === activeFolder);
    const counts = new Map();
    let uncatCount = 0;
    folderVideos.forEach((v) => {
      const cats = v.categories || [];
      if (!cats.length) {
        uncatCount++;
      } else {
        cats.forEach((c) => counts.set(c, (counts.get(c) || 0) + 1));
      }
    });

    const chips = [
      `<button type="button" class="video-tag-chip ${activeCategory === "all" ? "is-active" : ""}" data-video-cat="all">すべて (${folderVideos.length})</button>`,
      ...visibleCats.map(
        (c) => `
        <span class="video-cat-chip-wrap ${activeCategory === c ? "is-active" : ""}">
          <button type="button" class="video-tag-chip ${activeCategory === c ? "is-active" : ""}" data-video-cat="${escapeHtml(c)}" title="${activeCategory === c ? "もう一度クリックで選択解除" : "このカテゴリーで絞り込む"}">
            ${activeCategory === c ? "✓ " : ""}${escapeHtml(c)} (${counts.get(c) || 0})
          </button>
          <button type="button" class="video-cat-edit-btn" data-rename-cat="${escapeHtml(c)}" title="カテゴリー名を変更" aria-label="カテゴリー名を変更">✎</button>
          <button type="button" class="video-cat-del-btn" data-del-cat="${escapeHtml(c)}" title="カテゴリーを削除" aria-label="カテゴリーを削除">×</button>
        </span>`
      ),
    ];

    if (!cq && uncatCount > 0) {
      chips.push(
        `<button type="button" class="video-tag-chip ${activeCategory === "__none__" ? "is-active" : ""}" data-video-cat="__none__">未分類 (${uncatCount})</button>`
      );
    }

    bar.innerHTML = chips.join("");
    renderCategorySelect();
  }

  function renderStars(videoId, rating) {
    return [1, 2, 3, 4, 5]
      .map(
        (n) => `
        <button type="button" class="star-btn ${n <= rating ? "is-filled" : ""}" data-rate-video="${escapeHtml(videoId)}" data-rate-val="${n}" title="星${n}評価" aria-label="星${n}">★</button>`
      )
      .join("");
  }

  function sortVideos(list) {
    const arr = [...list];
    if (sortBy === "myplays-desc") {
      arr.sort((a, b) => (b.myPlays || 0) - (a.myPlays || 0) || (b.views || 0) - (a.views || 0));
    } else if (sortBy === "views-desc") {
      arr.sort((a, b) => (b.views || 0) - (a.views || 0));
    } else if (sortBy === "views-asc") {
      arr.sort((a, b) => (a.views || 0) - (b.views || 0));
    } else if (sortBy === "rating-desc") {
      arr.sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.views || 0) - (a.views || 0));
    } else if (sortBy === "fav-first") {
      arr.sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || (b.rating || 0) - (a.rating || 0));
    } else if (sortBy === "title-asc") {
      arr.sort((a, b) => a.title.localeCompare(b.title, "ja"));
    }
    return arr;
  }

  function renderGrid() {
    const grid = document.getElementById("videoTileGrid");
    const countEl = document.getElementById("videoCountLabel");
    const favBtn = document.getElementById("videoFavFilterBtn");
    if (favBtn) {
      favBtn.classList.toggle("is-active", onlyFavorites);
      favBtn.textContent = onlyFavorites ? "♥ お気に入りのみ" : "♡ お気に入り";
    }
    if (!grid) return;

    const q = searchQuery.toLowerCase();
    const filtered = videos.filter((v) => {
      const cats = v.categories || [];
      if (activeFolder !== "all" && (v.folder || "main") !== activeFolder) return false;
      if (onlyFavorites && !v.favorite) return false;
      if (activeCategory === "__none__" && cats.length > 0) return false;
      if (activeCategory !== "all" && activeCategory !== "__none__" && !cats.includes(activeCategory)) return false;
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        cats.some((c) => c.toLowerCase().includes(q)) ||
        (v.provider || "").toLowerCase().includes(q) ||
        v.url.toLowerCase().includes(q)
      );
    });

    const sorted = sortVideos(filtered);
    if (countEl) countEl.textContent = `${sorted.length}件`;

    if (!sorted.length) {
      const emptyMsg =
        activeFolder === "deleted"
          ? "削除済み動画フォルダは空です。リンク切れになった動画は「🚫」ボタンでここへ移動できます。"
          : videos.length
            ? "このフォルダ／条件に一致する動画がありません。"
            : "まだ動画が登録されていません。上の入力欄に動画URLを貼り付けて追加してください。";
      grid.innerHTML = `<div class="video-empty-state">${emptyMsg}</div>`;
      return;
    }

    const allFolders = getAllFolders();
    grid.innerHTML = sorted
      .map((v) => {
        const hasThumb = Boolean(v.thumb);
        const viewsText = formatViews(v.views);
        const isDeletedFolder = (v.folder || "main") === "deleted";
        const folderOptions = allFolders
          .map(
            (f) =>
              `<option value="${escapeHtml(f.id)}" ${(v.folder || "main") === f.id ? "selected" : ""}>${f.icon || "📁"} ${escapeHtml(f.name)}</option>`
          )
          .join("");
        return `
          <article class="video-tile ${isDeletedFolder ? "is-in-deleted" : ""}" data-video-id="${escapeHtml(v.id)}">
            <div class="video-tile-thumb-wrap">
              <a class="video-tile-thumb" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer" data-play-video="${escapeHtml(v.id)}" title="動画を開く">
                ${
                  hasThumb
                    ? `<img src="${escapeHtml(v.thumb)}" alt="${escapeHtml(v.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove();this.parentElement.classList.add('is-fallback')" />`
                    : ""
                }
                <span class="video-tile-fallback" aria-hidden="true">▶</span>
                <span class="video-tile-play" aria-hidden="true">▶</span>
                <span class="video-tile-provider">${escapeHtml(v.provider || "VIDEO")}</span>
                ${viewsText ? `<span class="video-tile-views">👁 ${viewsText}</span>` : ""}
              </a>
              <button type="button" class="video-fav-btn ${v.favorite ? "is-fav" : ""}" data-fav-video="${escapeHtml(v.id)}" title="${v.favorite ? "お気に入り解除" : "お気に入りに追加"}" aria-label="お気に入り">
                ${v.favorite ? "♥" : "♡"}
              </button>
            </div>
            <div class="video-tile-body">
              <div class="video-tile-top">
                <a class="video-tile-title" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer" data-play-video="${escapeHtml(v.id)}" title="${escapeHtml(v.title)}">
                  ${escapeHtml(v.title)}
                </a>
                <div class="video-tile-actions">
                  ${
                    isDeletedFolder
                      ? `<button type="button" class="widget-mini-btn" data-move-deleted="${escapeHtml(v.id)}" title="メインフォルダに戻す" aria-label="メインフォルダに戻す">↩</button>`
                      : `<button type="button" class="widget-mini-btn" data-move-deleted="${escapeHtml(v.id)}" title="削除済み動画フォルダへ移動" aria-label="削除済み動画フォルダへ移動">🚫</button>`
                  }
                  <button type="button" class="widget-mini-btn" data-edit-video="${escapeHtml(v.id)}" title="編集" aria-label="編集">✎</button>
                  <button type="button" class="widget-mini-btn is-danger" data-del-video="${escapeHtml(v.id)}" title="完全に削除" aria-label="完全に削除">✕</button>
                </div>
              </div>
              <div class="video-star-meta-row">
                <div class="video-star-row" aria-label="星評価">${renderStars(v.id, v.rating || 0)}</div>
                <div class="video-counts-group">
                  <span class="video-site-views" title="サイト上の再生数">👁 ${viewsText || "—"}</span>
                  ${v.myPlays ? `<span class="video-my-plays" title="自分が再生した回数">▶ ${v.myPlays}回</span>` : ""}
                </div>
              </div>
              <div class="video-tile-meta">
                <div class="video-tile-cats">
                  ${
                    (v.categories || []).length
                      ? v.categories
                          .map((c) => `<span class="widget-cat-tag">${escapeHtml(c)}</span>`)
                          .join("")
                      : `<span class="video-uncat-tag">未分類</span>`
                  }
                  <button type="button" class="video-cat-quick-btn" data-edit-cats="${escapeHtml(v.id)}" title="カテゴリーを複数設定" aria-label="カテゴリーを複数設定">＋</button>
                </div>
                <select class="video-folder-move-select" data-folder-select="${escapeHtml(v.id)}" aria-label="フォルダ移動">${folderOptions}</select>
              </div>
            </div>
          </article>`;
      })
      .join("");
  }

  function renderAll() {
    renderFolders();
    renderCategories();
    renderGrid();
  }

  function setAddFormOpen(open) {
    const form = document.getElementById("videoAddForm");
    const btn = document.getElementById("videoToggleAddBtn");
    if (form) form.hidden = !open;
    if (btn) {
      btn.classList.toggle("is-active", open);
      btn.textContent = open ? "✕ 追加を閉じる" : "＋ 動画を追加";
    }
  }

  function resetForm(closeAfter = true) {
    editingId = null;
    const form = document.getElementById("videoAddForm");
    if (form) form.reset();
    renderCategorySelect("");
    const submitBtn = document.getElementById("videoSubmitBtn");
    const cancelBtn = document.getElementById("videoCancelEditBtn");
    if (submitBtn) submitBtn.textContent = "追加";
    if (cancelBtn) cancelBtn.hidden = true;
    if (closeAfter) setAddFormOpen(false);
  }

  function startEdit(id) {
    const target = videos.find((v) => v.id === id);
    if (!target) return;
    editingId = id;
    setAddFormOpen(true);
    document.getElementById("videoUrlInput").value = target.url;
    document.getElementById("videoTitleInput").value = target.title;
    renderCategorySelect((target.categories || [])[0] || "");
    document.getElementById("videoViewsInput").value = target.views ? String(target.views) : "";
    document.getElementById("videoRatingSelect").value = String(target.rating || 0);
    document.getElementById("videoThumbInput").value = target.thumb || "";
    document.getElementById("videoSubmitBtn").textContent = "更新";
    document.getElementById("videoCancelEditBtn").hidden = false;
    document.getElementById("videoTitleInput").focus();
  }

  function buildBookmarkletCode() {
    const base = `${window.location.origin}${window.location.pathname}`;
    const fn = `(function(){var u=location.href,m=function(s){var e=document.querySelector(s);return e?e.getAttribute('content')||e.getAttribute('poster')||'':''},t=m('meta[property="og:title"]')||m('meta[name="twitter:title"]')||document.title||u,i=m('meta[property="og:image:secure_url"]')||m('meta[property="og:image"]')||m('meta[name="twitter:image"]')||m('video[poster]');if(i&&i.indexOf('//')===0)i='https:'+i;else if(i&&i.indexOf('/')===0)i=location.origin+i;var pc=function(r){if(!r)return 0;var s=String(r).replace(/[\\s,]/g,''),x=s.match(/(\\d+(?:\\.\\d+)?)(\\u5104|\\u4e07|[KMB])?/i);if(!x)return 0;var n=parseFloat(x[1]),k=(x[2]||'').toUpperCase();if(k==='\\u5104')n*=1e8;else if(k==='\\u4e07')n*=1e4;else if(k==='K')n*=1e3;else if(k==='M')n*=1e6;else if(k==='B')n*=1e9;return Math.round(n)||0;};var v=pc(m('meta[itemprop="interactionCount"]'));if(!v){var b=(document.body&&document.body.innerText||'').slice(0,15000),vm=b.match(/(\\d[\\d,.]*(?:\\.\\d+)?\\s*(?:\\u5104|\\u4e07|[KMB])?)\\s*(?:\\u56de\\u8996\\u8074|\\u56de\\u518d\\u751f|\\u518d\\u751f|views?)/i)||b.match(/(?:\\u518d\\u751f\\u56de\\u6570|\\u8996\\u8074\\u56de\\u6570|\\u95b2\\u89a7\\u6570|views?)\\s*[:\\uff1a]?\\s*(\\d[\\d,.]*(?:\\.\\d+)?\\s*(?:\\u5104|\\u4e07|[KMB])?)/i);if(vm&&vm[1])v=pc(vm[1]);}var d='${base}?addVideo='+encodeURIComponent(u)+'&title='+encodeURIComponent(t)+'&thumb='+encodeURIComponent(i)+'&views='+v;var w=window.open(d,'_blank');if(!w)location.href=d;})();`;
    return `javascript:${fn}`;
  }

  function handleIncomingVideoParam() {
    const params = new URLSearchParams(window.location.search);
    const rawUrl = params.get("addVideo");
    if (!rawUrl) return;
    const info = parseVideoUrl(rawUrl);
    if (!info) return;

    const title = (params.get("title") || "").trim() || info.fallbackTitle;
    const thumb = (params.get("thumb") || "").trim() || info.thumb;
    const views = Math.max(0, Number(params.get("views")) || 0);
    const existing = videos.find((v) => v.url === info.url);

    if (existing) {
      if (thumb) existing.thumb = thumb;
      if (views > 0) existing.views = views;
      if (title && title !== info.fallbackTitle) existing.title = title;
      saveVideos();
      notify(`登録済み動画「${existing.title}」の情報を更新しました`);
    } else {
      videos.unshift({
        id: `vid-${Date.now().toString(36)}`,
        url: info.url,
        title,
        folder: "main",
        categories: [],
        views,
        myPlays: 0,
        rating: 0,
        favorite: false,
        thumb,
        provider: info.provider,
        addedAt: new Date().toISOString().slice(0, 10),
      });
      saveVideos();
      notify(`「${title}」を動画ライブラリに追加しました`);
    }

    window.__growdashIncomingAdded = true;
    // URLからクエリパラメータを消してスッキリさせる
    const cleanUrl = `${window.location.pathname}${window.location.hash || ""}`;
    window.history.replaceState({}, "", cleanUrl);
  }

  function init() {
    videos = loadVideos();
    categories = loadCategories();
    customFolders = loadCustomFolders();
    handleIncomingVideoParam();
    renderAll();

    const form = document.getElementById("videoAddForm");
    const submitBtn = document.getElementById("videoSubmitBtn");
    const cancelBtn = document.getElementById("videoCancelEditBtn");
    const searchInput = document.getElementById("videoSearchInput");
    const sortSelect = document.getElementById("videoSortSelect");
    const favFilterBtn = document.getElementById("videoFavFilterBtn");
    const folderBar = document.getElementById("videoFolderBar");
    const folderAddForm = document.getElementById("videoFolderAddForm");
    const tagBar = document.getElementById("videoTagBar");
    const catAddForm = document.getElementById("videoCatAddForm");
    const grid = document.getElementById("videoTileGrid");

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const rawUrl = document.getElementById("videoUrlInput").value.trim();
      const manualTitle = document.getElementById("videoTitleInput").value.trim();
      const category = document.getElementById("videoCategorySelect").value.trim();
      const views = Math.max(0, Number(document.getElementById("videoViewsInput").value) || 0);
      const rating = Math.min(5, Math.max(0, Number(document.getElementById("videoRatingSelect").value) || 0));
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
        const title = manualTitle || info.fallbackTitle;
        const thumb = manualThumb || info.thumb || "";
        const provider = info.provider;
        const resolvedViews = views;
        let fetchTarget = null;

        if (editingId) {
          const target = videos.find((v) => v.id === editingId);
          if (target) {
            target.url = info.url;
            target.title = title;
            if (category && !(target.categories || []).includes(category)) {
              target.categories = [...(target.categories || []), category];
            }
            target.views = resolvedViews;
            target.rating = rating;
            target.thumb = thumb;
            target.provider = provider;
            if (!manualThumb || !manualTitle || !views) fetchTarget = target;
            notify(`「${title}」を更新しました`);
          }
        } else {
          const today = new Date().toISOString().slice(0, 10);
          const targetFolder = activeFolder !== "all" && activeFolder !== "deleted" ? activeFolder : "main";
          const createdItem = {
            id: `vid-${Date.now().toString(36)}`,
            url: info.url,
            title,
            folder: targetFolder,
            categories: category ? [category] : [],
            views: resolvedViews,
            myPlays: 0,
            rating,
            favorite: false,
            thumb,
            provider,
            addedAt: today,
          };
          videos.unshift(createdItem);
          if (!manualThumb || !manualTitle || !views) fetchTarget = createdItem;
          notify(`「${title}」を追加しました`);
        }

        saveVideos();
        resetForm();
        renderAll();

        if (fetchTarget && (!fetchTarget.thumb || !fetchTarget.views || fetchTarget.title === info.fallbackTitle)) {
          startExtFetch([fetchTarget], true);
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = editingId ? "更新" : "追加";
        }
      }
    });

    function openBulkModal() {
      renderCategorySelect();
      const folderSel = document.getElementById("videoBulkFolderSelect");
      if (folderSel) {
        const defaultFolder = activeFolder !== "all" ? activeFolder : "main";
        folderSel.innerHTML = getAllFolders()
          .map(
            (f) =>
              `<option value="${escapeHtml(f.id)}" ${f.id === defaultFolder ? "selected" : ""}>${f.icon || "📁"} ${escapeHtml(f.name)}</option>`
          )
          .join("");
      }
      const input = document.getElementById("videoBulkInput");
      if (input) input.value = "";
      document.getElementById("videoBulkModal").hidden = false;
      setTimeout(() => input?.focus(), 0);
    }

    function closeBulkModal() {
      document.getElementById("videoBulkModal").hidden = true;
    }

    const openBookmarkletModal = () => {
      const code = buildBookmarkletCode();
      const link = document.getElementById("videoBookmarkletLink");
      if (link) link.href = code;
      document.getElementById("videoBookmarkletModal").hidden = false;
    };
    const closeBookmarkletModal = () => {
      document.getElementById("videoBookmarkletModal").hidden = true;
    };

    document.getElementById("videoToggleAddBtn")?.addEventListener("click", () => {
      const formEl = document.getElementById("videoAddForm");
      const nextOpen = Boolean(formEl?.hidden);
      if (!nextOpen) {
        resetForm(true);
      } else {
        setAddFormOpen(true);
        document.getElementById("videoUrlInput")?.focus();
      }
    });

    document.getElementById("videoBookmarkletBtn")?.addEventListener("click", openBookmarkletModal);
    document.getElementById("closeBookmarkletBtn")?.addEventListener("click", closeBookmarkletModal);
    document.getElementById("doneBookmarkletBtn")?.addEventListener("click", closeBookmarkletModal);
    document.getElementById("videoBookmarkletModal")?.addEventListener("click", (e) => {
      if (e.target.id === "videoBookmarkletModal") closeBookmarkletModal();
    });
    document.getElementById("copyBookmarkletBtn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(buildBookmarkletCode());
        notify("ブックマークレットのコードをコピーしました");
      } catch {
        notify("コピーに失敗しました。ボタンを右クリックしてリンクをコピーしてください");
      }
    });

    function setExtFetchUI(running, done = 0, total = 0) {
      const extBtn = document.getElementById("videoExtFetchBtn");
      if (!extBtn) return;
      extBtn.disabled = false;
      extBtn.classList.toggle("is-active", running);
      if (running) {
        extBtn.textContent = `⏹ 停止 (${done}/${total})`;
        extBtn.title = "クリックでブラウザ自動取得を停止";
      } else {
        extBtn.textContent = "🌐 ブラウザ自動取得";
        extBtn.title = "Chrome拡張機能で未取得URLをバックグラウンドタブから自動取得";
      }
    }

    function startExtFetch(targets, silentIfNoExt = false) {
      if (!targets.length) return false;
      if (document.documentElement.dataset.growdashExt !== "1") {
        if (!silentIfNoExt) {
          notify("Chrome拡張機能（chrome-extensionフォルダ）を読み込んでページをリロードしてください");
        }
        return false;
      }
      isExtFetching = true;
      setExtFetchUI(true, 0, targets.length);
      window.postMessage(
        {
          type: "GROWDASH_FETCH_THUMBS",
          items: targets.map((v) => ({ id: v.id, url: v.url })),
        },
        window.location.origin
      );
      return true;
    }

    let stopFallbackTimer = null;

    function stopExtFetch() {
      const extBtn = document.getElementById("videoExtFetchBtn");
      if (!document.documentElement.dataset.growdashExtVer) {
        isExtFetching = false;
        setExtFetchUI(false);
        notify("拡張機能が旧版（v1.0.0）のため停止できません。chrome://extensions で拡張機能の再読み込み（↻）をしてページをリロードしてください");
        return;
      }
      if (extBtn) extBtn.textContent = "⏹ 停止中...";
      clearTimeout(stopFallbackTimer);
      stopFallbackTimer = setTimeout(() => {
        if (isExtFetching) {
          isExtFetching = false;
          setExtFetchUI(false);
          notify("停止応答がタイムアウトしました。chrome://extensions で拡張機能を再読み込みしてください");
        }
      }, 2500);
      window.postMessage({ type: "GROWDASH_STOP_THUMBS" }, window.location.origin);
    }

    // Chrome 拡張機能からのバックグラウンド取得結果を受信
    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      const msg = event.data;
      if (!msg) return;

      if (msg.type === "GROWDASH_THUMB_RESULT") {
        const target = videos.find((v) => v.id === msg.id);
        if (target) {
          let changed = false;
          if (!target.thumb && msg.thumb) {
            target.thumb = msg.thumb;
            changed = true;
          }
          if (msg.views > 0 && msg.views !== target.views) {
            target.views = msg.views;
            changed = true;
          }
          const info = parseVideoUrl(target.url);
          if (msg.title && (!target.title || (info && target.title === info.fallbackTitle) || target.title === target.provider)) {
            target.title = msg.title;
            changed = true;
          }
          if (changed) {
            saveVideos();
            renderAll();
          }
        }
        if (isExtFetching) setExtFetchUI(true, msg.done, msg.total);
      } else if (msg.type === "GROWDASH_THUMB_DONE") {
        clearTimeout(stopFallbackTimer);
        if (!isExtFetching) return;
        isExtFetching = false;
        setExtFetchUI(false);
        if (msg.stopped) {
          notify(`ブラウザ自動取得を停止しました${msg.updated ? `（${msg.updated}件取得済み）` : ""}`);
        } else {
          notify(
            msg.updated
              ? `ブラウザから ${msg.updated}件のサムネイル/タイトルを取得しました${msg.skipped ? `（未取得: ${msg.skipped}件）` : ""}`
              : "ブラウザから取得できるサムネイルが見つかりませんでした"
          );
        }
      } else if (msg.type === "GROWDASH_THUMB_ERROR") {
        if (!isExtFetching) return;
        isExtFetching = false;
        setExtFetchUI(false);
        notify(msg.message || "拡張機能との通信に失敗しました。ページをリロードしてください");
      }
    });

    document.getElementById("videoExtFetchBtn")?.addEventListener("click", () => {
      if (isExtFetching) {
        stopExtFetch();
        return;
      }
      const targets = videos.filter((v) => !v.thumb || !v.views || v.title === v.provider || /^https?:\/\//i.test(v.title));
      if (!targets.length) {
        notify("すべての動画にサムネイル・再生数が設定済みです");
        return;
      }
      if (startExtFetch(targets, false)) {
        notify(`${targets.length}件をバックグラウンドタブで自動取得しています（もう一度押すと停止）`);
      }
    });

    document.getElementById("videoBulkOpenBtn")?.addEventListener("click", openBulkModal);
    document.getElementById("closeVideoBulkBtn")?.addEventListener("click", closeBulkModal);
    document.getElementById("cancelVideoBulkBtn")?.addEventListener("click", closeBulkModal);
    document.getElementById("videoBulkModal")?.addEventListener("click", (e) => {
      if (e.target.id === "videoBulkModal") closeBulkModal();
    });

    document.getElementById("videoBulkForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const rawText = document.getElementById("videoBulkInput").value;
      const folder = document.getElementById("videoBulkFolderSelect")?.value || "main";
      const category = document.getElementById("videoBulkCategorySelect").value.trim();
      const rating = Math.min(5, Math.max(0, Number(document.getElementById("videoBulkRatingSelect").value) || 0));
      const skipDup = document.getElementById("videoBulkSkipDup").checked;
      const bulkBtn = document.getElementById("videoBulkSubmitBtn");

      // 改行・空白混在テキストからURL行を抽出
      const lines = rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const candidates = [];
      lines.forEach((line) => {
        const matches = line.match(/https?:\/\/[^\s"'<>]+/gi);
        if (matches) candidates.push(...matches);
        else candidates.push(line);
      });

      const existingUrls = new Set(videos.map((v) => v.url));
      const batchUrls = new Set();
      const validInfos = [];
      let dupCount = 0;
      let invalidCount = 0;

      candidates.forEach((raw) => {
        const info = parseVideoUrl(raw);
        if (!info) {
          invalidCount++;
          return;
        }
        if (skipDup && (existingUrls.has(info.url) || batchUrls.has(info.url))) {
          dupCount++;
          return;
        }
        batchUrls.add(info.url);
        validInfos.push(info);
      });

      if (!validInfos.length) {
        notify(dupCount ? `すべて登録済みでした（重複: ${dupCount}件）` : "有効な動画URLが見つかりませんでした");
        return;
      }

      const today = new Date().toISOString().slice(0, 10);
      const created = validInfos.map((info, idx) => ({
        id: `vid-${Date.now().toString(36)}-${idx}`,
        url: info.url,
        title: info.fallbackTitle,
        folder,
        categories: category ? [category] : [],
        views: 0,
        myPlays: 0,
        rating,
        favorite: false,
        thumb: info.thumb || "",
        provider: info.provider,
        addedAt: today,
      }));

      videos = [...created.reverse(), ...videos];
      saveVideos();
      renderAll();
      closeBulkModal();

      const extras = [];
      if (dupCount) extras.push(`重複スキップ: ${dupCount}件`);
      if (invalidCount) extras.push(`無効: ${invalidCount}件`);
      const suffix = extras.length ? `（${extras.join(" / ")}）` : "";

      if (startExtFetch(created, true)) {
        notify(`${created.length}件を追加し、ブラウザ自動取得を開始しました${suffix}`);
      } else {
        notify(`${created.length}件を追加しました${suffix}（Chrome拡張機能を有効にすると自動でサムネ取得されます）`);
      }
    });

    cancelBtn?.addEventListener("click", resetForm);

    searchInput?.addEventListener("input", (e) => {
      searchQuery = e.target.value.trim();
      renderGrid();
    });

    sortSelect?.addEventListener("change", (e) => {
      sortBy = e.target.value;
      renderGrid();
    });

    favFilterBtn?.addEventListener("click", () => {
      onlyFavorites = !onlyFavorites;
      renderGrid();
    });

    folderAddForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("videoNewFolderInput");
      const name = input.value.trim();
      if (!name) return;
      if (getAllFolders().some((f) => f.name === name)) {
        notify(`フォルダ「${name}」はすでに存在します`);
        return;
      }
      const id = `fld-${Date.now().toString(36)}`;
      customFolders.push({ id, name, icon: "📁", system: false });
      saveCustomFolders();
      input.value = "";
      activeFolder = id;
      renderAll();
      notify(`フォルダ「${name}」を追加しました`);
    });

    folderBar?.addEventListener("click", (e) => {
      const delBtn = e.target.closest("[data-del-folder]");
      if (delBtn) {
        const fid = delBtn.dataset.delFolder;
        const target = customFolders.find((f) => f.id === fid);
        customFolders = customFolders.filter((f) => f.id !== fid);
        videos.forEach((v) => {
          if (v.folder === fid) v.folder = "main";
        });
        if (activeFolder === fid) activeFolder = "main";
        saveCustomFolders();
        saveVideos();
        renderAll();
        if (target) notify(`フォルダ「${target.name}」を削除しました（中の動画はメインへ移動）`);
        return;
      }
      const tab = e.target.closest("[data-video-folder]");
      if (!tab) return;
      activeFolder = tab.dataset.videoFolder;
      renderAll();
    });

    folderBar?.addEventListener("dragstart", (e) => {
      const wrap = e.target.closest("[data-folder-drag-id]");
      if (!wrap) return;
      draggingFolderId = wrap.dataset.folderDragId;
      wrap.classList.add("is-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", draggingFolderId);
    });

    folderBar?.addEventListener("dragend", () => {
      draggingFolderId = null;
      folderBar.querySelectorAll(".is-dragging, .is-drag-over").forEach((el) => {
        el.classList.remove("is-dragging", "is-drag-over");
      });
    });

    folderBar?.addEventListener("dragover", (e) => {
      const wrap = e.target.closest("[data-folder-drag-id]");
      if (!wrap || !draggingFolderId || wrap.dataset.folderDragId === draggingFolderId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      wrap.classList.add("is-drag-over");
    });

    folderBar?.addEventListener("dragleave", (e) => {
      const wrap = e.target.closest("[data-folder-drag-id]");
      if (wrap) wrap.classList.remove("is-drag-over");
    });

    folderBar?.addEventListener("drop", (e) => {
      const wrap = e.target.closest("[data-folder-drag-id]");
      if (!wrap || !draggingFolderId) return;
      const toId = wrap.dataset.folderDragId;
      if (toId === draggingFolderId) return;
      e.preventDefault();
      wrap.classList.remove("is-drag-over");
      const fromIdx = customFolders.findIndex((f) => f.id === draggingFolderId);
      const toIdx = customFolders.findIndex((f) => f.id === toId);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = customFolders.splice(fromIdx, 1);
      customFolders.splice(toIdx, 0, moved);
      saveCustomFolders();
      renderAll();
    });

    const openCatModal = (videoId = null) => {
      catModalVideoId = videoId;
      catSearchQuery = "";
      const cs = document.getElementById("videoCatSearchInput");
      if (cs) cs.value = "";
      renderCategories();
      document.getElementById("videoCatModal").hidden = false;
      setTimeout(() => cs?.focus(), 0);
    };
    const closeCatModal = () => {
      catModalVideoId = null;
      document.getElementById("videoCatModal").hidden = true;
    };

    document.getElementById("videoCatModalBtn")?.addEventListener("click", () => openCatModal(null));
    document.getElementById("closeVideoCatModalBtn")?.addEventListener("click", closeCatModal);
    document.getElementById("videoCatModal")?.addEventListener("click", (e) => {
      if (e.target.id === "videoCatModal") closeCatModal();
    });
    document.getElementById("videoCatSearchInput")?.addEventListener("input", (e) => {
      catSearchQuery = e.target.value.trim();
      renderCategories();
    });

    catAddForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("videoNewCatInput");
      const name = input.value.trim();
      if (!name) return;
      if (!categories.includes(name)) {
        categories.push(name);
        saveCategories();
      }
      if (catModalVideoId) {
        const target = videos.find((v) => v.id === catModalVideoId);
        if (target && !(target.categories || []).includes(name)) {
          target.categories = [...(target.categories || []), name];
          saveVideos();
        }
      }
      input.value = "";
      renderAll();
      renderCategorySelect(name);
      notify(`カテゴリー「${name}」を追加しました`);
    });

    tagBar?.addEventListener("click", (e) => {
      const assignBtn = e.target.closest("[data-assign-cat]");
      if (assignBtn && catModalVideoId) {
        const name = assignBtn.dataset.assignCat;
        const target = videos.find((v) => v.id === catModalVideoId);
        if (target) {
          const cur = target.categories || [];
          target.categories = cur.includes(name) ? cur.filter((c) => c !== name) : [...cur, name];
          saveVideos();
          renderAll();
        }
        return;
      }
      const renameBtn = e.target.closest("[data-rename-cat]");
      if (renameBtn) {
        const oldName = renameBtn.dataset.renameCat;
        const nextRaw = window.prompt("カテゴリー名を変更", oldName);
        if (nextRaw === null) return;
        const newName = nextRaw.trim();
        if (!newName || newName === oldName) return;
        if (categories.includes(newName)) {
          categories = categories.filter((c) => c !== oldName);
        } else {
          categories = categories.map((c) => (c === oldName ? newName : c));
        }
        videos.forEach((v) => {
          if ((v.categories || []).includes(oldName)) {
            v.categories = [...new Set(v.categories.map((c) => (c === oldName ? newName : c)))];
          }
        });
        if (activeCategory === oldName) activeCategory = newName;
        saveCategories();
        saveVideos();
        renderAll();
        notify(`カテゴリー名を「${newName}」に変更しました`);
        return;
      }
      const delBtn = e.target.closest("[data-del-cat]");
      if (delBtn) {
        const name = delBtn.dataset.delCat;
        categories = categories.filter((c) => c !== name);
        videos.forEach((v) => {
          v.categories = (v.categories || []).filter((c) => c !== name);
        });
        if (activeCategory === name) activeCategory = "all";
        saveCategories();
        saveVideos();
        renderAll();
        notify(`カテゴリー「${name}」を削除しました`);
        return;
      }
      const chip = e.target.closest("[data-video-cat]");
      if (!chip) return;
      const nextCat = chip.dataset.videoCat;
      activeCategory = activeCategory === nextCat && nextCat !== "all" ? "all" : nextCat;
      renderAll();
      closeCatModal();
    });

    grid?.addEventListener("change", (e) => {
      const sel = e.target.closest("[data-folder-select]");
      if (!sel) return;
      const target = videos.find((v) => v.id === sel.dataset.folderSelect);
      if (!target) return;
      target.folder = sel.value || "main";
      saveVideos();
      renderAll();
      notify(`「${target.title}」を「${getFolderName(target.folder)}」へ移動しました`);
    });

    const openPlayerModal = (video, embed) => {
      const modal = document.getElementById("videoPlayerModal");
      const titleEl = document.getElementById("videoPlayerTitle");
      const extLink = document.getElementById("videoPlayerExternalLink");
      const stage = document.getElementById("videoPlayerStage");
      if (!modal || !stage) return;

      if (titleEl) titleEl.textContent = video.title || "動画再生";
      if (extLink) extLink.href = video.url;
      if (embed.type === "video") {
        stage.innerHTML = `<video src="${escapeHtml(embed.src)}" controls autoplay playsinline></video>`;
      } else {
        stage.innerHTML = `<iframe src="${escapeHtml(embed.src)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`;
      }
      modal.hidden = false;
    };

    const closePlayerModal = () => {
      const modal = document.getElementById("videoPlayerModal");
      const stage = document.getElementById("videoPlayerStage");
      if (stage) stage.innerHTML = "";
      if (modal) modal.hidden = true;
    };

    document.getElementById("closeVideoPlayerBtn")?.addEventListener("click", closePlayerModal);
    document.getElementById("videoPlayerModal")?.addEventListener("click", (e) => {
      if (e.target.id === "videoPlayerModal") closePlayerModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !document.getElementById("videoPlayerModal")?.hidden) {
        closePlayerModal();
      }
    });

    grid?.addEventListener("click", (e) => {
      const playLink = e.target.closest("[data-play-video]");
      if (playLink) {
        const target = videos.find((v) => v.id === playLink.dataset.playVideo);
        if (target) {
          target.myPlays = (target.myPlays || 0) + 1;
          saveVideos();
          renderGrid();

          const embed = getEmbedSource(target.url);
          if (embed) {
            e.preventDefault();
            openPlayerModal(target, embed);
          }
        }
        return;
      }
      const editCatsBtn = e.target.closest("[data-edit-cats]");
      if (editCatsBtn) {
        openCatModal(editCatsBtn.dataset.editCats);
        return;
      }
      const moveDelBtn = e.target.closest("[data-move-deleted]");
      if (moveDelBtn) {
        const target = videos.find((v) => v.id === moveDelBtn.dataset.moveDeleted);
        if (target) {
          const toDeleted = (target.folder || "main") !== "deleted";
          target.folder = toDeleted ? "deleted" : "main";
          saveVideos();
          renderAll();
          notify(
            toDeleted
              ? `「${target.title}」を「削除済み動画」フォルダへ移動しました`
              : `「${target.title}」を「メイン」フォルダへ戻しました`
          );
        }
        return;
      }
      const favBtn = e.target.closest("[data-fav-video]");
      if (favBtn) {
        const target = videos.find((v) => v.id === favBtn.dataset.favVideo);
        if (target) {
          target.favorite = !target.favorite;
          saveVideos();
          renderGrid();
        }
        return;
      }
      const rateBtn = e.target.closest("[data-rate-video]");
      if (rateBtn) {
        const target = videos.find((v) => v.id === rateBtn.dataset.rateVideo);
        const val = Number(rateBtn.dataset.rateVal);
        if (target) {
          target.rating = target.rating === val ? 0 : val;
          saveVideos();
          renderGrid();
        }
        return;
      }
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
