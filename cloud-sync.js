// PC⇔スマホ クラウド自動同期モジュール（GAS PropertiesService 経由）
const CloudSync = (() => {
  const SYNC_META_KEY = "growdash_cloud_sync_meta_v1";
  const SYNC_KEYS = [
    "growdash_dashboards_v1",
    "growdash_pin_hash_v1",
    "growdash_widget_videos_v1",
    "growdash_widget_video_cats_v1",
    "growdash_widget_video_folders_v1",
    "growdash_widget_urls_v1",
    "growdash_widget_url_cats_v1",
    "growdash_widget_url_folders_v1",
    "growdash_widget_memo_v1",
    "growdash_widget_links_v1",
    "growdash_ga4_config_v1",
    "growdash_ai_rss_v1",
    "growdash_ai_sites_v1",
    "growdash_ai_habits_v1",
    "growdash_ai_readcoach_v1",
    "growdash_ai_gacha_v1",
    "growdash_ai_thinking_v1",
  ];

  const AUTO_PULL_INTERVAL_MS = 2 * 60 * 1000;
  const AUTO_PULL_COOLDOWN_MS = 15 * 1000;

  let pushTimer = null;
  let autoPullTimer = null;
  let lastPullCheckAt = 0;
  let syncErrorMsg = "";
  let isApplyingRemote = false;
  let isSyncing = false;
  let blockAutoPush = false;

  function notify(msg) {
    if (typeof window.showToast === "function") window.showToast(msg);
  }

  function getMeta() {
    try {
      return JSON.parse(localStorage.getItem(SYNC_META_KEY)) || { updatedAt: "" };
    } catch {
      return { updatedAt: "" };
    }
  }

  function setMeta(updatedAt) {
    try {
      localStorage.setItem(SYNC_META_KEY, JSON.stringify({ updatedAt }));
    } catch {
      // 無視
    }
    renderSyncStatus();
  }

  function renderSyncStatus() {
    const el = document.getElementById("cloudSyncStatus");
    if (!el) return;
    if (typeof GscApi === "undefined" || !GscApi.isConfigured()) {
      el.textContent = "GAS未設定";
      el.classList.remove("is-live");
      return;
    }
    if (syncErrorMsg) {
      el.textContent = "同期エラー";
      el.title = syncErrorMsg;
      el.classList.remove("is-live");
      return;
    }
    el.title = "";
    const meta = getMeta();
    if (meta.updatedAt) {
      const d = new Date(meta.updatedAt);
      const timeStr = isNaN(d.getTime())
        ? meta.updatedAt
        : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      el.textContent = `同期済み (${timeStr})`;
      el.classList.add("is-live");
    } else {
      el.textContent = "未同期";
      el.classList.remove("is-live");
    }
  }

  function collectLocalPayload() {
    const data = {};
    SYNC_KEYS.forEach((k) => {
      const val = localStorage.getItem(k);
      if (val !== null) data[k] = val;
    });
    return data;
  }

  function applyRemotePayload(data) {
    if (!data || typeof data !== "object") return false;
    isApplyingRemote = true;
    try {
      SYNC_KEYS.forEach((k) => {
        if (typeof data[k] === "string") {
          localStorage.setItem(k, data[k]);
        }
      });
      return true;
    } finally {
      isApplyingRemote = false;
    }
  }

  async function fetchJsonWithTimeout(url, options, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      const text = await res.text();
      if (!res.ok) throw new Error(`通信エラー (${res.status})`);
      try {
        return JSON.parse(text);
      } catch {
        throw new Error("GASからJSON以外が返りました（デプロイ設定「アクセスできるユーザー：全員」とURLを確認してください）");
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("通信がタイムアウトしました。GASのURL・デプロイ状態を確認してください");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function sendOneChunk(cfg, i, total, part) {
    const url = new URL(cfg.gasUrl.trim());
    url.searchParams.set("action", "sync_put");
    url.searchParams.set("i", String(i));
    url.searchParams.set("n", String(total));
    url.searchParams.set("d", part);
    url.searchParams.set("_t", String(Date.now()));
    if (cfg.apiToken.trim()) url.searchParams.set("token", cfg.apiToken.trim());

    const json = await fetchJsonWithTimeout(url.toString(), { method: "GET", redirect: "follow", cache: "no-store" }, 15000);
    if (json.error) throw new Error(json.error);
    if (json.mode !== "sync") {
      throw new Error("GASが旧バージョンです。Code.gsを更新して「新バージョン」で再デプロイしてください");
    }
    return json;
  }

  async function pushViaGetChunks(cfg, payload, onProgress) {
    const raw = JSON.stringify(payload);
    const chunks = [];
    let cur = "";
    let curEncLen = 0;
    for (const ch of raw) {
      const encLen = encodeURIComponent(ch).length;
      if (cur && curEncLen + encLen > 3500) {
        chunks.push(cur);
        cur = ch;
        curEncLen = encLen;
      } else {
        cur += ch;
        curEncLen += encLen;
      }
    }
    if (cur) chunks.push(cur);
    if (!chunks.length) chunks.push("{}");

    const total = chunks.length;
    let done = 0;
    if (onProgress) onProgress(0, total);

    // 最終チャンク（コミット用）以外を4並列で高速送信
    if (total > 1) {
      for (let start = 0; start < total - 1; start += 4) {
        const end = Math.min(total - 1, start + 4);
        const batch = [];
        for (let i = start; i < end; i++) {
          batch.push(
            sendOneChunk(cfg, i, total, chunks[i]).then(() => {
              done++;
              if (onProgress) onProgress(done, total);
            })
          );
        }
        await Promise.all(batch);
      }
    }

    // 最終チャンク送信でコミット
    const lastJson = await sendOneChunk(cfg, total - 1, total, chunks[total - 1]);
    done++;
    if (onProgress) onProgress(done, total);
    return lastJson;
  }

  async function pushToCloud(silent = true) {
    if (typeof GscApi === "undefined" || !GscApi.isConfigured()) {
      if (!silent) notify("先に「GAS設定」でウェブアプリURLを設定してください");
      return false;
    }
    if (isSyncing) {
      if (!silent) notify("別の同期処理を実行中です。少し待ってから再度お試しください");
      return false;
    }
    isSyncing = true;
    const pushBtn = document.getElementById("cloudPushBtn");
    if (!silent && pushBtn) {
      pushBtn.disabled = true;
      pushBtn.textContent = "☁ 保存中...";
    }
    try {
      const cfg = GscApi.loadConfig();
      const payload = collectLocalPayload();
      let json = null;

      try {
        json = await fetchJsonWithTimeout(
          cfg.gasUrl.trim(),
          {
            method: "POST",
            redirect: "follow",
            cache: "no-store",
            body: JSON.stringify({
              action: "sync_save",
              token: cfg.apiToken.trim(),
              payload,
            }),
          },
          10000
        );
      } catch {
        // POST が失敗した場合は4並列 GET 分割保存に自動フォールバック
        json = await pushViaGetChunks(cfg, payload, (done, total) => {
          if (!silent && pushBtn) pushBtn.textContent = `☁ 保存中... (${done}/${total})`;
        });
      }

      if (json.error) throw new Error(json.error);
      if (json.mode !== "sync") {
        throw new Error("GASが旧バージョンです。Code.gsを更新して「新バージョン」で再デプロイしてください");
      }
      if (json.updatedAt) setMeta(json.updatedAt);
      syncErrorMsg = "";
      renderSyncStatus();
      if (!silent) notify("クラウドへ全データを保存しました");
      return true;
    } catch (err) {
      syncErrorMsg = err && err.message ? err.message : "クラウド保存に失敗しました";
      renderSyncStatus();
      if (!silent) notify(err.message || "クラウド保存に失敗しました（GASを新バージョンに再デプロイしてください）");
      return false;
    } finally {
      isSyncing = false;
      if (pushBtn) {
        pushBtn.disabled = false;
        pushBtn.textContent = "☁ 今すぐクラウドへ保存";
      }
    }
  }

  async function pullFromCloud(force = false, silent = false) {
    if (typeof GscApi === "undefined" || !GscApi.isConfigured()) {
      if (!silent) notify("先に「GAS設定」でウェブアプリURLを設定してください");
      return false;
    }
    if (isSyncing) {
      if (!silent) notify("別の同期処理を実行中です。少し待ってから再度お試しください");
      return false;
    }
    isSyncing = true;
    lastPullCheckAt = Date.now();
    const pullBtn = document.getElementById("cloudPullBtn");
    if (!silent && pullBtn) {
      pullBtn.disabled = true;
      pullBtn.textContent = "☁ 読込中...";
    }
    try {
      const cfg = GscApi.loadConfig();
      const url = new URL(cfg.gasUrl.trim());
      url.searchParams.set("action", "sync_get");
      url.searchParams.set("_t", String(Date.now()));
      if (cfg.apiToken.trim()) url.searchParams.set("token", cfg.apiToken.trim());

      const json = await fetchJsonWithTimeout(url.toString(), { method: "GET", redirect: "follow", cache: "no-store" }, 15000);
      if (json.error) throw new Error(json.error);
      if (json.mode !== "sync") {
        if (!silent) notify("GASが旧バージョンです。Code.gsを更新して新バージョンで再デプロイしてください");
        return false;
      }
      if (json.empty || !json.data) {
        if (!silent) notify("クラウドに保存されたデータがまだありません。先にPC側で「クラウドへ保存」を押してください");
        return false;
      }

      syncErrorMsg = "";
      const localUpdated = getMeta().updatedAt || "";
      if (!force && localUpdated && json.updatedAt && json.updatedAt <= localUpdated) {
        renderSyncStatus();
        return false;
      }
      if (!force && silent && isUserInteracting()) {
        renderSyncStatus();
        return false;
      }

      applyRemotePayload(json.data);
      setMeta(json.updatedAt || new Date().toISOString());
      if (!silent) notify("クラウドからデータを復元しました。画面を更新します...");
      setTimeout(() => window.location.reload(), silent ? 150 : 600);
      return true;
    } catch (err) {
      syncErrorMsg = err && err.message ? err.message : "クラウド読込に失敗しました";
      renderSyncStatus();
      if (!silent) notify(err.message || "クラウド読込に失敗しました");
      return false;
    } finally {
      isSyncing = false;
      if (pullBtn) {
        pullBtn.disabled = false;
        pullBtn.textContent = "☁ クラウドから読み込み";
      }
    }
  }

  // スマホ連携URL（?gasUrl=...&gasToken=...）の自動取り込み
  function handleIncomingGasSetup() {
    const params = new URLSearchParams(window.location.search);
    const gasUrl = (params.get("gasUrl") || "").trim();
    if (!gasUrl || !/^https:\/\/script\.google\.com\//i.test(gasUrl)) return false;

    const apiToken = (params.get("gasToken") || "").trim();
    if (typeof GscApi !== "undefined") {
      GscApi.saveConfig({ gasUrl, apiToken });
    }
    const cleanUrl = `${window.location.pathname}${window.location.hash || ""}`;
    window.history.replaceState({}, "", cleanUrl);
    notify("GAS設定を取り込みました。クラウドからデータを同期しています...");
    return true;
  }

  function isUserInteracting() {
    const active = document.activeElement;
    if (active) {
      const tag = active.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active.isContentEditable) {
        return true;
      }
    }
    return Boolean(document.querySelector(".modal-backdrop:not([hidden])"));
  }

  function flushPendingPush() {
    if (!pushTimer || isApplyingRemote || blockAutoPush) return;
    clearTimeout(pushTimer);
    pushTimer = null;
    pushToCloud(true);
  }

  function maybeAutoPull() {
    if (document.hidden || isSyncing || blockAutoPush || pushTimer) return;
    if (typeof GscApi === "undefined" || !GscApi.isConfigured()) return;
    if (Date.now() - lastPullCheckAt < AUTO_PULL_COOLDOWN_MS) return;
    if (isUserInteracting()) return;
    pullFromCloud(false, true);
  }

  function scheduleAutoPush() {
    if (isApplyingRemote || blockAutoPush) return;
    if (typeof GscApi === "undefined" || !GscApi.isConfigured()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushTimer = null;
      pushToCloud(true);
    }, 1500);
  }

  function hookLocalStorage() {
    const origSetItem = Storage.prototype.setItem;
    const origRemoveItem = Storage.prototype.removeItem;

    Storage.prototype.setItem = function (key, value) {
      origSetItem.apply(this, arguments);
      if (this === window.localStorage && SYNC_KEYS.includes(key)) {
        scheduleAutoPush();
      }
    };

    Storage.prototype.removeItem = function (key) {
      origRemoveItem.apply(this, arguments);
      if (this === window.localStorage && SYNC_KEYS.includes(key)) {
        scheduleAutoPush();
      }
    };
  }

  function init() {
    hookLocalStorage();
    const fromLink = handleIncomingGasSetup();
    if (fromLink) blockAutoPush = true;
    renderSyncStatus();

    document.getElementById("cloudPushBtn")?.addEventListener("click", () => pushToCloud(false));
    document.getElementById("cloudPullBtn")?.addEventListener("click", () => pullFromCloud(true, false));
    document.getElementById("copyMobileSyncUrlBtn")?.addEventListener("click", async () => {
      if (typeof GscApi === "undefined" || !GscApi.isConfigured()) {
        notify("先に「GAS設定」でウェブアプリURLを保存してください");
        return;
      }
      // コピー前に最新データを確実にクラウドへ保存（失敗時はエラー表示して中止）
      const ok = await pushToCloud(false);
      if (!ok) return;

      const cfg = GscApi.loadConfig();
      const base = `${window.location.origin}${window.location.pathname}`;
      const u = new URL(base);
      u.searchParams.set("gasUrl", cfg.gasUrl.trim());
      if (cfg.apiToken.trim()) u.searchParams.set("gasToken", cfg.apiToken.trim());

      try {
        await navigator.clipboard.writeText(u.toString());
        notify("クラウド保存完了！スマホ連携URLをコピーしました");
      } catch {
        window.prompt("このURLをコピーしてスマホで開いてください", u.toString());
      }
    });

    // 起動時にクラウドの方が新しければ自動取り込み（1クリック登録直後はローカル追加分を優先してクラウド保存）
    if (typeof GscApi !== "undefined" && GscApi.isConfigured()) {
      if (window.__growdashIncomingAdded && !fromLink) {
        blockAutoPush = false;
        pushToCloud(true);
      } else {
        pullFromCloud(fromLink, !fromLink).finally(() => {
          blockAutoPush = false;
        });
      }
    } else {
      blockAutoPush = false;
    }

    // スマホの画面復帰・オンライン復帰・表示中定期チェックで自動同期
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        flushPendingPush();
      } else {
        maybeAutoPull();
      }
    });
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) maybeAutoPull();
    });
    window.addEventListener("online", () => {
      if (pushTimer) flushPendingPush();
      else maybeAutoPull();
    });
    window.addEventListener("pagehide", () => flushPendingPush());
    clearInterval(autoPullTimer);
    autoPullTimer = setInterval(() => maybeAutoPull(), AUTO_PULL_INTERVAL_MS);
  }

  return { init, pushToCloud, pullFromCloud };
})();

document.addEventListener("DOMContentLoaded", () => CloudSync.init());
