/**
 * GROW DASH - Google Search Console 自動取得用 Google Apps Script
 *
 * 【セットアップ手順】
 * 1. https://script.google.com/ で新しいプロジェクトを作成し、このコードを貼り付ける
 * 2. プロジェクトの設定（⚙）→「appsscript.json マニフェスト ファイルをエディタで表示する」をON
 * 3. appsscript.json に以下の oauthScopes を追加して保存：
 *    "oauthScopes": [
 *      "https://www.googleapis.com/auth/webmasters.readonly",
 *      "https://www.googleapis.com/auth/analytics.readonly",
 *      "https://www.googleapis.com/auth/script.external_request"
 *    ]
 * 4. 関数「authorizeOnce」を1回実行してGoogleアカウントの権限を許可
 * 5. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *    - 実行するユーザー: 自分
 *    - アクセスできるユーザー: 全員
 * 6. 発行されたウェブアプリURLをダッシュボードの「設定 → GAS設定」に貼り付ける
 */

// 任意の簡易保護トークン（空文字ならトークンなしで動作。設定した場合はダッシュボード側にも同じ値を入力）
const API_TOKEN = "";

function authorizeOnce() {
  const sites = fetchSites_();
  Logger.log("接続成功！取得可能なサイト数: " + sites.length);
  Logger.log(sites);
}

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    if (API_TOKEN && params.token !== API_TOKEN) {
      return jsonResponse_({ error: "トークンが一致しません" });
    }

    if (params.action === "ogp") {
      return jsonResponse_(fetchOgp_(params.url || ""));
    }
    if (params.action === "sync_get") {
      return jsonResponse_(loadCloudSync_());
    }
    if (params.action === "sync_put") {
      return jsonResponse_(saveCloudSyncChunk_(params));
    }
    if (params.action === "ga4_realtime") {
      return jsonResponse_(fetchGa4Realtime_(params.propertyId || ""));
    }

    const sites = fetchSites_();
    if (!sites.length) {
      return jsonResponse_({ error: "アクセス可能なSearch Consoleプロパティが見つかりませんでした" });
    }

    const siteUrl = params.siteUrl && sites.indexOf(params.siteUrl) >= 0 ? params.siteUrl : sites[0];
    const days = Math.min(365, Math.max(7, Number(params.days) || 90));

    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 2); // GSC確定遅延を考慮
    const startDate = new Date(endDate);
    startDate.setDate(endDate.getDate() - (days - 1));

    const startStr = formatYMD_(startDate);
    const endStr = formatYMD_(endDate);

    const dailyRes = queryAnalytics_(siteUrl, { startDate: startStr, endDate: endStr, dimensions: ["date"], rowLimit: 500 });
    const deviceRes = queryAnalytics_(siteUrl, { startDate: startStr, endDate: endStr, dimensions: ["device"], rowLimit: 10 });
    const queryRes = queryAnalytics_(siteUrl, { startDate: startStr, endDate: endStr, dimensions: ["query"], rowLimit: 20 });

    const daily = (dailyRes.rows || [])
      .map((r) => ({
        date: r.keys[0],
        clicks: r.clicks || 0,
        impressions: r.impressions || 0,
        ctr: (r.ctr || 0) * 100,
        position: r.position || 0,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const devMap = {
      MOBILE: { label: "モバイル", color: "#8B5CF6" },
      DESKTOP: { label: "PC", color: "#FB7185" },
      TABLET: { label: "タブレット", color: "#2DD4BF" },
    };
    const devices = (deviceRes.rows || [])
      .map((r) => {
        const key = String(r.keys[0] || "").toUpperCase();
        const meta = devMap[key] || { label: r.keys[0], color: "#60A5FA" };
        return { label: meta.label, clicks: r.clicks || 0, color: meta.color };
      })
      .sort((a, b) => b.clicks - a.clicks);

    const queries = (queryRes.rows || [])
      .map((r) => ({
        query: r.keys[0],
        clicks: r.clicks || 0,
        impressions: r.impressions || 0,
        ctr: (r.ctr || 0) * 100,
        position: r.position || 0,
      }))
      .sort((a, b) => b.clicks - a.clicks);

    return jsonResponse_({
      ok: true,
      isLive: true,
      siteUrl: siteUrl,
      sites: sites,
      daily: daily,
      devices: devices,
      queries: queries,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return jsonResponse_({ error: err && err.message ? err.message : String(err) });
  }
}

function fetchSites_() {
  const res = callGscApi_("https://www.googleapis.com/webmasters/v3/sites", "get");
  return (res.siteEntry || [])
    .filter((s) => s.permissionLevel !== "siteUnverifiedUser")
    .map((s) => s.siteUrl)
    .sort();
}

function queryAnalytics_(siteUrl, body) {
  const url =
    "https://www.googleapis.com/webmasters/v3/sites/" +
    encodeURIComponent(siteUrl) +
    "/searchAnalytics/query";
  return callGscApi_(url, "post", body);
}

function callGscApi_(url, method, payload) {
  const options = {
    method: method,
    headers: {
      Authorization: "Bearer " + ScriptApp.getOAuthToken(),
    },
    muteHttpExceptions: true,
  };
  if (payload) {
    options.contentType = "application/json";
    options.payload = JSON.stringify(payload);
  }
  const resp = UrlFetchApp.fetch(url, options);
  const code = resp.getResponseCode();
  const text = resp.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error("GSC API Error (" + code + "): " + text.slice(0, 200));
  }
  return JSON.parse(text);
}

function formatYMD_(d) {
  return Utilities.formatDate(d, "Asia/Tokyo", "yyyy-MM-dd");
}

function fetchOgp_(targetUrl) {
  if (!/^https?:\/\//i.test(targetUrl)) {
    return { error: "無効なURLです" };
  }
  const resp = UrlFetchApp.fetch(targetUrl, {
    method: "get",
    followRedirects: true,
    muteHttpExceptions: true,
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Accept-Language": "ja,en-US;q=0.9,en;q=0.8",
    },
  });
  const code = resp.getResponseCode();
  if (code < 200 || code >= 400) {
    return { error: "ページ取得失敗 (" + code + ")" };
  }
  const html = resp.getContentText().slice(0, 200000);

  const pickMeta = (keys) => {
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const r1 = new RegExp('<meta[^>]+(?:property|name)=["\']' + k + '["\'][^>]+content=["\']([^"\']+)["\']', "i");
      const r2 = new RegExp('<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\']' + k + '["\']', "i");
      const m = html.match(r1) || html.match(r2);
      if (m && m[1]) return decodeEntities_(m[1].trim());
    }
    return "";
  };

  let title = pickMeta(["og:title", "twitter:title"]);
  if (!title) {
    const tm = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (tm && tm[1]) title = decodeEntities_(tm[1].trim());
  }

  let thumb = pickMeta(["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"]);
  if (!thumb) {
    const jm = html.match(/"thumbnailUrl"\s*:\s*(?:\[\s*)?"(https?:[^"]+)"/i);
    if (jm && jm[1]) thumb = jm[1].replace(/\\\//g, "/");
  }
  if (!thumb) {
    const pm = html.match(/<video[^>]+poster=["']([^"']+)["']/i) || html.match(/itemprop=["']thumbnailUrl["'][^>]+content=["']([^"']+)["']/i);
    if (pm && pm[1]) thumb = decodeEntities_(pm[1].trim());
  }
  if (thumb && thumb.indexOf("//") === 0) {
    thumb = "https:" + thumb;
  } else if (thumb && thumb.indexOf("/") === 0) {
    const originMatch = targetUrl.match(/^(https?:\/\/[^\/]+)/i);
    if (originMatch) thumb = originMatch[1] + thumb;
  }

  let views = 0;
  const vm =
    html.match(/itemprop=["']interactionCount["'][^>]+content=["'](\d+)["']/i) ||
    html.match(/"(?:userInteractionCount|interactionCount|viewCount)"\s*:\s*"?(\d+)"?/i);
  if (vm && vm[1]) views = Number(vm[1]) || 0;

  return { ok: true, mode: "ogp", title: title, thumb: thumb, views: views };
}

function decodeEntities_(str) {
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || "{}";
    const body = JSON.parse(raw);
    if (API_TOKEN && body.token !== API_TOKEN) {
      return jsonResponse_({ error: "トークンが一致しません" });
    }
    if (body.action === "sync_save") {
      return jsonResponse_(saveCloudSync_(body.payload || {}));
    }
    return jsonResponse_({ error: "不明なアクションです" });
  } catch (err) {
    return jsonResponse_({ error: err && err.message ? err.message : String(err) });
  }
}

function saveCloudSync_(payload) {
  const props = PropertiesService.getScriptProperties();
  const updatedAt = new Date().toISOString();
  const jsonStr = JSON.stringify({ updatedAt: updatedAt, data: payload });
  const chunkSize = 8000;
  const totalChunks = Math.ceil(jsonStr.length / chunkSize);

  const prevCount = Number(props.getProperty("GROW_SYNC_CHUNKS") || "0");
  const nextProps = {
    GROW_SYNC_CHUNKS: String(totalChunks),
    GROW_SYNC_UPDATED_AT: updatedAt,
  };
  for (let i = 0; i < totalChunks; i++) {
    nextProps["GROW_SYNC_C_" + i] = jsonStr.slice(i * chunkSize, (i + 1) * chunkSize);
  }
  props.setProperties(nextProps, false);

  for (let i = totalChunks; i < prevCount; i++) {
    props.deleteProperty("GROW_SYNC_C_" + i);
  }

  return { ok: true, mode: "sync", updatedAt: updatedAt, size: jsonStr.length };
}

function saveCloudSyncChunk_(params) {
  const props = PropertiesService.getScriptProperties();
  const idx = Number(params.i);
  const total = Number(params.n);
  const part = String(params.d || "");
  if (isNaN(idx) || isNaN(total) || idx < 0 || total < 1 || idx >= total) {
    return { error: "チャンクパラメータが不正です" };
  }

  props.setProperty("GROW_SYNC_TMP_" + idx, part);
  if (idx < total - 1) {
    return { ok: true, mode: "sync", chunk: idx, total: total };
  }

  let buf = "";
  for (let k = 0; k < total; k++) {
    buf += props.getProperty("GROW_SYNC_TMP_" + k) || "";
    props.deleteProperty("GROW_SYNC_TMP_" + k);
  }
  const payload = JSON.parse(buf);
  return saveCloudSync_(payload);
}

function loadCloudSync_() {
  const props = PropertiesService.getScriptProperties();
  const totalChunks = Number(props.getProperty("GROW_SYNC_CHUNKS") || "0");
  if (!totalChunks) {
    return { ok: true, mode: "sync", empty: true, updatedAt: "", data: null };
  }
  let buf = "";
  for (let i = 0; i < totalChunks; i++) {
    buf += props.getProperty("GROW_SYNC_C_" + i) || "";
  }
  const parsed = JSON.parse(buf);
  return {
    ok: true,
    mode: "sync",
    empty: false,
    updatedAt: parsed.updatedAt || props.getProperty("GROW_SYNC_UPDATED_AT") || "",
    data: parsed.data || {},
  };
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function fetchGa4Realtime_(rawPropertyId) {
  const cleanId = String(rawPropertyId || "").trim().replace(/^properties\//i, "");
  if (!/^\d+$/.test(cleanId)) {
    return {
      error: "GA4プロパティIDは数字のみで入力してください（G-XXXXの測定IDではなく、管理→プロパティの詳細にある数字IDです）",
    };
  }

  const totalReq = {
    metrics: [{ name: "activeUsers" }],
  };
  const locReq = {
    dimensions: [{ name: "country" }, { name: "city" }],
    metrics: [{ name: "activeUsers" }],
    limit: 100,
  };

  let totalRes;
  let locRes;
  if (typeof AnalyticsData !== "undefined" && AnalyticsData.Properties && AnalyticsData.Properties.runRealtimeReport) {
    const propName = "properties/" + cleanId;
    totalRes = AnalyticsData.Properties.runRealtimeReport(totalReq, propName);
    locRes = AnalyticsData.Properties.runRealtimeReport(locReq, propName);
  } else {
    const endpoint = "https://analyticsdata.googleapis.com/v1beta/properties/" + cleanId + ":runRealtimeReport";
    totalRes = callGa4Api_(endpoint, totalReq);
    locRes = callGa4Api_(endpoint, locReq);
  }

  let activeUsers = 0;
  if (totalRes.rows && totalRes.rows.length && totalRes.rows[0].metricValues && totalRes.rows[0].metricValues.length) {
    activeUsers = Number(totalRes.rows[0].metricValues[0].value) || 0;
  }

  const locations = (locRes.rows || [])
    .map((r) => {
      const dims = r.dimensionValues || [];
      const mets = r.metricValues || [];
      return {
        country: (dims[0] && dims[0].value) || "",
        city: (dims[1] && dims[1].value) || "",
        users: Number((mets[0] && mets[0].value) || 0) || 0,
      };
    })
    .filter((item) => item.users > 0)
    .sort((a, b) => b.users - a.users);

  if (!activeUsers && locations.length) {
    activeUsers = locations.reduce((sum, item) => sum + item.users, 0);
  }

  return {
    ok: true,
    mode: "ga4_realtime",
    propertyId: cleanId,
    activeUsers: activeUsers,
    locations: locations,
    updatedAt: new Date().toISOString(),
  };
}

function callGa4Api_(url, payload) {
  const resp = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: {
      Authorization: "Bearer " + ScriptApp.getOAuthToken(),
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  const code = resp.getResponseCode();
  const text = resp.getContentText();
  if (code === 401 || code === 403) {
    let detail = text.slice(0, 220);
    try {
      const parsed = JSON.parse(text);
      if (parsed && parsed.error && parsed.error.message) detail = parsed.error.message;
    } catch (e) {}
    throw new Error("GA4 API 権限エラー (" + code + "): " + detail);
  }
  if (code === 404) {
    throw new Error("GA4プロパティが見つかりません (404): プロパティID（数字）を確認してください");
  }
  if (code < 200 || code >= 300) {
    throw new Error("GA4 API Error (" + code + "): " + text.slice(0, 200));
  }
  return JSON.parse(text);
}
