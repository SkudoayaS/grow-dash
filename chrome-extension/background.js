// GROW DASH バックグラウンドタブからのサムネイル・タイトル自動取得
let isRunning = false;

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== "START_FETCH_THUMBS" || !Array.isArray(msg.items)) return;
  const sourceTabId = sender.tab?.id;
  if (!sourceTabId) return;
  if (isRunning) return;

  runBatch(sourceTabId, msg.items);
});

async function runBatch(sourceTabId, items) {
  isRunning = true;
  let updated = 0;
  let skipped = 0;

  try {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const res = await fetchFromBackgroundTab(item.url);
      if (res.thumb || res.title || res.views > 0) updated++;
      else skipped++;

      await safeSend(sourceTabId, {
        type: "THUMB_ITEM_RESULT",
        id: item.id,
        url: item.url,
        title: res.title || "",
        thumb: res.thumb || "",
        views: res.views || 0,
        status: res.status || "ok",
        done: i + 1,
        total: items.length,
      });
    }
  } finally {
    isRunning = false;
    await safeSend(sourceTabId, {
      type: "THUMB_BATCH_DONE",
      updated,
      skipped,
      total: items.length,
    });
  }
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

async function fetchFromBackgroundTab(url) {
  let tab = null;
  try {
    tab = await chrome.tabs.create({ url, active: false });
    const loaded = await waitForTabComplete(tab.id, 12000);
    if (!loaded) return { title: "", thumb: "", status: "closed" };

    const results = await chrome.scripting.executeScript({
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
    });

    return results?.[0]?.result || { title: "", thumb: "", status: "empty" };
  } catch {
    return { title: "", thumb: "", status: "error" };
  } finally {
    if (tab?.id) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch {
        // すでに閉じられている場合
      }
    }
  }
}
