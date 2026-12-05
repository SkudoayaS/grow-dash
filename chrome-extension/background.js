// GROW DASH バックグラウンドタブからのサムネイル・タイトル自動取得
let isRunning = false;
let currentSessionId = 0;
let activeTabId = null;
let pendingQueue = [];
let batchStats = { updated: 0, skipped: 0, done: 0 };

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;
  const sourceTabId = sender.tab?.id;
  if (!sourceTabId) return;

  if (msg.type === "STOP_FETCH_THUMBS") {
    currentSessionId++;
    pendingQueue = [];
    isRunning = false;
    if (activeTabId) {
      const tid = activeTabId;
      activeTabId = null;
      chrome.tabs.remove(tid).catch(() => {});
    }
    safeSend(sourceTabId, {
      type: "THUMB_BATCH_DONE",
      updated: batchStats.updated,
      skipped: batchStats.skipped,
      total: batchStats.done,
      stopped: true,
    });
    return;
  }

  if (msg.type !== "START_FETCH_THUMBS" || !Array.isArray(msg.items)) return;

  pendingQueue.push(...msg.items);
  if (!isRunning) {
    currentSessionId++;
    runBatch(sourceTabId, currentSessionId);
  }
});

async function runBatch(sourceTabId, sessionId) {
  isRunning = true;
  batchStats = { updated: 0, skipped: 0, done: 0 };

  try {
    while (pendingQueue.length > 0 && sessionId === currentSessionId) {
      const item = pendingQueue.shift();
      const total = batchStats.done + 1 + pendingQueue.length;
      const res = await fetchFromBackgroundTab(item.url, sessionId);
      if (sessionId !== currentSessionId) return;
      if (res.thumb || res.title || res.views > 0) batchStats.updated++;
      else batchStats.skipped++;
      batchStats.done++;

      await safeSend(sourceTabId, {
        type: "THUMB_ITEM_RESULT",
        id: item.id,
        url: item.url,
        title: res.title || "",
        thumb: res.thumb || "",
        views: res.views || 0,
        status: res.status || "ok",
        done: batchStats.done,
        total,
      });
    }
  } finally {
    if (sessionId === currentSessionId) {
      isRunning = false;
      pendingQueue = [];
      await safeSend(sourceTabId, {
        type: "THUMB_BATCH_DONE",
        updated: batchStats.updated,
        skipped: batchStats.skipped,
        total: batchStats.done,
        stopped: false,
      });
    }
  }
}

function withTimeout(promise, ms, fallbackValue) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallbackValue), ms)),
  ]);
}

async function safeSend(tabId, payload) {
  try {
    await chrome.tabs.sendMessage(tabId, payload);
  } catch {
    // 元タブが閉じられていた場合は無視
  }
}

