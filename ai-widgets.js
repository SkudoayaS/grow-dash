// AI ウィジェット群（Phase 1: AIニュースダイジェスト / サイト死活＆変化AIチェック / 習慣トラッカー×AI）
const AiWidgets = (() => {
  const RSS_STORAGE_KEY = "growdash_ai_rss_v1";
  const SITE_STORAGE_KEY = "growdash_ai_sites_v1";
  const HABIT_STORAGE_KEY = "growdash_ai_habits_v1";

  const AI_TIMEOUT_MS = 35000;
  const FETCH_TIMEOUT_MS = 20000;

  const RSS_PRESETS = [
    { label: "Google 検索セントラル", url: "https://developers.google.com/search/blog/feeds/posts/default?hl=ja" },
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
                snippet: it.snippet || "",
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

        state.items = allItems.slice(0, 20);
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
            lastTitle: nextTitle,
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

  function init() {
    RssDigest.init();
    SiteMonitor.init();
    HabitTracker.init();
  }

  return { init, callGasAi, callGasGet };
})();

document.addEventListener("DOMContentLoaded", () => AiWidgets.init());
