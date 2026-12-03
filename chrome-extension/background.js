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
      if (res.thumb || res.title) updated++;
      else skipped++;

      await safeSend(sourceTabId, {
        type: "THUMB_ITEM_RESULT",
        id: item.id,
        url: item.url,
        title: res.title || "",
        thumb: res.thumb || "",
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

        return { title: rawTitle, thumb, status: thumb ? "ok" : "not_found" };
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
