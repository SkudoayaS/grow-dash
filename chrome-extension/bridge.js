// GROW DASH ページと拡張機能バックグラウンドの橋渡し
document.documentElement.dataset.growdashExt = "1";
document.documentElement.dataset.growdashExtVer = "1.1.0";

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data) return;

  if (data.type === "GROWDASH_STOP_THUMBS") {
    try {
      chrome.runtime.sendMessage({ type: "STOP_FETCH_THUMBS" });
    } catch {
      window.postMessage({ type: "GROWDASH_THUMB_DONE", updated: 0, skipped: 0, total: 0, stopped: true }, window.location.origin);
    }
    return;
  }

  if (data.type !== "GROWDASH_FETCH_THUMBS" || !Array.isArray(data.items)) return;

  try {
    chrome.runtime.sendMessage({ type: "START_FETCH_THUMBS", items: data.items });
  } catch {
    window.postMessage(
      {
        type: "GROWDASH_THUMB_ERROR",
        message: "拡張機能が更新されました。ページを1回リロードしてから再実行してください。",
      },
      window.location.origin
    );
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg) return;
  if (msg.type === "THUMB_ITEM_RESULT") {
    window.postMessage({ ...msg, type: "GROWDASH_THUMB_RESULT" }, window.location.origin);
  } else if (msg.type === "THUMB_BATCH_DONE") {
    window.postMessage({ ...msg, type: "GROWDASH_THUMB_DONE" }, window.location.origin);
  }
});