function waitForTabComplete(tabId, timeoutMs = 12000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve(ok);
    };

    const onUpdated = (updatedId, info) => {
      if (updatedId === tabId && info.status === "complete") {
        // 遅延DOMの反映を少しだけ待つ
        setTimeout(() => finish(true), 600);
      }
    };

    const onRemoved = (removedId) => {
      if (removedId === tabId) finish(false);
    };

    const timer = setTimeout(() => finish(true), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

async function fetchFromBackgroundTab(url, sessionId) {
  let tab = null;
  try {
    if (sessionId !== currentSessionId) return { title: "", thumb: "", views: 0, status: "stopped" };
    tab = await withTimeout(chrome.tabs.create({ url, active: false }), 5000, null);
    if (!tab?.id) return { title: "", thumb: "", views: 0, status: "create_timeout" };
    activeTabId = tab.id;
    if (sessionId !== currentSessionId) return { title: "", thumb: "", views: 0, status: "stopped" };
    const loaded = await waitForTabComplete(tab.id, 9000);
    if (!loaded || sessionId !== currentSessionId) return { title: "", thumb: "", views: 0, status: sessionId !== currentSessionId ? "stopped" : "closed" };

    const results = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
        const pick = (sel, attr = "content") => {
          const el = document.querySelector(sel);
          return el ? (el.getAttribute(attr) || "").trim() : "";
        };

        const rawTitle =
          pick('meta[property="og:title"]') ||
          pick('meta[name="twitter:title"]') ||
          (document.title || "").trim();

        // 人間確認・セキュリティチェック画面の場合はスキップ
        if (/just a moment|attention required|verify you are human/i.test(rawTitle)) {
          return { title: "", thumb: "", status: "blocked" };
        }

        let thumb =
          pick('meta[property="og:image:secure_url"]') ||
          pick('meta[property="og:image"]') ||
          pick('meta[name="twitter:image"]') ||
          pick('meta[name="twitter:image:src"]') ||
          pick('meta[itemprop="thumbnailUrl"]') ||
          pick('link[rel="image_src"]', "href") ||
          pick("video[poster]", "poster");

        if (!thumb) {
          const scripts = document.querySelectorAll('script[type="application/ld+json"]');
          for (const s of scripts) {
            const m = (s.textContent || "").match(/"thumbnailUrl"\s*:\s*(?:\[\s*)?"(https?:[^"]+)"/i);
            if (m && m[1]) {
              thumb = m[1].replace(/\\\//g, "/");
              break;
            }
          }
        }

        if (thumb && thumb.startsWith("//")) {
          thumb = `https:${thumb}`;
        } else if (thumb && thumb.startsWith("/")) {
          thumb = `${location.origin}${thumb}`;
        }

        // 再生数抽出（JSON-LD / meta / ページ内テキスト）
        const parseCount = (raw) => {
          if (!raw) return 0;
          const s = String(raw).replace(/[\s,]/g, "");
          const m = s.match(/(\d+(?:\.\d+)?)(億|万|[KMB])?/i);
          if (!m) return 0;
          let num = parseFloat(m[1]);
          const unit = (m[2] || "").toUpperCase();
          if (unit === "億") num *= 100000000;
          else if (unit === "万") num *= 10000;
          else if (unit === "K") num *= 1000;
          else if (unit === "M") num *= 1000000;
          else if (unit === "B") num *= 1000000000;
          return Number.isFinite(num) ? Math.round(num) : 0;
        };

        let views = parseCount(pick('meta[itemprop="interactionCount"]'));
        if (!views) {
          const scripts = document.querySelectorAll('script[type="application/ld+json"]');
          for (const s of scripts) {
            const m = (s.textContent || "").match(/"(?:userInteractionCount|interactionCount|viewCount)"\s*:\s*"?(\d+)"?/i);
            if (m && m[1]) {
              views = parseCount(m[1]);
              if (views > 0) break;
            }
          }
        }
        if (!views) {
          const viewEls = document.querySelectorAll('[class*="view" i], [id*="view" i], [aria-label*="view" i], [aria-label*="再生" i], [aria-label*="視聴" i]');
          for (const el of viewEls) {
            const txt = (el.textContent || "").trim();
            if (txt.length > 0 && txt.length <= 32 && /\d/.test(txt)) {
              const n = parseCount(txt);
              if (n > 0) {
                views = n;
                break;
              }
            }
          }
        }
        if (!views) {
          const bodyText = (document.body?.innerText || "").slice(0, 15000);
          const patterns = [
            /(\d[\d,.]*(?:\.\d+)?\s*(?:億|万|[KMB])?)\s*(?:回の視聴|回視聴|回再生|再生|views?)/i,
            /(?:再生回数|視聴回数|閲覧数|views?)\s*[:：]?\s*(\d[\d,.]*(?:\.\d+)?\s*(?:億|万|[KMB])?)/i,
          ];
          for (const re of patterns) {
            const m = bodyText.match(re);
            if (m && m[1]) {
              views = parseCount(m[1]);
              if (views > 0) break;
            }
          }
        }

        return { title: rawTitle, thumb, views, status: thumb || views ? "ok" : "not_found" };
      },
      }),
      5000,
      null
    );

    return results?.[0]?.result || { title: "", thumb: "", views: 0, status: "empty" };
  } catch {
    return { title: "", thumb: "", status: "error" };
  } finally {
    if (tab?.id) {
      if (activeTabId === tab.id) activeTabId = null;
      try {
        await chrome.tabs.remove(tab.id);
      } catch {
        // すでに閉じられている場合
      }
    }
  }
}
