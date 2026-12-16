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
    if (params.action === "ai") {
      return jsonResponse_(callGeminiAi_({
        prompt: params.prompt || "",
        systemPrompt: params.systemPrompt || "",
        temperature: params.temperature,
        maxOutputTokens: params.maxOutputTokens,
      }));
    }
    if (params.action === "rss") {
      return jsonResponse_(fetchRssFeed_(params.url || "", Number(params.limit) || 8));
    }
    if (params.action === "site_check") {
      return jsonResponse_(checkSites_(params.urls || params.url || ""));
    }
    if (params.action === "ai_usage") {
      return jsonResponse_(getAiUsageSummary_());
    }
    if (params.action === "ai_quota_set") {
      return jsonResponse_(setAiQuota_(params));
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
    if (body.action === "ai") {
      return jsonResponse_(callGeminiAi_(body));
    }
    if (body.action === "rss") {
      return jsonResponse_(fetchRssFeed_(body.url || "", Number(body.limit) || 8));
    }
    if (body.action === "site_check") {
      return jsonResponse_(checkSites_(body.urls || body.url || ""));
    }
    if (body.action === "ai_quota_set") {
      return jsonResponse_(setAiQuota_(body));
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

// ============================================================
// AI ウィジェット共通エンドポイント（Gemini / RSS / サイト死活チェック）
// ============================================================

function callGeminiAi_(req) {
  const props = PropertiesService.getScriptProperties();
  const apiKey = String(props.getProperty("GEMINI_API_KEY") || "").trim();
  if (!apiKey) {
    return {
      error: "GASのスクリプトプロパティに「GEMINI_API_KEY」が設定されていません（GAS画面→プロジェクトの設定→スクリプトプロパティで追加してください）",
    };
  }

  const prompt = String((req && req.prompt) || "").trim();
  if (!prompt) {
    return { error: "プロンプトが空です" };
  }

  const systemPrompt = String((req && req.systemPrompt) || "").trim();
  const model = String(props.getProperty("GEMINI_MODEL") || "gemini-3.5-flash-lite").trim();
  const tempNum = Number(req && req.temperature);
  const temperature = isNaN(tempNum) ? 0.5 : Math.max(0, Math.min(1.5, tempNum));
  const maxTokNum = Number(req && req.maxOutputTokens);
  const maxOutputTokens = isNaN(maxTokNum) ? 1400 : Math.max(128, Math.min(4096, Math.round(maxTokNum)));

  const payload = {
    contents: [{ role: "user", parts: [{ text: prompt.slice(0, 18000) }] }],
    generationConfig: {
      temperature: temperature,
      maxOutputTokens: maxOutputTokens,
    },
  };
  if (systemPrompt) {
    payload.systemInstruction = { parts: [{ text: systemPrompt.slice(0, 4000) }] };
  }

  const endpoint =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(model) +
    ":generateContent?key=" +
    encodeURIComponent(apiKey);

  const resp = UrlFetchApp.fetch(endpoint, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });

  const code = resp.getResponseCode();
  const raw = resp.getContentText();
  if (code < 200 || code >= 300) {
    let detail = raw.slice(0, 220);
    try {
      const parsedErr = JSON.parse(raw);
      if (parsedErr && parsedErr.error && parsedErr.error.message) {
        detail = parsedErr.error.message;
      }
    } catch (e) {}
    return { error: "Gemini API エラー (" + code + "): " + detail };
  }

  const data = JSON.parse(raw);
  const cand = data && data.candidates && data.candidates[0];
  const parts = cand && cand.content && cand.content.parts ? cand.content.parts : [];
  const text = parts
    .map((p) => (p && p.text ? String(p.text) : ""))
    .join("")
    .trim();

  if (!text) {
    return { error: "Gemini から空の応答が返りました（セーフティ制限等の可能性があります）" };
  }

  const um = (data && data.usageMetadata) || {};
  const promptTokens = Number(um.promptTokenCount) || 0;
  const outputTokens = Number(um.candidatesTokenCount) || 0;
  const totalTokens = Number(um.totalTokenCount) || promptTokens + outputTokens;
  try {
    recordGeminiUsage_(model, promptTokens, outputTokens, totalTokens);
  } catch (e) {}

  return {
    ok: true,
    mode: "ai",
    model: model,
    text: text,
    usage: {
      promptTokens: promptTokens,
      outputTokens: outputTokens,
      totalTokens: totalTokens,
    },
    updatedAt: new Date().toISOString(),
  };
}

function recordGeminiUsage_(model, promptTokens, outputTokens, totalTokens) {
  const props = PropertiesService.getScriptProperties();
  const key = "GROW_AI_USAGE_GEMINI_V1";
  let store = { days: {} };
  try {
    const raw = props.getProperty(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.days && typeof parsed.days === "object") store = parsed;
    }
  } catch (e) {}

  const today = Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-MM-dd");
  const cur = store.days[today] || { requests: 0, promptTokens: 0, outputTokens: 0, totalTokens: 0, model: model, models: {} };
  cur.requests += 1;
  cur.promptTokens += Number(promptTokens) || 0;
  cur.outputTokens += Number(outputTokens) || 0;
  cur.totalTokens += Number(totalTokens) || 0;
  cur.model = model || cur.model || "";
  if (!cur.models || typeof cur.models !== "object") cur.models = {};
  const mKey = String(model || "gemini").trim();
  const mCur = cur.models[mKey] || { requests: 0, totalTokens: 0 };
  mCur.requests += 1;
  mCur.totalTokens += Number(totalTokens) || 0;
  cur.models[mKey] = mCur;
  store.days[today] = cur;

  // 直近45日分のみ保持してプロパティ肥大化を防止
  const keys = Object.keys(store.days).sort();
  while (keys.length > 45) {
    const oldest = keys.shift();
    delete store.days[oldest];
  }
  store.updatedAt = new Date().toISOString();
  props.setProperty(key, JSON.stringify(store));
}

