// AI ウィジェット群（Phase 1: AIニュースダイジェスト / サイト死活＆変化AIチェック / 習慣トラッカー×AI）
const AiWidgets = (() => {
  const RSS_STORAGE_KEY = "growdash_ai_rss_v1";
  const SITE_STORAGE_KEY = "growdash_ai_sites_v1";
  const HABIT_STORAGE_KEY = "growdash_ai_habits_v1";
  const READCOACH_STORAGE_KEY = "growdash_ai_readcoach_v1";
  const GACHA_STORAGE_KEY = "growdash_ai_gacha_v1";
  const THINKING_STORAGE_KEY = "growdash_ai_thinking_v1";
  const USAGE_STORAGE_KEY = "growdash_ai_usage_v1";
  const URL_LIBRARY_KEY = "growdash_widget_urls_v1";
  const VIDEO_LIBRARY_KEY = "growdash_widget_videos_v1";
  const MEMO_STORAGE_KEY = "growdash_widget_memo_v1";

  const AI_TIMEOUT_MS = 35000;
  const FETCH_TIMEOUT_MS = 20000;

  const RSS_PRESETS = [
    { label: "はてなブックマーク IT", url: "https://b.hatena.ne.jp/hotentry/it.rss" },
    { label: "Zenn トレンド", url: "https://zenn.dev/feed" },
    { label: "Qiita トレンド", url: "https://qiita.com/popular-items/feed" },
  ];

  const DEFAULT_SITES = [
    { id: "site_excia_main", name: "エクシア（メイン）", url: "https://excia-1nh.com" },
    { id: "site_excia_safe", name: "エクシア（健全版）", url: "https://excia-nh.com" },
  ];

  const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"];

  function notify(msg) {
    if (typeof window.showToast === "function") window.showToast(msg);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatAiText(text) {
    const escaped = escapeHtml(text || "");
    return escaped
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/^###\s+(.+)$/gm, '<div class="ai-md-h3">$1</div>')
      .replace(/^##\s+(.+)$/gm, '<div class="ai-md-h2">$1</div>')
      .replace(/\n/g, "<br>");
  }

  function formatShortTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${m}/${day} ${hh}:${mm}`;
  }

  function getDateKey(offsetDays = 0) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function getGasConfig() {
    if (typeof GscApi === "undefined" || !GscApi.isConfigured()) {
      throw new Error("先に「設定 → GAS設定」で GAS ウェブアプリ URL を登録してください");
    }
    return GscApi.loadConfig();
  }

  async function fetchJsonWithTimeout(url, options, timeoutMs = FETCH_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      const text = await res.text();
      if (!res.ok) throw new Error(`通信エラー (HTTP ${res.status})`);
      try {
        return JSON.parse(text);
      } catch {
        throw new Error("GASからJSON以外が返りました（Code.gs更新後に「新バージョン」で再デプロイされているか確認してください）");
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("通信がタイムアウトしました。時間をおいて再度お試しください");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function callGasGet(action, paramsObj = {}, timeoutMs = FETCH_TIMEOUT_MS) {
    const cfg = getGasConfig();
    const url = new URL(cfg.gasUrl.trim());
    url.searchParams.set("action", action);
    url.searchParams.set("_t", String(Date.now()));
    if (cfg.apiToken && cfg.apiToken.trim()) {
      url.searchParams.set("token", cfg.apiToken.trim());
    }
    Object.entries(paramsObj).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    });
    const json = await fetchJsonWithTimeout(
      url.toString(),
      { method: "GET", redirect: "follow", cache: "no-store" },
      timeoutMs
    );
    if (json.error) throw new Error(json.error);
    return json;
  }

  async function callGasAi({ prompt, systemPrompt = "", temperature = 0.5, maxOutputTokens = 1400 }) {
    const cfg = getGasConfig();
    const body = {
      action: "ai",
      token: (cfg.apiToken || "").trim(),
      prompt,
      systemPrompt,
      temperature,
      maxOutputTokens,
    };

    let json = null;
    try {
      json = await fetchJsonWithTimeout(
        cfg.gasUrl.trim(),
        {
          method: "POST",
          redirect: "follow",
          cache: "no-store",
          body: JSON.stringify(body),
        },
        AI_TIMEOUT_MS
      );
    } catch (postErr) {
      // POST 失敗時かつ短文なら GET にフォールバック
      if (encodeURIComponent(prompt).length < 2800) {
        json = await callGasGet(
          "ai",
          { prompt, systemPrompt: systemPrompt.slice(0, 600), temperature, maxOutputTokens },
          AI_TIMEOUT_MS
        );
      } else {
        throw postErr;
      }
    }

    if (json.error) throw new Error(json.error);
    if (json.mode !== "ai") {
      throw new Error("GASが旧バージョンです。gas/Code.gs を更新して「新バージョン」で再デプロイしてください");
    }
    return json;
  }

  function showBanner(elId, msg) {
    const el = document.getElementById(elId);
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    el.hidden = false;
  }

  // ============================================================
  // 21. AI ニュースダイジェスト（RSS連動）
  // ============================================================
  const RssDigest = (() => {
    let state = {
      feeds: [],
      items: [],
      digestText: "",
      digestAt: "",
      fetchedAt: "",
    };
    let busy = false;

    function load() {
      try {
        const raw = JSON.parse(localStorage.getItem(RSS_STORAGE_KEY));
        if (raw && typeof raw === "object") {
          state = {
            feeds: Array.isArray(raw.feeds) ? raw.feeds : [],
            items: Array.isArray(raw.items) ? raw.items : [],
            digestText: String(raw.digestText || ""),
            digestAt: String(raw.digestAt || ""),
            fetchedAt: String(raw.fetchedAt || ""),
          };
        }
      } catch {
        // 初期状態維持
      }
    }

    function save() {
      try {
        localStorage.setItem(RSS_STORAGE_KEY, JSON.stringify(state));
      } catch {
        notify("RSSデータの保存に失敗しました（ストレージ容量を確認してください）");
      }
    }

    function render() {
      const feedListEl = document.getElementById("aiRssFeedList");
      const itemsEl = document.getElementById("aiRssItemsList");
      const digestBox = document.getElementById("aiRssDigestBox");
      const digestBody = document.getElementById("aiRssDigestBody");
      const metaEl = document.getElementById("aiRssMeta");
      const presetWrap = document.getElementById("aiRssPresetRow");

      if (!feedListEl || !itemsEl) return;

      if (metaEl) {
        const parts = [`フィード ${state.feeds.length}件`, `記事 ${state.items.length}件`];
        if (state.fetchedAt) parts.push(`更新 ${formatShortTime(state.fetchedAt)}`);
        metaEl.textContent = parts.join(" ・ ");
      }

      if (presetWrap) {
        const existingUrls = new Set(state.feeds.map((f) => f.url));
        presetWrap.innerHTML = RSS_PRESETS.map((p) => {
          const added = existingUrls.has(p.url);
          return `<button type="button" class="ai-chip-btn ${added ? "is-disabled" : ""}" data-rss-preset="${escapeHtml(p.url)}" data-rss-preset-label="${escapeHtml(p.label)}" ${added ? "disabled" : ""}>＋ ${escapeHtml(p.label)}</button>`;
        }).join("");
      }

      if (!state.feeds.length) {
        feedListEl.innerHTML = `<p class="ai-empty-hint">RSSフィードが未登録です。上のプリセットまたはURL欄から追加してください。</p>`;
      } else {
        feedListEl.innerHTML = state.feeds
          .map(
            (f) => `
            <span class="ai-feed-pill">
              <span class="ai-feed-pill-name" title="${escapeHtml(f.url)}">${escapeHtml(f.name || f.url)}</span>
              <button type="button" class="ai-pill-del" data-del-feed="${escapeHtml(f.id)}" aria-label="削除">✕</button>
            </span>`
          )
          .join("");
      }

      if (digestBox && digestBody) {
        if (state.digestText) {
          digestBox.hidden = false;
          digestBody.innerHTML = `<div class="ai-result-meta">AI 3行要約（${escapeHtml(formatShortTime(state.digestAt))}）</div><div class="ai-result-text">${formatAiText(state.digestText)}</div>`;
        } else {
          digestBox.hidden = true;
          digestBody.innerHTML = "";
        }
      }

      if (!state.items.length) {
        itemsEl.innerHTML = `<p class="ai-empty-hint">「新着を取得」を押すと登録フィードの記事を読み込みます。</p>`;
      } else {
        itemsEl.innerHTML = state.items
          .slice(0, 12)
          .map(
            (item) => `
            <a class="ai-rss-item" href="${escapeHtml(item.link || "#")}" target="_blank" rel="noopener noreferrer">
              <div class="ai-rss-item-top">
                <span class="ai-rss-source">${escapeHtml(item.feedTitle || "")}</span>
                <span class="ai-rss-date">${escapeHtml(formatShortTime(item.pubDate))}</span>
              </div>
              <div class="ai-rss-title">${escapeHtml(item.title)}</div>
            </a>`
          )
          .join("");
      }
    }

    function addFeed(url, name = "") {
      const cleanUrl = String(url || "").trim();
      if (!/^https?:\/\//i.test(cleanUrl)) {
        showBanner("aiRssErrorBanner", "http:// または https:// から始まる RSS URL を入力してください");
        return;
      }
      if (state.feeds.some((f) => f.url === cleanUrl)) {
        notify("そのRSSフィードはすでに登録されています");
        return;
      }
      showBanner("aiRssErrorBanner", "");
      state.feeds.push({
        id: `rss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: String(name || "").trim() || cleanUrl.replace(/^https?:\/\//i, "").split("/")[0],
        url: cleanUrl,
      });
      save();
      render();
      notify("RSSフィードを追加しました");
    }

    async function fetchAllFeeds() {
      if (busy) return;
      if (!state.feeds.length) {
        showBanner("aiRssErrorBanner", "先にRSSフィードを1件以上追加してください");
        return;
      }
      busy = true;
      showBanner("aiRssErrorBanner", "");
      const fetchBtn = document.getElementById("aiRssFetchBtn");
      if (fetchBtn) {
        fetchBtn.disabled = true;
        fetchBtn.textContent = "取得中...";
      }

      try {
        const allItems = [];
        const errors = [];
        for (const feed of state.feeds) {
          try {
            const json = await callGasGet("rss", { url: feed.url, limit: 5 });
            if (json.mode !== "rss") {
              throw new Error("GASが旧バージョンです。gas/Code.gs を更新して再デプロイしてください");
            }
            if (json.feedTitle && feed.name === feed.url.replace(/^https?:\/\//i, "").split("/")[0]) {
              feed.name = json.feedTitle.slice(0, 32);
            }
            (json.items || []).forEach((it) => {
              allItems.push({
                title: it.title || "(無題)",
                link: it.link || "",
                pubDate: it.pubDate || "",
                snippet: String(it.snippet || "").slice(0, 160),
                feedTitle: feed.name || json.feedTitle || "",
              });
            });
          } catch (err) {
            errors.push(`${feed.name}: ${err.message}`);
          }
        }

        allItems.sort((a, b) => {
          const ta = Date.parse(a.pubDate) || 0;
          const tb = Date.parse(b.pubDate) || 0;
          return tb - ta;
        });

        state.items = allItems.slice(0, 15);
        state.fetchedAt = new Date().toISOString();
        save();
        render();

        if (errors.length && !allItems.length) {
          showBanner("aiRssErrorBanner", errors[0]);
        } else if (errors.length) {
          showBanner("aiRssErrorBanner", `一部フィードの取得に失敗: ${errors.join(" / ")}`);
          notify(`新着 ${state.items.length}件を取得しました（一部エラーあり）`);
        } else {
          notify(`新着 ${state.items.length}件を取得しました`);
        }
      } catch (err) {
        showBanner("aiRssErrorBanner", err.message || "RSSの取得に失敗しました");
      } finally {
        busy = false;
        if (fetchBtn) {
          fetchBtn.disabled = false;
          fetchBtn.textContent = "新着を取得";
        }
      }
    }

    async function summarizeWithAi() {
      if (busy) return;
      if (!state.items.length) {
        showBanner("aiRssErrorBanner", "先に「新着を取得」で記事を読み込んでください");
        return;
      }
      busy = true;
      showBanner("aiRssErrorBanner", "");
      const aiBtn = document.getElementById("aiRssSummarizeBtn");
      if (aiBtn) {
        aiBtn.disabled = true;
        aiBtn.textContent = "✨ 要約中...";
      }

      try {
        const targetItems = state.items.slice(0, 8);
        const listText = targetItems
          .map(
            (it, idx) =>
              `${idx + 1}. [${it.feedTitle}] ${it.title}\n概要: ${it.snippet || "なし"}`
          )
          .join("\n\n");

        const res = await callGasAi({
          systemPrompt:
            "あなたは優秀なIT・Web・SEO・AI分野のニュース編集者です。多忙なオーナー向けに、日本語で簡潔かつ実用的なダイジェストを作成します。",
          prompt: `以下の最新記事一覧から、読む価値が高い上位5件を選んでダイジェストを作成してください。\n各記事は以下の形式で簡潔にまとめてください：\n- **[重要度: 高/中/低] 記事タイトル**\n  1行目: 何のニュースか\n  2行目: 実務（Web運営・AI活用・開発）への影響\n  3行目: 今日取るべきアクションや注目点\n\n最後に「今日の全体トレンド（1〜2行）」を添えてください。\n\n【記事一覧】\n${listText}`,
          temperature: 0.4,
          maxOutputTokens: 1500,
        });

        state.digestText = res.text;
        state.digestAt = res.updatedAt || new Date().toISOString();
        save();
        render();
        notify("AIニュースダイジェストを生成しました");
      } catch (err) {
        showBanner("aiRssErrorBanner", err.message || "AI要約に失敗しました");
      } finally {
        busy = false;
        if (aiBtn) {
          aiBtn.disabled = false;
          aiBtn.textContent = "✨ AI 3行要約";
        }
      }
    }

    function init() {
      load();
      render();

      const toggleFormBtn = document.getElementById("aiRssToggleFormBtn");
      const addForm = document.getElementById("aiRssAddForm");
      toggleFormBtn?.addEventListener("click", () => {
        if (!addForm) return;
        addForm.hidden = !addForm.hidden;
        if (!addForm.hidden) document.getElementById("aiRssUrlInput")?.focus();
      });

      addForm?.addEventListener("submit", (e) => {
        e.preventDefault();
        const urlInput = document.getElementById("aiRssUrlInput");
        const nameInput = document.getElementById("aiRssNameInput");
        addFeed(urlInput?.value || "", nameInput?.value || "");
        if (urlInput) urlInput.value = "";
        if (nameInput) nameInput.value = "";
      });

      document.getElementById("aiRssPresetRow")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-rss-preset]");
        if (!btn) return;
        addFeed(btn.dataset.rssPreset, btn.dataset.rssPresetLabel);
      });

      document.getElementById("aiRssFeedList")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-del-feed]");
        if (!btn) return;
        const id = btn.dataset.delFeed;
        state.feeds = state.feeds.filter((f) => f.id !== id);
        save();
        render();
      });

      document.getElementById("aiRssFetchBtn")?.addEventListener("click", fetchAllFeeds);
      document.getElementById("aiRssSummarizeBtn")?.addEventListener("click", summarizeWithAi);
    }

    return { init };
  })();

  // ============================================================
  // 33. サイト死活＆変化 AI チェック
  // ============================================================
  const SiteMonitor = (() => {
    let state = {
      sites: [],
      aiNote: "",
      aiNoteAt: "",
      lastCheckedAt: "",
    };
    let busy = false;

    function load() {
      try {
        const raw = JSON.parse(localStorage.getItem(SITE_STORAGE_KEY));
        if (raw && typeof raw === "object" && Array.isArray(raw.sites)) {
          state = {
            sites: raw.sites,
            aiNote: String(raw.aiNote || ""),
            aiNoteAt: String(raw.aiNoteAt || ""),
            lastCheckedAt: String(raw.lastCheckedAt || ""),
          };
          return;
        }
      } catch {
        // 初期状態使用
      }
      state.sites = DEFAULT_SITES.map((s) => ({
        ...s,
        lastStatus: null,
        lastLatencyMs: null,
        lastTitle: "",
        prevTitle: "",
        titleChanged: false,
        lastError: "",
        checkedAt: "",
      }));
    }

    function save() {
      try {
        localStorage.setItem(SITE_STORAGE_KEY, JSON.stringify(state));
      } catch {
        notify("サイト監視データの保存に失敗しました");
      }
    }

    function getSiteHealth(site) {
      if (site.lastStatus === null && !site.lastError) return { level: "idle", label: "未チェック" };
      if (site.lastError || !site.lastStatus || site.lastStatus >= 400) {
        return { level: "error", label: site.lastStatus ? `異常 (${site.lastStatus})` : "接続不可" };
      }
      if (site.titleChanged) return { level: "warn", label: `変化あり (${site.lastStatus})` };
      if ((site.lastLatencyMs || 0) >= 3000) return { level: "warn", label: `遅延 (${site.lastStatus})` };
      return { level: "ok", label: `正常 (${site.lastStatus})` };
    }

    function render() {
      const listEl = document.getElementById("aiSiteList");
      const metaEl = document.getElementById("aiSiteMeta");
      const aiBox = document.getElementById("aiSiteAiBox");
      const aiBody = document.getElementById("aiSiteAiBody");
      const aiBtn = document.getElementById("aiSiteAnalyzeBtn");
      if (!listEl) return;

      const issueCount = state.sites.filter((s) => {
        const h = getSiteHealth(s);
        return h.level === "error" || h.level === "warn";
      }).length;

      if (metaEl) {
        const parts = [`監視 ${state.sites.length}件`];
        if (issueCount > 0) parts.push(`⚠ 要確認 ${issueCount}件`);
        if (state.lastCheckedAt) parts.push(`最終 ${formatShortTime(state.lastCheckedAt)}`);
        metaEl.textContent = parts.join(" ・ ");
      }

      if (aiBtn) {
        aiBtn.classList.toggle("is-alert", issueCount > 0);
        aiBtn.textContent = issueCount > 0 ? "✨ AI 異常原因を診断" : "✨ AI 状態診断";
      }

      if (!state.sites.length) {
        listEl.innerHTML = `<p class="ai-empty-hint">監視サイトがありません。「＋ 追加」からURLを登録してください。</p>`;
      } else {
        listEl.innerHTML = state.sites
          .map((s) => {
            const h = getSiteHealth(s);
            const latencyText = typeof s.lastLatencyMs === "number" ? `${s.lastLatencyMs}ms` : "—";
            const detailLine = s.lastError
              ? `<div class="ai-site-error-text">${escapeHtml(s.lastError)}</div>`
              : s.titleChanged
                ? `<div class="ai-site-change-text">タイトル変化: 「${escapeHtml(s.prevTitle || "(なし)")}」→「${escapeHtml(s.lastTitle || "(なし)")}」</div>`
                : s.lastTitle
                  ? `<div class="ai-site-title-sub">${escapeHtml(s.lastTitle)}</div>`
                  : "";
            return `
              <div class="ai-site-row is-${h.level}">
                <div class="ai-site-main">
                  <div class="ai-site-head">
                    <span class="ai-status-badge is-${h.level}">${escapeHtml(h.label)}</span>
                    <a class="ai-site-name" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.name || s.url)}</a>
                    <span class="ai-site-latency">${escapeHtml(latencyText)}</span>
                  </div>
                  <div class="ai-site-url">${escapeHtml(s.url)}</div>
                  ${detailLine}
                </div>
                <button type="button" class="ai-pill-del" data-del-site="${escapeHtml(s.id)}" aria-label="削除">✕</button>
              </div>`;
          })
          .join("");
      }

      if (aiBox && aiBody) {
        if (state.aiNote) {
          aiBox.hidden = false;
          aiBody.innerHTML = `<div class="ai-result-meta">AI 診断（${escapeHtml(formatShortTime(state.aiNoteAt))}）</div><div class="ai-result-text">${formatAiText(state.aiNote)}</div>`;
        } else {
          aiBox.hidden = true;
          aiBody.innerHTML = "";
        }
      }
    }

    async function checkAllSites() {
      if (busy) return;
      if (!state.sites.length) {
        showBanner("aiSiteErrorBanner", "監視対象のURLを1件以上追加してください");
        return;
      }
      busy = true;
      showBanner("aiSiteErrorBanner", "");
      const btn = document.getElementById("aiSiteCheckBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "チェック中...";
      }

      try {
        const urls = state.sites.map((s) => s.url).join(",");
        const json = await callGasGet("site_check", { urls });
        if (json.mode !== "site_check") {
          throw new Error("GASが旧バージョンです。gas/Code.gs を更新して再デプロイしてください");
        }
        const byUrl = new Map((json.results || []).map((r) => [r.url, r]));
        let hasIssue = false;

        state.sites = state.sites.map((s) => {
          const r = byUrl.get(s.url);
          if (!r) return s;
          const prevTitle = s.lastTitle || "";
          const nextTitle = r.title || "";
          const titleChanged = Boolean(prevTitle && nextTitle && prevTitle !== nextTitle);
          if (!r.ok || titleChanged || (r.latencyMs || 0) >= 3000) hasIssue = true;
          return {
            ...s,
            lastStatus: r.status,
            lastLatencyMs: r.latencyMs,
            prevTitle: titleChanged ? prevTitle : s.prevTitle || "",
            lastTitle: nextTitle || s.lastTitle || "",
            titleChanged,
            lastError: r.error || "",
            checkedAt: r.checkedAt || json.checkedAt || new Date().toISOString(),
          };
        });

        state.lastCheckedAt = json.checkedAt || new Date().toISOString();
        save();
        render();
        notify(hasIssue ? "⚠ 異常または変化を検知しました。AI診断を確認してください" : "全サイト正常に応答しました");
      } catch (err) {
        showBanner("aiSiteErrorBanner", err.message || "サイトチェックに失敗しました");
      } finally {
        busy = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = "今すぐチェック";
        }
      }
    }

    async function analyzeWithAi() {
      if (busy) return;
      if (!state.sites.some((s) => s.checkedAt)) {
        showBanner("aiSiteErrorBanner", "先に「今すぐチェック」を実行してからAI診断してください");
        return;
      }
      busy = true;
      showBanner("aiSiteErrorBanner", "");
      const btn = document.getElementById("aiSiteAnalyzeBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "✨ 診断中...";
      }

      try {
        const report = state.sites
          .map((s) => {
            const h = getSiteHealth(s);
            return `- ${s.name} (${s.url}): 状態=${h.label}, 応答=${s.lastLatencyMs ?? "不明"}ms, タイトル="${s.lastTitle}", 変化=${s.titleChanged ? `あり(前回:${s.prevTitle})` : "なし"}, エラー=${s.lastError || "なし"}`;
          })
          .join("\n");

        const res = await callGasAi({
          systemPrompt:
            "あなたはWebインフラ・PHPサイト運用のSREエンジニアです。サイト死活チェックの結果をもとに、簡潔かつ実践的な原因候補と確認手順を日本語で回答します。",
          prompt: `以下のサイト監視結果を確認し、異常・遅延・タイトル変化があれば原因候補と確認すべきチェックリスト（最大4項目）を提示してください。全サイト正常な場合は応答速度の評価と予防的なひとこと所見を簡潔に返してください。\n\n【監視結果】\n${report}`,
          temperature: 0.3,
          maxOutputTokens: 900,
        });

        state.aiNote = res.text;
        state.aiNoteAt = res.updatedAt || new Date().toISOString();
        save();
        render();
        notify("AI診断を完了しました");
      } catch (err) {
        showBanner("aiSiteErrorBanner", err.message || "AI診断に失敗しました");
      } finally {
        busy = false;
        if (btn) {
          btn.disabled = false;
          render();
        }
      }
    }

    function init() {
      load();
      render();

      const toggleBtn = document.getElementById("aiSiteToggleFormBtn");
      const form = document.getElementById("aiSiteAddForm");
      toggleBtn?.addEventListener("click", () => {
        if (!form) return;
        form.hidden = !form.hidden;
        if (!form.hidden) document.getElementById("aiSiteUrlInput")?.focus();
      });

      form?.addEventListener("submit", (e) => {
        e.preventDefault();
        const urlInput = document.getElementById("aiSiteUrlInput");
        const nameInput = document.getElementById("aiSiteNameInput");
        const url = String(urlInput?.value || "").trim();
        const name = String(nameInput?.value || "").trim();
        if (!/^https?:\/\//i.test(url)) {
          showBanner("aiSiteErrorBanner", "http:// または https:// から始まるURLを入力してください");
          return;
        }
        if (state.sites.some((s) => s.url === url)) {
          notify("そのURLはすでに監視リストにあります");
          return;
        }
        showBanner("aiSiteErrorBanner", "");
        state.sites.push({
          id: `site_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: name || url.replace(/^https?:\/\//i, "").split("/")[0],
          url,
          lastStatus: null,
          lastLatencyMs: null,
          lastTitle: "",
          prevTitle: "",
          titleChanged: false,
          lastError: "",
          checkedAt: "",
        });
        save();
        render();
        if (urlInput) urlInput.value = "";
        if (nameInput) nameInput.value = "";
        notify("監視サイトを追加しました");
      });

      document.getElementById("aiSiteList")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-del-site]");
        if (!btn) return;
        const id = btn.dataset.delSite;
        state.sites = state.sites.filter((s) => s.id !== id);
        save();
        render();
      });

      document.getElementById("aiSiteCheckBtn")?.addEventListener("click", checkAllSites);
      document.getElementById("aiSiteAnalyzeBtn")?.addEventListener("click", analyzeWithAi);
    }

    return { init };
  })();

  // ============================================================
  // 37. 習慣トラッカー × AI フィードバック
  // ============================================================
  const HabitTracker = (() => {
    let state = {
      habits: [],
      feedbackText: "",
      feedbackAt: "",
    };
    let busy = false;

    function load() {
      try {
        const raw = JSON.parse(localStorage.getItem(HABIT_STORAGE_KEY));
        if (raw && typeof raw === "object") {
          state = {
            habits: Array.isArray(raw.habits) ? raw.habits : [],
            feedbackText: String(raw.feedbackText || ""),
            feedbackAt: String(raw.feedbackAt || ""),
          };
        }
      } catch {
        // 初期状態維持
      }
    }

    function save() {
      try {
        localStorage.setItem(HABIT_STORAGE_KEY, JSON.stringify(state));
      } catch {
        notify("習慣データの保存に失敗しました");
      }
    }

    function calcStreak(logs) {
      let streak = 0;
      const todayKey = getDateKey(0);
      const startOffset = logs && logs[todayKey] ? 0 : -1;
      for (let i = startOffset; i >= -60; i--) {
        if (logs && logs[getDateKey(i)]) {
          streak++;
        } else {
          break;
        }
      }
      return streak;
    }

    function getRecentDays(count = 7) {
      const days = [];
      for (let i = -(count - 1); i <= 0; i++) {
        const key = getDateKey(i);
        const d = new Date(`${key}T00:00:00`);
        days.push({
          key,
          dayNum: d.getDate(),
          weekday: WEEKDAYS_JA[d.getDay()],
          isToday: i === 0,
        });
      }
      return days;
    }

    function render() {
      const tableEl = document.getElementById("aiHabitTable");
      const metaEl = document.getElementById("aiHabitMeta");
      const aiBox = document.getElementById("aiHabitAiBox");
      const aiBody = document.getElementById("aiHabitAiBody");
      if (!tableEl) return;

      const days = getRecentDays(7);
      const todayKey = getDateKey(0);
      const todayDone = state.habits.filter((h) => h.logs && h.logs[todayKey]).length;

      let totalChecks = 0;
      const totalSlots = state.habits.length * days.length;
      state.habits.forEach((h) => {
        days.forEach((d) => {
          if (h.logs && h.logs[d.key]) totalChecks++;
        });
      });
      const weekRate = totalSlots ? Math.round((totalChecks / totalSlots) * 100) : 0;

      if (metaEl) {
        metaEl.textContent = state.habits.length
          ? `今日 ${todayDone}/${state.habits.length} 達成 ・ 直近7日 ${weekRate}%`
          : "習慣を追加して毎日チェック";
      }

      if (!state.habits.length) {
        tableEl.innerHTML = `<p class="ai-empty-hint">まだ習慣が登録されていません。下の入力欄から追加してください（例：SEO日報確認・運動15分・読書）。</p>`;
      } else {
        const headerCols = days
          .map(
            (d) =>
              `<th class="ai-habit-day-th ${d.isToday ? "is-today" : ""}"><span>${d.weekday}</span><small>${d.dayNum}</small></th>`
          )
          .join("");

        const rows = state.habits
          .map((h) => {
            const streak = calcStreak(h.logs || {});
            const cells = days
              .map((d) => {
                const checked = Boolean(h.logs && h.logs[d.key]);
                return `<td class="ai-habit-cell"><button type="button" class="ai-habit-check ${checked ? "is-done" : ""} ${d.isToday ? "is-today" : ""}" data-habit-id="${escapeHtml(h.id)}" data-day-key="${escapeHtml(d.key)}" aria-pressed="${checked}" title="${escapeHtml(h.name)} (${escapeHtml(d.key)})">${checked ? "✓" : ""}</button></td>`;
              })
              .join("");

            return `
              <tr>
                <td class="ai-habit-name-td">
                  <div class="ai-habit-name-wrap">
                    <span class="ai-habit-name">${escapeHtml(h.name)}</span>
                    <span class="ai-habit-streak" title="連続達成日数">🔥${streak}日</span>
                    <button type="button" class="ai-pill-del" data-del-habit="${escapeHtml(h.id)}" aria-label="削除">✕</button>
                  </div>
                </td>
                ${cells}
              </tr>`;
          })
          .join("");

        tableEl.innerHTML = `
          <div class="ai-habit-scroll">
            <table class="ai-habit-grid">
              <thead>
                <tr>
                  <th class="ai-habit-name-th">習慣</th>
                  ${headerCols}
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>`;
      }

      if (aiBox && aiBody) {
        if (state.feedbackText) {
          aiBox.hidden = false;
          aiBody.innerHTML = `<div class="ai-result-meta">AI コーチフィードバック（${escapeHtml(formatShortTime(state.feedbackAt))}）</div><div class="ai-result-text">${formatAiText(state.feedbackText)}</div>`;
        } else {
          aiBox.hidden = true;
          aiBody.innerHTML = "";
        }
      }
    }

    async function analyzeWithAi() {
      if (busy) return;
      if (!state.habits.length) {
        showBanner("aiHabitErrorBanner", "先に習慣を1件以上登録してチェックを付けてください");
        return;
      }
      busy = true;
      showBanner("aiHabitErrorBanner", "");
      const btn = document.getElementById("aiHabitAnalyzeBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "✨ 分析中...";
      }

      try {
        const days14 = getRecentDays(14);
        const weekdayStats = WEEKDAYS_JA.map((w) => ({ w, done: 0, total: 0 }));

        const habitSummary = state.habits
          .map((h) => {
            let done14 = 0;
            days14.forEach((d) => {
              const dt = new Date(`${d.key}T00:00:00`);
              const wd = weekdayStats[dt.getDay()];
              wd.total++;
              if (h.logs && h.logs[d.key]) {
                done14++;
                wd.done++;
              }
            });
            const rate = Math.round((done14 / days14.length) * 100);
            const streak = calcStreak(h.logs || {});
            return `- ${h.name}: 直近14日 ${done14}/14 (${rate}%), 連続 ${streak}日`;
          })
          .join("\n");

        const wdLine = weekdayStats
          .map((x) => `${x.w}曜:${x.total ? Math.round((x.done / x.total) * 100) : 0}%`)
          .join(" / ");

        const res = await callGasAi({
          systemPrompt:
            "あなたは前向きで実践的な行動習慣コーチです。数値の傾向から、押し付けがましくなく続けやすい具体アドバイスを日本語で簡潔に返します。",
          prompt: `以下の直近14日間の習慣記録を分析し、\n1. よく続いている強み（1〜2行）\n2. 崩れやすい曜日やパターン（1〜2行）\n3. 来週の達成率を上げる小さな工夫（2〜3個）\nを簡潔にまとめてください。\n\n【習慣別】\n${habitSummary}\n\n【曜日別達成率】\n${wdLine}`,
          temperature: 0.5,
          maxOutputTokens: 900,
        });

        state.feedbackText = res.text;
        state.feedbackAt = res.updatedAt || new Date().toISOString();
        save();
        render();
        notify("習慣のAIフィードバックを生成しました");
      } catch (err) {
        showBanner("aiHabitErrorBanner", err.message || "AI分析に失敗しました");
      } finally {
        busy = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = "✨ AI フィードバック";
        }
      }
    }

    function init() {
      load();
      render();

      document.getElementById("aiHabitAddForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const input = document.getElementById("aiHabitNameInput");
        const name = String(input?.value || "").trim();
        if (!name) return;
        showBanner("aiHabitErrorBanner", "");
        state.habits.push({
          id: `hab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: name.slice(0, 32),
          logs: {},
        });
        save();
        render();
        if (input) input.value = "";
        notify(`習慣「${name}」を追加しました`);
      });

      document.getElementById("aiHabitTable")?.addEventListener("click", (e) => {
        const delBtn = e.target.closest("[data-del-habit]");
        if (delBtn) {
          const id = delBtn.dataset.delHabit;
          state.habits = state.habits.filter((h) => h.id !== id);
          save();
          render();
          return;
        }
        const checkBtn = e.target.closest("[data-habit-id]");
        if (checkBtn) {
          const id = checkBtn.dataset.habitId;
          const dayKey = checkBtn.dataset.dayKey;
          const habit = state.habits.find((h) => h.id === id);
          if (!habit) return;
          if (!habit.logs) habit.logs = {};
          if (habit.logs[dayKey]) {
            delete habit.logs[dayKey];
          } else {
            habit.logs[dayKey] = true;
          }
          save();
          render();
        }
      });

      document.getElementById("aiHabitAnalyzeBtn")?.addEventListener("click", analyzeWithAi);
    }

    return { init };
  })();

  // ============================================================
  // 22. あとで読む消化コーチ（URLライブラリ連携）
  // ============================================================
  const ReadCoach = (() => {
    let state = {
      readIds: [],
      pickId: "",
      pickUrl: "",
      pickTitle: "",
      pickReason: "",
      pickedAt: "",
    };
    let busy = false;

    function load() {
      try {
        const raw = JSON.parse(localStorage.getItem(READCOACH_STORAGE_KEY));
        if (raw && typeof raw === "object") {
          state = {
            readIds: Array.isArray(raw.readIds) ? raw.readIds : [],
            pickId: String(raw.pickId || ""),
            pickUrl: String(raw.pickUrl || ""),
            pickTitle: String(raw.pickTitle || ""),
            pickReason: String(raw.pickReason || ""),
            pickedAt: String(raw.pickedAt || ""),
          };
        }
      } catch {
        // 初期状態維持
      }
    }

    function save() {
      try {
        localStorage.setItem(READCOACH_STORAGE_KEY, JSON.stringify(state));
      } catch {
        notify("消化コーチの保存に失敗しました");
      }
    }

    function getUnreadCandidates() {
      let urls = [];
      try {
        const parsed = JSON.parse(localStorage.getItem(URL_LIBRARY_KEY) || "[]");
        if (Array.isArray(parsed)) urls = parsed;
      } catch {
        urls = [];
      }
      const readSet = new Set(state.readIds);
      return urls
        .filter((u) => u && u.url && (u.folder || "main") !== "archived" && !readSet.has(u.id))
        .sort((a, b) => {
          const ca = Number(a.clicks) || 0;
          const cb = Number(b.clicks) || 0;
          if (ca !== cb) return ca - cb; // 未クリック優先
          return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0); // 古く放置されたものを優先
        });
    }

    function render() {
      const metaEl = document.getElementById("aiReadMeta");
      const pickCard = document.getElementById("aiReadPickCard");
      const queueEl = document.getElementById("aiReadQueueList");
      if (!pickCard || !queueEl) return;

      const candidates = getUnreadCandidates();
      const unopened = candidates.filter((u) => (Number(u.clicks) || 0) === 0).length;
      let existingUrlIds = new Set();
      try {
        const parsed = JSON.parse(localStorage.getItem(URL_LIBRARY_KEY) || "[]");
        if (Array.isArray(parsed)) existingUrlIds = new Set(parsed.map((u) => u && u.id).filter(Boolean));
      } catch {
        // 無視
      }
      const validReadCount = state.readIds.filter((id) => existingUrlIds.has(id)).length;

      if (metaEl) {
        metaEl.textContent = `未読候補 ${candidates.length}件（未開 ${unopened}件）・読了 ${validReadCount}件`;
      }

      if (state.pickTitle && state.pickUrl) {
        pickCard.hidden = false;
        pickCard.innerHTML = `
          <div class="ai-result-meta">今日読むべき1本（${escapeHtml(formatShortTime(state.pickedAt))}）</div>
          <a class="ai-read-pick-title" href="${escapeHtml(state.pickUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(state.pickTitle)} ↗</a>
          <div class="ai-result-text">${formatAiText(state.pickReason)}</div>
          <div class="ai-pick-actions">
            <a class="ai-btn-sub" href="${escapeHtml(state.pickUrl)}" target="_blank" rel="noopener noreferrer">記事を開く ↗</a>
            <button type="button" class="ai-btn-primary" id="aiReadMarkDoneBtn">✓ 読了にする</button>
          </div>`;
      } else {
        pickCard.hidden = true;
        pickCard.innerHTML = "";
      }

      if (!candidates.length) {
        queueEl.innerHTML = `<p class="ai-empty-hint">URLライブラリに未読記事がありません。URLライブラリに記事を保存すると、ここから消化候補を提案します。</p>`;
      } else {
        queueEl.innerHTML = candidates
          .slice(0, 5)
          .map((u) => {
            const cats = Array.isArray(u.categories) ? u.categories.join(", ") : "";
            const ageDays = u.createdAt ? Math.max(0, Math.floor((Date.now() - Number(u.createdAt)) / 86400000)) : 0;
            const badge = (Number(u.clicks) || 0) === 0 ? "未開" : `${u.clicks}回`;
            return `
              <div class="ai-queue-row">
                <a class="ai-queue-link" href="${escapeHtml(u.url)}" target="_blank" rel="noopener noreferrer">
                  <span class="ai-queue-title">${escapeHtml(u.title || u.url)}</span>
                  <span class="ai-queue-sub">${escapeHtml(badge)}${ageDays ? ` ・ ${ageDays}日前` : ""}${cats ? ` ・ ${escapeHtml(cats)}` : ""}</span>
                </a>
                <button type="button" class="ai-chip-btn" data-read-done="${escapeHtml(u.id)}" title="読了にする">✓ 読了</button>
              </div>`;
          })
          .join("");
      }
    }

    function markRead(id) {
      if (!id) return;
      if (!state.readIds.includes(id)) {
        state.readIds.push(id);
      }
      if (state.pickId === id) {
        state.pickId = "";
        state.pickUrl = "";
        state.pickTitle = "";
        state.pickReason = "";
        state.pickedAt = "";
      }
      save();
      render();
      notify("読了にしました！");
    }

    async function recommendOne() {
      if (busy) return;
      const candidates = getUnreadCandidates();
      if (!candidates.length) {
        showBanner("aiReadErrorBanner", "URLライブラリに未読のURLがありません。先にURLを保存してください");
        return;
      }

      busy = true;
      showBanner("aiReadErrorBanner", "");
      const btn = document.getElementById("aiReadRecommendBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "✨ 選定中...";
      }

      try {
        // 前回と同じものを避ける（候補が2件以上ある場合）
        let pool = candidates.slice(0, 12);
        if (pool.length > 1 && state.pickId) {
          pool = pool.filter((u) => u.id !== state.pickId);
        }
        const listText = pool
          .map((u, idx) => {
            const cats = Array.isArray(u.categories) ? u.categories.join("/") : "";
            const days = u.createdAt ? Math.max(0, Math.floor((Date.now() - Number(u.createdAt)) / 86400000)) : 0;
            return `${idx + 1}. タイトル: ${u.title || u.url} | カテゴリ: ${cats || "なし"} | 未開/閲覧: ${u.clicks || 0}回 | 経過: ${days}日`;
          })
          .join("\n");

        const res = await callGasAi({
          systemPrompt:
            "あなたは情報収集とインプット消化のコーチです。ユーザーの『あとで読む』リストから今日読むべき1本を選び、すぐ読みたくなる理由と読むときの観点を日本語で簡潔に伝えます。",
          prompt: `以下の未読URLリストから「今日読むべき1本」を1つだけ選んでください。\n1行目は必ず「選択番号: 数字」（例: 選択番号: 2）だけを書いてください。\n2行目以降に以下を簡潔に書いてください：\n- **今読むべき理由**（2行以内）\n- **5分で吸収するチェックポイント**（箇条書き2〜3点）\n\n【未読リスト】\n${listText}`,
          temperature: 0.5,
          maxOutputTokens: 700,
        });

        const text = res.text || "";
        const m = text.match(/選択番号\s*[:：]\s*(\d+)/);
        const idx = m ? Math.max(0, Math.min(pool.length - 1, Number(m[1]) - 1)) : 0;
        const chosen = pool[idx] || pool[0];
        const cleanedReason = text.replace(/^選択番号\s*[:：]\s*\d+\s*\n?/m, "").trim();

        state.pickId = chosen.id;
        state.pickUrl = chosen.url;
        state.pickTitle = chosen.title || chosen.url;
        state.pickReason = cleanedReason || text;
        state.pickedAt = res.updatedAt || new Date().toISOString();
        save();
        render();
        notify("今日読むべき1本を選びました");
      } catch (err) {
        showBanner("aiReadErrorBanner", err.message || "AI推薦に失敗しました");
      } finally {
        busy = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = "✨ 今日読む1本を推薦";
        }
      }
    }

    function init() {
      load();
      render();

      document.getElementById("aiReadRecommendBtn")?.addEventListener("click", recommendOne);
      document.getElementById("aiReadRefreshBtn")?.addEventListener("click", () => {
        render();
        notify("URLライブラリと同期しました");
      });

      document.getElementById("aiReadPickCard")?.addEventListener("click", (e) => {
        if (e.target.closest("#aiReadMarkDoneBtn")) {
          markRead(state.pickId);
        }
      });

      document.getElementById("aiReadQueueList")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-read-done]");
        if (btn) markRead(btn.dataset.readDone);
      });
    }

    return { init };
  })();

  // ============================================================
  // 34. アイデアガチャ（過去メモ・URL・動画の再発見）
  // ============================================================
  const IdeaGacha = (() => {
    let state = {
      pickedSeeds: [],
      ideaText: "",
      ideaAt: "",
      history: [],
    };
    let busy = false;

    function load() {
      try {
        const raw = JSON.parse(localStorage.getItem(GACHA_STORAGE_KEY));
        if (raw && typeof raw === "object") {
          state = {
            pickedSeeds: Array.isArray(raw.pickedSeeds) ? raw.pickedSeeds : [],
            ideaText: String(raw.ideaText || ""),
            ideaAt: String(raw.ideaAt || ""),
            history: Array.isArray(raw.history) ? raw.history : [],
          };
        }
      } catch {
        // 初期状態維持
      }
    }

    function save() {
      try {
        localStorage.setItem(GACHA_STORAGE_KEY, JSON.stringify(state));
      } catch {
        notify("アイデアガチャの保存に失敗しました");
      }
    }

    function collectSeeds() {
      const seeds = [];

      // クイックメモを段落・箇条書き単位で抽出
      try {
        const memo = localStorage.getItem(MEMO_STORAGE_KEY) || "";
        memo
          .split(/\n+/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 6 && !/^【(?:アイデアガチャ|AI壁打ち|意思決定)/.test(s))
          .forEach((line) => {
            seeds.push({ type: "メモ", title: line.slice(0, 140), url: "" });
          });
      } catch {
        // 無視
      }

      // URLライブラリ
      try {
        const urls = JSON.parse(localStorage.getItem(URL_LIBRARY_KEY) || "[]");
        if (Array.isArray(urls)) {
          urls.forEach((u) => {
            if (u && (u.title || u.url)) {
              seeds.push({ type: "URL", title: u.title || u.url, url: u.url || "" });
            }
          });
        }
      } catch {
        // 無視
      }

      // 動画管理
      try {
        const videos = JSON.parse(localStorage.getItem(VIDEO_LIBRARY_KEY) || "[]");
        if (Array.isArray(videos)) {
          videos.forEach((v) => {
            if (v && (v.title || v.url)) {
              seeds.push({ type: "動画", title: v.title || v.url, url: v.url || "" });
            }
          });
        }
      } catch {
        // 無視
      }

      return seeds;
    }

    function drawRandomSeeds() {
      const all = collectSeeds();
      if (!all.length) return [];
      const shuffled = [...all].sort(() => Math.random() - 0.5);
      return shuffled.slice(0, Math.min(2, shuffled.length));
    }

    function render() {
      const metaEl = document.getElementById("aiGachaMeta");
      const seedsEl = document.getElementById("aiGachaSeeds");
      const resultBox = document.getElementById("aiGachaResultBox");
      const resultBody = document.getElementById("aiGachaResultBody");
      const saveMemoBtn = document.getElementById("aiGachaSaveMemoBtn");
      const histEl = document.getElementById("aiGachaHistory");
      if (!seedsEl || !resultBox) return;

      const totalSeeds = collectSeeds().length;
      if (metaEl) {
        metaEl.textContent = `素材プール ${totalSeeds}件（メモ・URL・動画）`;
      }

      if (!state.pickedSeeds.length) {
        seedsEl.innerHTML = `<p class="ai-empty-hint">「🎲 ガチャを引く」を押すと、過去のメモや保存URLからランダムに素材を拾って新しい活用案を提案します。</p>`;
      } else {
        seedsEl.innerHTML = state.pickedSeeds
          .map(
            (s) => `
            <div class="ai-seed-card">
              <span class="ai-seed-type">${escapeHtml(s.type)}</span>
              ${
                s.url
                  ? `<a class="ai-seed-title" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title)} ↗</a>`
                  : `<span class="ai-seed-title">${escapeHtml(s.title)}</span>`
              }
            </div>`
          )
          .join("");
      }

      if (state.ideaText) {
        resultBox.hidden = false;
        resultBody.innerHTML = `<div class="ai-result-meta">AI 活用アイデア（${escapeHtml(formatShortTime(state.ideaAt))}）</div><div class="ai-result-text">${formatAiText(state.ideaText)}</div>`;
        if (saveMemoBtn) saveMemoBtn.hidden = false;
      } else {
        resultBox.hidden = true;
        resultBody.innerHTML = "";
        if (saveMemoBtn) saveMemoBtn.hidden = true;
      }

      if (histEl) {
        if (!state.history.length) {
          histEl.hidden = true;
          histEl.innerHTML = "";
        } else {
          histEl.hidden = false;
          histEl.innerHTML = `<div class="ai-sub-label">最近のガチャ履歴</div>` + state.history
            .slice(0, 4)
            .map(
              (h, idx) => `
              <button type="button" class="ai-hist-item" data-gacha-hist="${idx}">
                <span class="ai-hist-title">${escapeHtml(h.preview)}</span>
                <span class="ai-hist-date">${escapeHtml(formatShortTime(h.at))}</span>
              </button>`
            )
            .join("");
        }
      }
    }

    async function spinGacha(useExistingSeeds = false) {
      if (busy) return;
      const seeds = useExistingSeeds && state.pickedSeeds.length ? state.pickedSeeds : drawRandomSeeds();
      if (!seeds.length) {
        showBanner("aiGachaErrorBanner", "素材がまだありません。クイックメモ・URLライブラリ・動画管理のいずれかに1件以上登録してください");
        return;
      }

      busy = true;
      showBanner("aiGachaErrorBanner", "");
      state.pickedSeeds = seeds;
      render();

      const btn = document.getElementById("aiGachaSpinBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "🎲 発想中...";
      }

      try {
        const seedLines = seeds.map((s, i) => `${i + 1}. [${s.type}] ${s.title}`).join("\n");
        const res = await callGasAi({
          systemPrompt:
            "あなたは発想力豊かな企画参謀です。過去のメモや保存リンクの断片から、今のWebサイト運営・SEO・AI自動化・日常改善にすぐ活かせる具体的なアイデアを日本語で1つ提案します。",
          prompt: `以下の過去素材（1〜2件）を掛け合わせるか再解釈して、今すぐ試せる新しいアイデアを1つ提案してください。\n構成：\n- **アイデア名**（キャッチーに1行）\n- **狙い・価値**（2行以内）\n- **最初の15分でやること**（具体的な最初の一歩を1〜2点）\n\n【抽選された過去素材】\n${seedLines}`,
          temperature: 0.85,
          maxOutputTokens: 700,
        });

        state.ideaText = res.text;
        state.ideaAt = res.updatedAt || new Date().toISOString();
        const preview = (res.text.split("\n").find((l) => l.trim()) || "アイデア").replace(/[*#]/g, "").trim().slice(0, 46);
        state.history.unshift({
          seeds,
          text: res.text,
          at: state.ideaAt,
          preview,
        });
        state.history = state.history.slice(0, 6);
        save();
        render();
        notify("新しいアイデアを引き当てました！");
      } catch (err) {
        showBanner("aiGachaErrorBanner", err.message || "アイデア生成に失敗しました");
      } finally {
        busy = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = "🎲 ガチャを引く";
        }
      }
    }

    function appendToQuickMemo() {
      if (!state.ideaText) return;
      const cur = localStorage.getItem(MEMO_STORAGE_KEY) || "";
      const stamp = formatShortTime(new Date().toISOString());
      const block = `\n\n【アイデアガチャ ${stamp}】\n${state.ideaText}`;
      const next = (cur + block).trim();
      try {
        localStorage.setItem(MEMO_STORAGE_KEY, next);
        const ta = document.getElementById("quickMemoInput");
        if (ta) ta.value = next;
        notify("クイックメモに追記しました");
      } catch {
        notify("クイックメモへの保存に失敗しました");
      }
    }

    function init() {
      load();
      render();

      document.getElementById("aiGachaSpinBtn")?.addEventListener("click", () => spinGacha(false));
      document.getElementById("aiGachaShuffleBtn")?.addEventListener("click", () => {
        const seeds = drawRandomSeeds();
        if (!seeds.length) {
          showBanner("aiGachaErrorBanner", "素材がまだありません。メモやURLを登録してからお試しください");
          return;
        }
        showBanner("aiGachaErrorBanner", "");
        state.pickedSeeds = seeds;
        save();
        render();
      });
      document.getElementById("aiGachaSaveMemoBtn")?.addEventListener("click", appendToQuickMemo);

      document.getElementById("aiGachaHistory")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-gacha-hist]");
        if (!btn) return;
        const item = state.history[Number(btn.dataset.gachaHist)];
        if (!item) return;
        state.pickedSeeds = item.seeds || [];
        state.ideaText = item.text || "";
        state.ideaAt = item.at || "";
        save();
        render();
      });
    }

    return { init };
  })();

  // ============================================================
  // 25 & 26. AI 思考ボード（タブ切替：壁打ち・ブレスト / 意思決定マトリクス）
  // ============================================================
  const ThinkingBoard = (() => {
    let state = {
      activeTab: "brainstorm", // "brainstorm" | "matrix"
      brainTheme: "",
      brainResult: "",
      brainAt: "",
      brainHistory: [],
      matrixTopic: "",
      matrixOptions: "",
      matrixCriteria: "効果, 手間・コスト, 即効性",
      matrixResult: "",
      matrixAt: "",
      matrixHistory: [],
    };
    let busy = false;

    function load() {
      try {
        const raw = JSON.parse(localStorage.getItem(THINKING_STORAGE_KEY));
        if (raw && typeof raw === "object") {
          state = {
            activeTab: raw.activeTab === "matrix" ? "matrix" : "brainstorm",
            brainTheme: String(raw.brainTheme || ""),
            brainResult: String(raw.brainResult || ""),
            brainAt: String(raw.brainAt || ""),
            brainHistory: Array.isArray(raw.brainHistory) ? raw.brainHistory : [],
            matrixTopic: String(raw.matrixTopic || ""),
            matrixOptions: String(raw.matrixOptions || ""),
            matrixCriteria: String(raw.matrixCriteria || "効果, 手間・コスト, 即効性"),
            matrixResult: String(raw.matrixResult || ""),
            matrixAt: String(raw.matrixAt || ""),
            matrixHistory: Array.isArray(raw.matrixHistory) ? raw.matrixHistory : [],
          };
        }
      } catch {
        // 初期状態維持
      }
    }

    function save() {
      try {
        localStorage.setItem(THINKING_STORAGE_KEY, JSON.stringify(state));
      } catch {
        notify("AI思考ボードの保存に失敗しました");
      }
    }

    function appendMemo(titleLabel, content) {
      if (!content) return;
      const cur = localStorage.getItem(MEMO_STORAGE_KEY) || "";
      const stamp = formatShortTime(new Date().toISOString());
      const block = `\n\n【${titleLabel} ${stamp}】\n${content}`;
      const next = (cur + block).trim();
      try {
        localStorage.setItem(MEMO_STORAGE_KEY, next);
        const ta = document.getElementById("quickMemoInput");
        if (ta) ta.value = next;
        notify("クイックメモに追記しました");
      } catch {
        notify("クイックメモへの保存に失敗しました");
      }
    }

    function render() {
      const tabBrain = document.getElementById("aiThinkTabBrain");
      const tabMatrix = document.getElementById("aiThinkTabMatrix");
      const paneBrain = document.getElementById("aiThinkPaneBrain");
      const paneMatrix = document.getElementById("aiThinkPaneMatrix");
      if (!paneBrain || !paneMatrix) return;

      const isBrain = state.activeTab !== "matrix";
      tabBrain?.classList.toggle("is-active", isBrain);
      tabMatrix?.classList.toggle("is-active", !isBrain);
      tabBrain?.setAttribute("aria-selected", String(isBrain));
      tabMatrix?.setAttribute("aria-selected", String(!isBrain));
      paneBrain.hidden = !isBrain;
      paneMatrix.hidden = isBrain;

      // 壁打ち結果・履歴
      const brainBox = document.getElementById("aiBrainResultBox");
      const brainBody = document.getElementById("aiBrainResultBody");
      const brainSaveBtn = document.getElementById("aiBrainSaveMemoBtn");
      const brainHistEl = document.getElementById("aiBrainHistory");
      if (brainBox && brainBody) {
        if (state.brainResult) {
          brainBox.hidden = false;
          brainBody.innerHTML = `<div class="ai-result-meta">壁打ち結果（${escapeHtml(formatShortTime(state.brainAt))}）</div><div class="ai-result-text">${formatAiText(state.brainResult)}</div>`;
          if (brainSaveBtn) brainSaveBtn.hidden = false;
        } else {
          brainBox.hidden = true;
          brainBody.innerHTML = "";
          if (brainSaveBtn) brainSaveBtn.hidden = true;
        }
      }
      if (brainHistEl) {
        if (!state.brainHistory.length) {
          brainHistEl.hidden = true;
          brainHistEl.innerHTML = "";
        } else {
          brainHistEl.hidden = false;
          brainHistEl.innerHTML =
            `<div class="ai-sub-label">最近の壁打ち履歴</div>` +
            state.brainHistory
              .slice(0, 4)
              .map(
                (h, i) => `
                <button type="button" class="ai-hist-item" data-brain-hist="${i}">
                  <span class="ai-hist-title">${escapeHtml(h.theme)}</span>
                  <span class="ai-hist-date">${escapeHtml(formatShortTime(h.at))}</span>
                </button>`
              )
              .join("");
        }
      }

      // 意思決定マトリクス結果・履歴
      const matBox = document.getElementById("aiMatrixResultBox");
      const matBody = document.getElementById("aiMatrixResultBody");
      const matSaveBtn = document.getElementById("aiMatrixSaveMemoBtn");
      const matHistEl = document.getElementById("aiMatrixHistory");
      if (matBox && matBody) {
        if (state.matrixResult) {
          matBox.hidden = false;
          matBody.innerHTML = `<div class="ai-result-meta">比較マトリクス（${escapeHtml(formatShortTime(state.matrixAt))}）</div><div class="ai-result-text">${formatAiText(state.matrixResult)}</div>`;
          if (matSaveBtn) matSaveBtn.hidden = false;
        } else {
          matBox.hidden = true;
          matBody.innerHTML = "";
          if (matSaveBtn) matSaveBtn.hidden = true;
        }
      }
      if (matHistEl) {
        if (!state.matrixHistory.length) {
          matHistEl.hidden = true;
          matHistEl.innerHTML = "";
        } else {
          matHistEl.hidden = false;
          matHistEl.innerHTML =
            `<div class="ai-sub-label">最近の比較履歴</div>` +
            state.matrixHistory
              .slice(0, 4)
              .map(
                (h, i) => `
                <button type="button" class="ai-hist-item" data-matrix-hist="${i}">
                  <span class="ai-hist-title">${escapeHtml(h.label)}</span>
                  <span class="ai-hist-date">${escapeHtml(formatShortTime(h.at))}</span>
                </button>`
              )
              .join("");
        }
      }
    }

    async function runBrainstorm() {
      if (busy) return;
      const input = document.getElementById("aiBrainThemeInput");
      const theme = String(input?.value || "").trim();
      if (!theme) {
        showBanner("aiThinkErrorBanner", "壁打ちしたいテーマや企画案を入力してください");
        return;
      }

      busy = true;
      showBanner("aiThinkErrorBanner", "");
      const btn = document.getElementById("aiBrainRunBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "✨ 思考中...";
      }

      try {
        const res = await callGasAi({
          systemPrompt:
            "あなたは鋭い視点を持つ戦略アドバイザーです。ユーザーの案をただ肯定するのではなく、思考を深めるための3つの異なる視点を簡潔かつ建設的に提示します。",
          prompt: `以下のテーマについて、次の3つの観点で壁打ちフィードバックを返してください（各2〜3行で簡潔に）：\n### 1. 逆の視点（あえて反対側から見ると）\n### 2. 見落としやすいリスク・落とし穴\n### 3. 別アプローチ・もっと小さく試す案\n\n最後に「次に検証すべき問い」を1つだけ添えてください。\n\n【テーマ】\n${theme}`,
          temperature: 0.7,
          maxOutputTokens: 1000,
        });

        state.brainTheme = theme;
        state.brainResult = res.text;
        state.brainAt = res.updatedAt || new Date().toISOString();
        state.brainHistory.unshift({
          theme: theme.slice(0, 48),
          fullTheme: theme,
          result: res.text,
          at: state.brainAt,
        });
        state.brainHistory = state.brainHistory.slice(0, 5);
        save();
        render();
        notify("3視点の壁打ち結果を生成しました");
      } catch (err) {
        showBanner("aiThinkErrorBanner", err.message || "壁打ち生成に失敗しました");
      } finally {
        busy = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = "✨ 3視点で壁打ち";
        }
      }
    }

    async function runMatrix() {
      if (busy) return;
      const topicEl = document.getElementById("aiMatrixTopicInput");
      const optsEl = document.getElementById("aiMatrixOptionsInput");
      const critEl = document.getElementById("aiMatrixCriteriaInput");

      const topic = String(topicEl?.value || "").trim();
      const rawOpts = String(optsEl?.value || "").trim();
      const criteria = String(critEl?.value || "").trim() || "効果, 手間・コスト, 即効性";
      const options = rawOpts
        .split(/[\n,、]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 4);

      if (options.length < 2) {
        showBanner("aiThinkErrorBanner", "比較する選択肢を2つ以上入力してください（改行またはカンマ区切り）");
        return;
      }

      busy = true;
      showBanner("aiThinkErrorBanner", "");
      const btn = document.getElementById("aiMatrixRunBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "⚖ 比較中...";
      }

      try {
        const res = await callGasAi({
          systemPrompt:
            "あなたはロジカルな意思決定コンサルタントです。複数の選択肢を客観的に比較し、迷わず選べるように整理します。",
          prompt: `以下の選択肢を比較し、意思決定マトリクスを作成してください。\n構成：\n### 各案の評価（${criteria} を ◎/○/△ で評価＋メリット・デメリット各1行）\n### 総合おすすめと決め手（どれをどんな条件なら選ぶべきか、3行以内で明確に結論を出す）\n\n【判断テーマ】${topic || "指定なし"}\n【選択肢】\n${options.map((o, i) => `${i + 1}. ${o}`).join("\n")}\n【重視する軸】${criteria}`,
          temperature: 0.4,
          maxOutputTokens: 1100,
        });

        state.matrixTopic = topic;
        state.matrixOptions = rawOpts;
        state.matrixCriteria = criteria;
        state.matrixResult = res.text;
        state.matrixAt = res.updatedAt || new Date().toISOString();
        state.matrixHistory.unshift({
          label: (topic || options.join(" vs ")).slice(0, 48),
          topic,
          options: rawOpts,
          criteria,
          result: res.text,
          at: state.matrixAt,
        });
        state.matrixHistory = state.matrixHistory.slice(0, 5);
        save();
        render();
        notify("意思決定マトリクスを作成しました");
      } catch (err) {
        showBanner("aiThinkErrorBanner", err.message || "比較表の作成に失敗しました");
      } finally {
        busy = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = "⚖ 比較表を作成";
        }
      }
    }

    function init() {
      load();

      const brainInput = document.getElementById("aiBrainThemeInput");
      if (brainInput && state.brainTheme) brainInput.value = state.brainTheme;
      const topicEl = document.getElementById("aiMatrixTopicInput");
      if (topicEl && state.matrixTopic) topicEl.value = state.matrixTopic;
      const optsEl = document.getElementById("aiMatrixOptionsInput");
      if (optsEl && state.matrixOptions) optsEl.value = state.matrixOptions;
      const critEl = document.getElementById("aiMatrixCriteriaInput");
      if (critEl && state.matrixCriteria) critEl.value = state.matrixCriteria;

      render();

      document.getElementById("aiThinkTabBrain")?.addEventListener("click", () => {
        showBanner("aiThinkErrorBanner", "");
        state.activeTab = "brainstorm";
        save();
        render();
      });

      document.getElementById("aiThinkTabMatrix")?.addEventListener("click", () => {
        showBanner("aiThinkErrorBanner", "");
        state.activeTab = "matrix";
        save();
        render();
      });

      document.getElementById("aiBrainForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        runBrainstorm();
      });

      document.getElementById("aiMatrixForm")?.addEventListener("submit", (e) => {
        e.preventDefault();
        runMatrix();
      });

      document.getElementById("aiBrainSaveMemoBtn")?.addEventListener("click", () => {
        appendMemo(`AI壁打ち: ${state.brainTheme.slice(0, 20)}`, state.brainResult);
      });

      document.getElementById("aiMatrixSaveMemoBtn")?.addEventListener("click", () => {
        appendMemo(`意思決定: ${(state.matrixTopic || "比較").slice(0, 20)}`, state.matrixResult);
      });

      document.getElementById("aiBrainHistory")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-brain-hist]");
        if (!btn) return;
        const item = state.brainHistory[Number(btn.dataset.brainHist)];
        if (!item) return;
        state.brainTheme = item.fullTheme || item.theme;
        state.brainResult = item.result;
        state.brainAt = item.at;
        const inp = document.getElementById("aiBrainThemeInput");
        if (inp) inp.value = state.brainTheme;
        save();
        render();
      });

      document.getElementById("aiMatrixHistory")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-matrix-hist]");
        if (!btn) return;
        const item = state.matrixHistory[Number(btn.dataset.matrixHist)];
        if (!item) return;
        state.matrixTopic = item.topic || "";
        state.matrixOptions = item.options || "";
        state.matrixCriteria = item.criteria || "効果, 手間・コスト, 即効性";
        state.matrixResult = item.result;
        state.matrixAt = item.at;
        const t = document.getElementById("aiMatrixTopicInput");
        const o = document.getElementById("aiMatrixOptionsInput");
        const c = document.getElementById("aiMatrixCriteriaInput");
        if (t) t.value = state.matrixTopic;
        if (o) o.value = state.matrixOptions;
        if (c) c.value = state.matrixCriteria;
        save();
        render();
      });
    }

    return { init };
  })();

  // ============================================================
  // AI 使用量モニター（Gemini 4 Neon / GPT 6.3 Astra クォータ％ ＋ API自動取得）
  // ============================================================
  const UsageMonitor = (() => {
    let state = {
      jpyPerUsd: 155,
      geminiBudgetJpy: 1000,
      geminiDailyLimit: 1000,
      chatgptBudgetJpy: 3000,
      quota: {
        neon: { pct: 0, resetAt: 0, updatedAt: "", meta: "", source: "" },
        astra: { pct: 0, resetAt: 0, updatedAt: "", meta: "", source: "" },
      },
      remote: null,
      fetchedAt: "",
    };
    let busy = false;
    let countdownTimer = null;
    let quotaPushTimers = {};

    function load() {
      try {
        const raw = JSON.parse(localStorage.getItem(USAGE_STORAGE_KEY));
        if (raw && typeof raw === "object") {
          const q = raw.quota && typeof raw.quota === "object" ? raw.quota : {};
          const normQ = (item) => ({
            pct: Math.min(100, Math.max(0, Math.round(Number(item && item.pct) || 0))),
            resetAt: Number(item && item.resetAt) || 0,
            updatedAt: String((item && item.updatedAt) || ""),
            meta: String((item && item.meta) || ""),
            source: String((item && item.source) || ""),
          });
          state = {
            jpyPerUsd: Math.max(50, Math.min(500, Number(raw.jpyPerUsd) || 155)),
            geminiBudgetJpy: Math.max(0, Number(raw.geminiBudgetJpy) || 1000),
            geminiDailyLimit: Math.max(1, Number(raw.geminiDailyLimit) || 1000),
            chatgptBudgetJpy: Math.max(0, Number(raw.chatgptBudgetJpy) || 3000),
            quota: {
              neon: normQ(q.neon),
              astra: normQ(q.astra),
            },
            remote: raw.remote || null,
            fetchedAt: String(raw.fetchedAt || ""),
          };
        }
      } catch {
        // 初期状態維持
      }
    }

    function save() {
      try {
        localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(state));
      } catch {
        notify("AI使用量設定の保存に失敗しました");
      }
    }

    function fmtNum(n) {
      return Number(n || 0).toLocaleString("ja-JP");
    }

    function fmtTokens(n) {
      const num = Number(n || 0);
      if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M`;
      if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
      return String(num);
    }

    function fmtJpy(usd) {
      const jpy = Number(usd || 0) * state.jpyPerUsd;
      if (jpy < 1 && jpy > 0) return `¥${jpy.toFixed(2)}`;
      return `¥${Math.round(jpy).toLocaleString("ja-JP")}`;
    }

    function calcPct(used, limit) {
      if (!limit || limit <= 0) return 0;
      return Math.min(100, Math.max(0, (Number(used || 0) / Number(limit)) * 100));
    }

    function fmtPct(pct) {
      if (pct === 0) return "0%";
      if (pct < 0.1) return "<0.1%";
      if (pct < 10) return `${pct.toFixed(1)}%`;
      return `${Math.round(pct)}%`;
    }

    function pctLevel(pct) {
      if (pct >= 90) return "is-danger";
      if (pct >= 70) return "is-warn";
      return "";
    }

    function formatResetCountdown(resetAt) {
      if (!resetAt) return "リセット時刻未設定";
      const diff = resetAt - Date.now();
      if (diff <= 0) return "リセット時刻を過ぎました（0%に戻せます）";
      const mins = Math.ceil(diff / 60000);
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return h > 0 ? `リセットまで あと ${h}時間${m}分` : `リセットまで あと ${m}分`;
    }

    function renderQuotaBlock(key, modelLabel, dotClass) {
      const q = state.quota[key] || { pct: 0, resetAt: 0, updatedAt: "", meta: "", source: "" };
      const pct = Math.min(100, Math.max(0, Math.round(Number(q.pct) || 0)));
      const remain = Math.max(0, 100 - pct);
      const expired = Boolean(q.resetAt && q.resetAt <= Date.now() && pct > 0);
      const resetText = formatResetCountdown(q.resetAt);
      const badgeLabel = q.source === "auto" ? "自動集計" : "手動ゲージ";

      return `
        <div class="ai-usage-card-head">
          <div class="ai-usage-brand"><span class="ai-usage-dot ${dotClass}"></span><strong>${escapeHtml(modelLabel)}</strong></div>
          <span class="ai-usage-model">${escapeHtml(badgeLabel)}</span>
        </div>
        <div class="ai-usage-hero">
          <div class="ai-usage-hero-pct ${pctLevel(pct)}">${pct}%</div>
          <div class="ai-usage-hero-sub">
            <span>上限使用率（残り <strong>${remain}%</strong>）</span>
            ${q.meta ? `<small class="ai-usage-meta-stat">${escapeHtml(q.meta)}</small>` : ""}
            <small class="ai-usage-countdown ${expired ? "is-expired" : ""}">${escapeHtml(resetText)}${q.updatedAt ? ` ・ 更新 ${escapeHtml(formatShortTime(q.updatedAt))}` : ""}</small>
          </div>
        </div>
        <div class="ai-usage-meter"><div class="ai-usage-meter-fill ${dotClass} ${pctLevel(pct)}" style="width:${pct}%"></div></div>
        <div class="ai-quota-slider-row">
          <input type="range" class="ai-quota-slider" min="0" max="100" step="5" value="${pct}" data-quota-slider="${key}" aria-label="${escapeHtml(modelLabel)} 使用率" />
        </div>
        <div class="ai-quota-btn-row">
          <button type="button" class="ai-chip-btn" data-quota-delta="${key}" data-delta="5">＋5%</button>
          <button type="button" class="ai-chip-btn" data-quota-delta="${key}" data-delta="10">＋10%</button>
          <button type="button" class="ai-chip-btn" data-quota-delta="${key}" data-delta="-5">−5%</button>
          <button type="button" class="ai-chip-btn ${expired ? "is-reset-alert" : ""}" data-quota-reset="${key}">0%リセット</button>
          <span class="ai-quota-sep"></span>
          <button type="button" class="ai-chip-btn ai-chip-dim" data-quota-timer="${key}" data-hours="3" title="3時間後にリセット予定をセット">⏱3h</button>
          <button type="button" class="ai-chip-btn ai-chip-dim" data-quota-timer="${key}" data-hours="5" title="5時間後にリセット予定をセット">⏱5h</button>
          <button type="button" class="ai-chip-btn ai-chip-dim" data-quota-timer="${key}" data-hours="midnight" title="翌0:00にリセット予定をセット">⏱翌0時</button>
        </div>`;
    }

    function renderModelChips(models, emptyText) {
      if (!Array.isArray(models) || !models.length) {
        return `<div class="ai-usage-models-empty">${escapeHtml(emptyText)}</div>`;
      }
      const sumTok = models.reduce((s, m) => s + (Number(m.totalTokens) || 0), 0);
      return `<div class="ai-usage-models">${models
        .slice(0, 4)
        .map((m) => {
          const share = sumTok > 0 ? Math.round(((Number(m.totalTokens) || 0) / sumTok) * 100) : 0;
          return `<div class="ai-usage-model-row">
            <span class="ai-usage-model-name">${escapeHtml(m.model)}</span>
            <span class="ai-usage-model-stat">${fmtNum(m.requests)}回 / ${escapeHtml(fmtTokens(m.totalTokens))}${sumTok > 0 ? ` (${share}%)` : ""}</span>
          </div>`;
        })
        .join("")}</div>`;
    }

    function renderMiniBars(items, valueKey, unitLabel) {
      if (!Array.isArray(items) || !items.length) return "";
      const maxVal = Math.max(...items.map((x) => Number(x[valueKey]) || 0), 1);
      return `<div class="ai-usage-bars">${items
        .map((x) => {
          const val = Number(x[valueKey]) || 0;
          const pct = val > 0 ? Math.max(10, Math.round((val / maxVal) * 100)) : 4;
          const label = String(x.date || "").slice(5).replace("-", "/");
          return `
            <div class="ai-usage-bar-col" title="${escapeHtml(x.date)}: ${escapeHtml(String(val))}${escapeHtml(unitLabel)}">
              <div class="ai-usage-bar-track"><div class="ai-usage-bar-fill ${val > 0 ? "is-has" : ""}" style="height:${pct}%"></div></div>
              <span class="ai-usage-bar-lbl">${escapeHtml(label)}</span>
            </div>`;
        })
        .join("")}</div>`;
    }

    function render() {
      const metaEl = document.getElementById("aiUsageMeta");
      const gemCard = document.getElementById("aiUsageGeminiCard");
      const gptCard = document.getElementById("aiUsageChatgptCard");
      if (!gemCard || !gptCard) return;

      const todayKey = getDateKey(0);
      const thisMonth = todayKey.slice(0, 7);

      if (metaEl) {
        metaEl.textContent = state.fetchedAt
          ? `${thisMonth} ・ API最終取得 ${formatShortTime(state.fetchedAt)}`
          : "Gemini 4 Neon / GPT 6.3 Astra 上限％ ＋ API自動集計";
      }

      // --- Gemini 4 Neon ＋ Gemini API カード ---
      const g = state.remote && state.remote.gemini;
      let gemApiHtml = "";
      if (g) {
        const m = g.month || {};
        const td = g.today || {};
        const estJpy = (Number(m.estimatedUsd) || 0) * state.jpyPerUsd;
        const dayPct = calcPct(td.requests || 0, state.geminiDailyLimit);
        const budgetPct = calcPct(estJpy, state.geminiBudgetJpy);
        gemApiHtml = `
          <div class="ai-usage-api-section">
            <div class="ai-usage-api-head">
              <span>API 自動集計（${escapeHtml(g.model || "gemini")}）</span>
              <strong>今日 ${escapeHtml(fmtPct(dayPct))} / 予算 ${escapeHtml(fmtPct(budgetPct))}</strong>
            </div>
            <div class="ai-usage-api-sub">今月 ${fmtNum(m.requests)}回（今日 ${fmtNum(td.requests)}/${fmtNum(state.geminiDailyLimit)}回）・${escapeHtml(fmtTokens(m.totalTokens))} tok・${escapeHtml(fmtJpy(m.estimatedUsd))}</div>
            ${renderModelChips(g.models || [], "API利用なし")}
            ${renderMiniBars(g.recent7 || [], "totalTokens", " tokens")}
          </div>`;
      } else {
        gemApiHtml = `<div class="ai-usage-api-section"><div class="ai-usage-models-empty">「最新を取得」で Gemini API の自動集計も表示</div></div>`;
      }

      gemCard.innerHTML = `
        ${renderQuotaBlock("neon", "Gemini 4 Neon", "is-gemini")}
        ${gemApiHtml}
        <div class="ai-usage-links">
          <a href="https://aistudio.google.com/app/usage" target="_blank" rel="noopener noreferrer">AI Studio 利用状況 ↗</a>
          <a href="https://console.cloud.google.com/billing" target="_blank" rel="noopener noreferrer">GCP 請求 ↗</a>
        </div>`;

      // --- GPT 6.3 Astra ＋ OpenAI API カード ---
      const o = state.remote && state.remote.openai;
      let gptApiHtml = "";
      if (o && o.configured && !o.error) {
        const monthJpy = (Number(o.monthUsd) || 0) * state.jpyPerUsd;
        const budgetPct = calcPct(monthJpy, state.chatgptBudgetJpy);
        gptApiHtml = `
          <div class="ai-usage-api-section">
            <div class="ai-usage-api-head">
              <span>OpenAI API 自動集計</span>
              <strong>予算 ${escapeHtml(fmtPct(budgetPct))}</strong>
            </div>
            <div class="ai-usage-api-sub">${escapeHtml(fmtJpy(o.monthUsd))}（$${Number(o.monthUsd || 0).toFixed(3)} / ¥${fmtNum(state.chatgptBudgetJpy)}）・${fmtNum(o.monthRequests)}回 / ${escapeHtml(fmtTokens(o.monthTokens))} tok</div>
            ${renderModelChips(o.models || [], "今月の OpenAI API 利用はまだありません")}
            ${renderMiniBars(o.recent7 || [], "usd", " USD")}
          </div>`;
      } else if (o && o.error) {
        gptApiHtml = `<div class="ai-usage-api-section"><div class="ai-usage-note is-warn">${escapeHtml(o.error)}</div></div>`;
      } else {
        gptApiHtml = `<div class="ai-usage-api-section"><div class="ai-usage-models-empty">「最新を取得」で OpenAI API の自動集計も表示</div></div>`;
      }

      gptCard.innerHTML = `
        ${renderQuotaBlock("astra", "GPT 6.3 Astra", "is-chatgpt")}
        ${gptApiHtml}
        <div class="ai-usage-links">
          <a href="https://platform.openai.com/usage" target="_blank" rel="noopener noreferrer">OpenAI Usage ↗</a>
          <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">ChatGPT ↗</a>
        </div>`;
    }

    function pushQuotaToGas(key) {
      if (typeof GscApi === "undefined" || !GscApi.isConfigured()) return;
      clearTimeout(quotaPushTimers[key]);
      quotaPushTimers[key] = setTimeout(() => {
        const q = state.quota[key];
        if (!q) return;
        callGasGet("ai_quota_set", { model: key, pct: q.pct, resetAt: q.resetAt }).catch(() => {
          // 画面操作時のバックグラウンド同期失敗は無視（ローカル保存済み）
        });
      }, 300);
    }

    function updateQuota(key, nextPct) {
      if (!state.quota[key]) return;
      state.quota[key].pct = Math.min(100, Math.max(0, Math.round(Number(nextPct) || 0)));
      state.quota[key].updatedAt = new Date().toISOString();
      save();
      render();
      pushQuotaToGas(key);
    }

    function setQuotaTimer(key, hoursVal) {
      if (!state.quota[key]) return;
      if (hoursVal === "midnight") {
        const d = new Date();
        d.setHours(24, 0, 0, 0);
        state.quota[key].resetAt = d.getTime();
      } else {
        const hrs = Math.max(1, Number(hoursVal) || 3);
        state.quota[key].resetAt = Date.now() + hrs * 3600000;
      }
      state.quota[key].updatedAt = new Date().toISOString();
      save();
      render();
      pushQuotaToGas(key);
      notify("リセット予定時刻をセットしました");
    }

    function mergeRemoteQuota(remoteQuota) {
      if (!remoteQuota || typeof remoteQuota !== "object") return;
      ["neon", "astra"].forEach((key) => {
        const rq = remoteQuota[key];
        const lq = state.quota[key];
        if (!rq || !rq.updatedAt) return;
        if (!lq || !lq.updatedAt || rq.updatedAt >= lq.updatedAt) {
          state.quota[key] = {
            pct: Math.min(100, Math.max(0, Math.round(Number(rq.pct) || 0))),
            resetAt: Number(rq.resetAt) || 0,
            updatedAt: String(rq.updatedAt || ""),
            meta: String(rq.meta || ""),
            source: String(rq.source || ""),
          };
        }
      });
    }

    async function refreshUsage(silent = false) {
      if (busy) return;
      busy = true;
      showBanner("aiUsageErrorBanner", "");
      const btn = document.getElementById("aiUsageRefreshBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "取得中...";
      }

      try {
        const json = await callGasGet("ai_usage", {});
        if (json.mode !== "ai_usage") {
          throw new Error("GASが旧バージョンです。Code.gs を再デプロイしてください");
        }
        state.remote = json;
        mergeRemoteQuota(json.quota);
        state.fetchedAt = json.updatedAt || new Date().toISOString();
        save();
        render();
        if (!silent) notify("AI 使用率を更新しました");
      } catch (err) {
        if (!silent) showBanner("aiUsageErrorBanner", err.message || "AI使用量の取得に失敗しました");
      } finally {
        busy = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = "最新を取得";
        }
      }
    }

    function bindCardEvents(cardEl) {
      if (!cardEl) return;
      cardEl.addEventListener("input", (e) => {
        const slider = e.target.closest("[data-quota-slider]");
        if (!slider) return;
        const pct = Math.min(100, Math.max(0, Math.round(Number(slider.value) || 0)));
        const pctEl = cardEl.querySelector(".ai-usage-hero-pct");
        const fillEl = cardEl.querySelector(".ai-usage-meter-fill");
        const remainStrong = cardEl.querySelector(".ai-usage-hero-sub strong");
        if (pctEl) {
          pctEl.textContent = `${pct}%`;
          pctEl.classList.toggle("is-warn", pct >= 70 && pct < 90);
          pctEl.classList.toggle("is-danger", pct >= 90);
        }
        if (fillEl) {
          fillEl.style.width = `${pct}%`;
          fillEl.classList.toggle("is-warn", pct >= 70 && pct < 90);
          fillEl.classList.toggle("is-danger", pct >= 90);
        }
        if (remainStrong) remainStrong.textContent = `${Math.max(0, 100 - pct)}%`;
      });

      cardEl.addEventListener("change", (e) => {
        const slider = e.target.closest("[data-quota-slider]");
        if (!slider) return;
        updateQuota(slider.dataset.quotaSlider, slider.value);
      });

      cardEl.addEventListener("click", (e) => {
        const deltaBtn = e.target.closest("[data-quota-delta]");
        if (deltaBtn) {
          const key = deltaBtn.dataset.quotaDelta;
          const delta = Number(deltaBtn.dataset.delta) || 0;
          updateQuota(key, (state.quota[key]?.pct || 0) + delta);
          return;
        }
        const resetBtn = e.target.closest("[data-quota-reset]");
        if (resetBtn) {
          const key = resetBtn.dataset.quotaReset;
          state.quota[key].pct = 0;
          state.quota[key].resetAt = 0;
          state.quota[key].updatedAt = new Date().toISOString();
          save();
          render();
          pushQuotaToGas(key);
          notify("使用率を 0% にリセットしました");
          return;
        }
        const timerBtn = e.target.closest("[data-quota-timer]");
        if (timerBtn) {
          setQuotaTimer(timerBtn.dataset.quotaTimer, timerBtn.dataset.hours);
        }
      });
    }

    function init() {
      load();

      const gemDailyEl = document.getElementById("aiUsageGemDailyInput");
      const gemBudgetEl = document.getElementById("aiUsageGemBudgetInput");
      const gptBudgetEl = document.getElementById("aiUsageGptBudgetInput");
      const rateEl = document.getElementById("aiUsageRateInput");
      if (gemDailyEl) gemDailyEl.value = String(state.geminiDailyLimit);
      if (gemBudgetEl) gemBudgetEl.value = String(state.geminiBudgetJpy);
      if (gptBudgetEl) gptBudgetEl.value = String(state.chatgptBudgetJpy);
      if (rateEl) rateEl.value = String(state.jpyPerUsd);

      render();

      bindCardEvents(document.getElementById("aiUsageGeminiCard"));
      bindCardEvents(document.getElementById("aiUsageChatgptCard"));

      document.getElementById("aiUsageRefreshBtn")?.addEventListener("click", () => refreshUsage(false));

      const toggleCfgBtn = document.getElementById("aiUsageToggleCfgBtn");
      const cfgForm = document.getElementById("aiUsageCfgForm");
      toggleCfgBtn?.addEventListener("click", () => {
        if (!cfgForm) return;
        cfgForm.hidden = !cfgForm.hidden;
      });

      cfgForm?.addEventListener("submit", (e) => {
        e.preventDefault();
        state.geminiDailyLimit = Math.max(1, Number(gemDailyEl?.value) || 1000);
        state.geminiBudgetJpy = Math.max(0, Number(gemBudgetEl?.value) || 0);
        state.chatgptBudgetJpy = Math.max(0, Number(gptBudgetEl?.value) || 0);
        state.jpyPerUsd = Math.max(50, Math.min(500, Number(rateEl?.value) || 155));
        save();
        render();
        if (cfgForm) cfgForm.hidden = true;
        notify("上限・為替設定を保存しました");
      });

      // リセット時刻のカウントダウンを1分ごとに更新
      clearInterval(countdownTimer);
      countdownTimer = setInterval(() => {
        if (state.quota.neon.resetAt || state.quota.astra.resetAt) render();
      }, 60000);

      // GAS設定済みなら起動時に最新使用量をサイレント取得
      if (typeof GscApi !== "undefined" && GscApi.isConfigured()) {
        refreshUsage(true);
      }
    }

    return { init, refreshUsage };
  })();

  function init() {
    RssDigest.init();
    SiteMonitor.init();
    HabitTracker.init();
    ReadCoach.init();
    IdeaGacha.init();
    ThinkingBoard.init();
    UsageMonitor.init();
  }

  return { init, callGasAi, callGasGet };
})();

document.addEventListener("DOMContentLoaded", () => AiWidgets.init());
