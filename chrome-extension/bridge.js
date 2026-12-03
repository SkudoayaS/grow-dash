// GROW DASH ページと拡張機能バックグラウンドの橋渡し
document.documentElement.dataset.growdashExt = "1";

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.type !== "GROWDASH_FETCH_THUMBS" || !Array.isArray(data.items)) return;

  chrome.runtime.sendMessage({ type: "START_FETCH_THUMBS", items: data.items });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg) return;
  if (msg.type === "THUMB_ITEM_RESULT") {
    window.postMessage({ ...msg, type: "GROWDASH_THUMB_RESULT" }, window.location.origin);
  } else if (msg.type === "THUMB_BATCH_DONE") {
    window.postMessage({ ...msg, type: "GROWDASH_THUMB_DONE" }, window.location.origin);
  }
});