function getAiUsageSummary_() {
  const props = PropertiesService.getScriptProperties();
  const today = Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-MM-dd");
  const thisMonth = today.slice(0, 7); // yyyy-MM

  // 1. Gemini（GROW DASH経由の自動記録）
  let gemStore = { days: {} };
  try {
    const raw = props.getProperty("GROW_AI_USAGE_GEMINI_V1");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.days) gemStore = parsed;
    }
  } catch (e) {}

  const gemModel = String(props.getProperty("GEMINI_MODEL") || "gemini-3.5-flash-lite").trim();
  const gemConfigured = Boolean(String(props.getProperty("GEMINI_API_KEY") || "").trim());
  const gemToday = gemStore.days[today] || { requests: 0, promptTokens: 0, outputTokens: 0, totalTokens: 0 };

  let monthReqs = 0;
  let monthPrompt = 0;
  let monthOutput = 0;
  let monthTotal = 0;
  const gemModelMap = {};
  Object.keys(gemStore.days).forEach((d) => {
    if (d.indexOf(thisMonth) === 0) {
      const row = gemStore.days[d] || {};
      monthReqs += Number(row.requests) || 0;
      monthPrompt += Number(row.promptTokens) || 0;
      monthOutput += Number(row.outputTokens) || 0;
      monthTotal += Number(row.totalTokens) || 0;
      if (row.models && typeof row.models === "object") {
        Object.keys(row.models).forEach((mk) => {
          const mv = row.models[mk] || {};
          if (!gemModelMap[mk]) gemModelMap[mk] = { model: mk, requests: 0, totalTokens: 0 };
          gemModelMap[mk].requests += Number(mv.requests) || 0;
          gemModelMap[mk].totalTokens += Number(mv.totalTokens) || 0;
        });
      } else if (row.model && (Number(row.requests) || 0) > 0) {
        if (!gemModelMap[row.model]) gemModelMap[row.model] = { model: row.model, requests: 0, totalTokens: 0 };
        gemModelMap[row.model].requests += Number(row.requests) || 0;
        gemModelMap[row.model].totalTokens += Number(row.totalTokens) || 0;
      }
    }
  });
  const gemModels = Object.keys(gemModelMap)
    .map((k) => gemModelMap[k])
    .sort((a, b) => b.totalTokens - a.totalTokens);
  if (!gemModels.length && gemConfigured) {
    gemModels.push({ model: gemModel, requests: 0, totalTokens: 0 });
  }

  // 直近7日配列
  const recent7 = [];
  for (let i = 6; i >= 0; i--) {
    const dt = new Date();
    dt.setDate(dt.getDate() - i);
    const dk = Utilities.formatDate(dt, "Asia/Tokyo", "yyyy-MM-dd");
    const row = gemStore.days[dk] || {};
    recent7.push({
      date: dk,
      requests: Number(row.requests) || 0,
      totalTokens: Number(row.totalTokens) || 0,
    });
  }

  // 目安単価（USD / 1M tokens: Flash Lite系 $0.10 in / $0.40 out）
  const estUsd = (monthPrompt / 1000000) * 0.1 + (monthOutput / 1000000) * 0.4;

  const gemini = {
    configured: gemConfigured,
    model: gemModel,
    models: gemModels,
    today: gemToday,
    month: {
      month: thisMonth,
      requests: monthReqs,
      promptTokens: monthPrompt,
      outputTokens: monthOutput,
      totalTokens: monthTotal,
      estimatedUsd: Number(estUsd.toFixed(6)),
    },
    recent7: recent7,
  };

  // 2. OpenAI（ChatGPT API: OPENAI_ADMIN_KEY が設定されている場合のみ自動取得）
  const openaiKey = String(props.getProperty("OPENAI_ADMIN_KEY") || props.getProperty("OPENAI_API_KEY") || "").trim();
  let openai = {
    configured: Boolean(openaiKey),
    monthUsd: 0,
    todayUsd: 0,
    monthTokens: 0,
    monthRequests: 0,
    models: [],
    recent7: [],
    error: "",
  };

  if (openaiKey) {
    try {
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const startSec = Math.floor(monthStart.getTime() / 1000);

      // Costs API
      const costUrl = "https://api.openai.com/v1/organization/costs?start_time=" + startSec + "&bucket_width=1d&limit=31";
      const costResp = UrlFetchApp.fetch(costUrl, {
        muteHttpExceptions: true,
        headers: { Authorization: "Bearer " + openaiKey },
      });
      const costCode = costResp.getResponseCode();
      if (costCode >= 200 && costCode < 300) {
        const costJson = JSON.parse(costResp.getContentText() || "{}");
        const dayMap = {};
        let sumUsd = 0;
        (costJson.data || []).forEach((bucket) => {
          const dk = Utilities.formatDate(new Date((bucket.start_time || 0) * 1000), "Asia/Tokyo", "yyyy-MM-dd");
          let dayUsd = 0;
          (bucket.results || []).forEach((r) => {
            const val = Number(r && r.amount && r.amount.value) || 0;
            dayUsd += val;
          });
          sumUsd += dayUsd;
          dayMap[dk] = (dayMap[dk] || 0) + dayUsd;
        });
        openai.monthUsd = Number(sumUsd.toFixed(4));
        openai.todayUsd = Number((dayMap[today] || 0).toFixed(4));
        for (let i = 6; i >= 0; i--) {
          const dt = new Date();
          dt.setDate(dt.getDate() - i);
          const dk = Utilities.formatDate(dt, "Asia/Tokyo", "yyyy-MM-dd");
          openai.recent7.push({ date: dk, usd: Number((dayMap[dk] || 0).toFixed(4)) });
        }
      } else {
        openai.error =
          costCode === 401 || costCode === 403
            ? "OpenAI Costs API は Admin API Key（sk-admin-...）が必要です（GASプロパティ: OPENAI_ADMIN_KEY）"
            : "OpenAI API エラー (HTTP " + costCode + ")";
      }

      // Usage API（モデル別内訳・トークン＆回数も自動取得）
      if (!openai.error) {
        const usageUrl =
          "https://api.openai.com/v1/organization/usage/completions?start_time=" +
          startSec +
          "&bucket_width=1d&limit=31&group_by[]=model";
        const uResp = UrlFetchApp.fetch(usageUrl, {
          muteHttpExceptions: true,
          headers: { Authorization: "Bearer " + openaiKey },
        });
        if (uResp.getResponseCode() >= 200 && uResp.getResponseCode() < 300) {
          const uJson = JSON.parse(uResp.getContentText() || "{}");
          let tok = 0;
          let reqs = 0;
          const modelMap = {};
          (uJson.data || []).forEach((bucket) => {
            (bucket.results || []).forEach((r) => {
              const t = (Number(r.input_tokens) || 0) + (Number(r.output_tokens) || 0);
              const q = Number(r.num_model_requests) || 0;
              tok += t;
              reqs += q;
              const mName = String(r.model || "openai").trim();
              if (!modelMap[mName]) modelMap[mName] = { model: mName, requests: 0, totalTokens: 0 };
              modelMap[mName].requests += q;
              modelMap[mName].totalTokens += t;
            });
          });
          openai.monthTokens = tok;
          openai.monthRequests = reqs;
          openai.models = Object.keys(modelMap)
            .map((k) => modelMap[k])
            .sort((a, b) => b.totalTokens - a.totalTokens);
        }
      }
    } catch (err) {
      openai.error = err && err.message ? err.message : String(err);
    }
  }

  return {
    ok: true,
    mode: "ai_usage",
    month: thisMonth,
    gemini: gemini,
    openai: openai,
    quota: loadAiQuota_(),
    updatedAt: new Date().toISOString(),
  };
}

function loadAiQuota_() {
  const props = PropertiesService.getScriptProperties();
  const def = {
    neon: { pct: 0, resetAt: 0, updatedAt: "", meta: "", source: "" },
    astra: { pct: 0, resetAt: 0, updatedAt: "", meta: "", source: "" },
  };
  try {
    const raw = props.getProperty("GROW_AI_QUOTA_V1");
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    const norm = (x) => ({
      pct: Math.min(100, Math.max(0, Math.round(Number(x && x.pct) || 0))),
      resetAt: Number(x && x.resetAt) || 0,
      updatedAt: String((x && x.updatedAt) || ""),
      meta: String((x && x.meta) || ""),
      source: String((x && x.source) || ""),
    });
    return {
      neon: norm(parsed && parsed.neon),
      astra: norm(parsed && parsed.astra),
    };
  } catch (e) {
    return def;
  }
}

function setAiQuota_(req) {
  const props = PropertiesService.getScriptProperties();
  const cur = loadAiQuota_();
  const nowIso = new Date().toISOString();
  const reqSource = String((req && req.source) || "manual").trim();

  function applyOne_(key, pctVal, resetAtVal, hoursVal, metaVal) {
    const target = cur[key];
    let changed = false;
    if (pctVal !== undefined && pctVal !== null && pctVal !== "") {
      const n = Number(pctVal);
      if (!isNaN(n)) {
        target.pct = Math.min(100, Math.max(0, Math.round(n)));
        changed = true;
      }
    }
    if (resetAtVal !== undefined && resetAtVal !== null && resetAtVal !== "") {
      const r = Number(resetAtVal);
      if (!isNaN(r)) {
        target.resetAt = r;
        changed = true;
      }
    } else if (hoursVal !== undefined && hoursVal !== null && hoursVal !== "") {
      if (String(hoursVal) === "midnight") {
        const d = new Date();
        d.setHours(24, 0, 0, 0);
        target.resetAt = d.getTime();
        changed = true;
      } else if (String(hoursVal) === "0" || String(hoursVal) === "clear") {
        target.resetAt = 0;
        changed = true;
      } else {
        const h = Number(hoursVal);
        if (!isNaN(h) && h > 0) {
          target.resetAt = Date.now() + h * 3600000;
          changed = true;
        }
      }
    }
    if (metaVal !== undefined && metaVal !== null && metaVal !== "") {
      target.meta = String(metaVal).slice(0, 140);
      changed = true;
    }
    if (changed) {
      target.updatedAt = nowIso;
      target.source = reqSource;
    }
  }

  // 単一指定（model=neon|astra, pct=40, hours=3）または同時指定（neonPct, astraPct 等）両対応
  const m = String((req && req.model) || "").toLowerCase();
  if (m === "neon" || m === "gemini") {
    applyOne_("neon", req.pct, req.resetAt, req.hours, req.meta);
  } else if (m === "astra" || m === "chatgpt" || m === "gpt") {
    applyOne_("astra", req.pct, req.resetAt, req.hours, req.meta);
  }
  applyOne_("neon", req && req.neonPct, req && req.neonResetAt, req && req.neonHours, req && req.neonMeta);
  applyOne_("astra", req && req.astraPct, req && req.astraResetAt, req && req.astraHours, req && req.astraMeta);

  props.setProperty("GROW_AI_QUOTA_V1", JSON.stringify(cur));
  return {
    ok: true,
    mode: "ai_quota",
    quota: cur,
    updatedAt: nowIso,
  };
}

function fetchRssFeed_(rawUrl, limit) {
  const targetUrl = String(rawUrl || "").trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    return { error: "有効なRSS URL（http:// または https://）を入力してください" };
  }
  const maxItems = Math.max(1, Math.min(20, Number(limit) || 8));

  const resp = UrlFetchApp.fetch(targetUrl, {
    muteHttpExceptions: true,
    followRedirects: true,
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; GrowDashRSS/1.0)",
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
    },
  });
  const code = resp.getResponseCode();
  if (code < 200 || code >= 300) {
    return { error: "RSSの取得に失敗しました (HTTP " + code + ")" };
  }

  const xmlText = resp.getContentText("UTF-8");
  let feedTitle = "";
  const items = [];

  try {
    const doc = XmlService.parse(xmlText);
    const root = doc.getRootElement();
    const rootName = root.getName().toLowerCase();

    if (rootName === "rss" || rootName === "rdf") {
      const channel = getChildByLocalName_(root, "channel") || root;
      feedTitle = getChildTextByLocalName_(channel, "title") || targetUrl;
      const itemEls = getChildrenByLocalName_(channel, "item");
      const list = itemEls.length ? itemEls : getChildrenByLocalName_(root, "item");
      for (let i = 0; i < Math.min(list.length, maxItems); i++) {
        const el = list[i];
        const title = cleanXmlText_(getChildTextByLocalName_(el, "title"));
        const link = cleanXmlText_(getChildTextByLocalName_(el, "link"));
        const pubDate = cleanXmlText_(
          getChildTextByLocalName_(el, "pubDate") ||
            getChildTextByLocalName_(el, "date") ||
            getChildTextByLocalName_(el, "updated")
        );
        const desc = cleanXmlText_(
          getChildTextByLocalName_(el, "description") ||
            getChildTextByLocalName_(el, "encoded") ||
            getChildTextByLocalName_(el, "summary")
        );
        if (title || link) {
          items.push({
            title: title || link,
            link: link,
            pubDate: pubDate,
            snippet: desc.slice(0, 260),
          });
        }
      }
    } else if (rootName === "feed") {
      feedTitle = cleanXmlText_(getChildTextByLocalName_(root, "title")) || targetUrl;
      const entries = getChildrenByLocalName_(root, "entry");
      for (let i = 0; i < Math.min(entries.length, maxItems); i++) {
        const el = entries[i];
        const title = cleanXmlText_(getChildTextByLocalName_(el, "title"));
        let link = "";
        const linkEls = getChildrenByLocalName_(el, "link");
        for (let k = 0; k < linkEls.length; k++) {
          const href = linkEls[k].getAttribute("href");
          const rel = linkEls[k].getAttribute("rel");
          if (href && (!rel || rel.getValue() === "alternate")) {
            link = href.getValue();
            break;
          }
          if (!link && href) link = href.getValue();
        }
        const pubDate = cleanXmlText_(
          getChildTextByLocalName_(el, "published") || getChildTextByLocalName_(el, "updated")
        );
        const desc = cleanXmlText_(
          getChildTextByLocalName_(el, "summary") || getChildTextByLocalName_(el, "content")
        );
        if (title || link) {
          items.push({
            title: title || link,
            link: link,
            pubDate: pubDate,
            snippet: desc.slice(0, 260),
          });
        }
      }
    }
  } catch (e) {
    // XMLパーサ失敗時は簡易正規表現フォールバック
    const titleMatch = xmlText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    feedTitle = titleMatch ? cleanXmlText_(titleMatch[1]) : targetUrl;
    const itemRegex = /<(?:item|entry)[\s\S]*?<\/(?:item|entry)>/gi;
    const blocks = xmlText.match(itemRegex) || [];
    for (let i = 0; i < Math.min(blocks.length, maxItems); i++) {
      const b = blocks[i];
      const t = b.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const l = b.match(/<link[^>]*href=["']([^"']+)["']/i) || b.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
      const d = b.match(/<(?:pubDate|published|updated|dc:date)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated|dc:date)>/i);
      const s = b.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i);
      items.push({
        title: t ? cleanXmlText_(t[1]) : "(無題)",
        link: l ? cleanXmlText_(l[1]) : "",
        pubDate: d ? cleanXmlText_(d[1]) : "",
        snippet: s ? cleanXmlText_(s[1]).slice(0, 260) : "",
      });
    }
  }

  return {
    ok: true,
    mode: "rss",
    url: targetUrl,
    feedTitle: feedTitle || targetUrl,
    items: items,
    updatedAt: new Date().toISOString(),
  };
}

function getChildByLocalName_(parent, name) {
  const children = parent.getChildren();
  const target = name.toLowerCase();
  for (let i = 0; i < children.length; i++) {
    if (children[i].getName().toLowerCase() === target) return children[i];
  }
  return null;
}

function getChildrenByLocalName_(parent, name) {
  const children = parent.getChildren();
  const target = name.toLowerCase();
  const res = [];
  for (let i = 0; i < children.length; i++) {
    if (children[i].getName().toLowerCase() === target) res.push(children[i]);
  }
  return res;
}

function getChildTextByLocalName_(parent, name) {
  const el = getChildByLocalName_(parent, name);
  return el ? el.getText() : "";
}

function cleanXmlText_(str) {
  return decodeEntities_(
    String(str || "")
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function checkSites_(rawUrls) {
  let list = [];
  if (Array.isArray(rawUrls)) {
    list = rawUrls.map((u) => String(u || "").trim()).filter(Boolean);
  } else {
    list = String(rawUrls || "")
      .split(/[\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean);
  }

  list = list.filter((u) => /^https?:\/\//i.test(u)).slice(0, 10);
  if (!list.length) {
    return { error: "チェック対象のURL（https://...）を指定してください" };
  }

  const checkedAt = new Date().toISOString();
  const results = list.map((url) => {
    const start = Date.now();
    try {
      const resp = UrlFetchApp.fetch(url, {
        muteHttpExceptions: true,
        followRedirects: true,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; GrowDashMonitor/1.0)",
        },
      });
      const latencyMs = Date.now() - start;
      const status = resp.getResponseCode();
      const html = resp.getContentText("UTF-8") || "";
      const tm = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = tm ? cleanXmlText_(tm[1]).slice(0, 120) : "";
      return {
        url: url,
        ok: status >= 200 && status < 400,
        status: status,
        latencyMs: latencyMs,
        title: title,
        contentLength: html.length,
        error: "",
        checkedAt: checkedAt,
      };
    } catch (err) {
      return {
        url: url,
        ok: false,
        status: 0,
        latencyMs: Date.now() - start,
        title: "",
        contentLength: 0,
        error: err && err.message ? err.message : String(err),
        checkedAt: checkedAt,
      };
    }
  });

  return {
    ok: true,
    mode: "site_check",
    results: results,
    checkedAt: checkedAt,
  };
}
