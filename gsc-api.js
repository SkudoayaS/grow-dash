// Google Search Console API v1 直接連携モジュール（GIS OAuth 2.0）
const GSC_CONFIG_KEY = "growdash_gsc_api_config_v1";
const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

const GscApi = (() => {
  let accessToken = null;
  let tokenClient = null;
  let activeClientId = "";

  function loadConfig() {
    try {
      return JSON.parse(localStorage.getItem(GSC_CONFIG_KEY)) || { clientId: "", siteUrl: "" };
    } catch {
      return { clientId: "", siteUrl: "" };
    }
  }

  function saveConfig(patch) {
    const next = { ...loadConfig(), ...patch };
    try {
      localStorage.setItem(GSC_CONFIG_KEY, JSON.stringify(next));
    } catch {
      // 無視
    }
    return next;
  }

  function isFileProtocol() {
    return window.location.protocol === "file:";
  }

  function formatDateYMD(date) {
    return date.toISOString().slice(0, 10);
  }

  function requestAccessToken(clientId) {
    return new Promise((resolve, reject) => {
      if (isFileProtocol()) {
        reject(new Error("file:// ではGoogleログインできません。http://localhost または HTTPS で開いてください。"));
        return;
      }
      if (!window.google?.accounts?.oauth2) {
        reject(new Error("Google認証ライブラリの読み込み中です。数秒後に再試行してください。"));
        return;
      }
      if (!clientId) {
        reject(new Error("Google OAuth クライアントIDを設定してください。"));
        return;
      }

      if (!tokenClient || activeClientId !== clientId) {
        activeClientId = clientId;
        tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: GSC_SCOPE,
          callback: () => {},
        });
      }

      tokenClient.callback = (resp) => {
        if (resp.error) {
          reject(new Error(`Google認証エラー: ${resp.error}`));
          return;
        }
        accessToken = resp.access_token;
        resolve(accessToken);
      };

      tokenClient.requestAccessToken({ prompt: accessToken ? "" : "consent" });
    });
  }

  async function apiFetch(url, options = {}) {
    if (!accessToken) throw new Error("未認証です。先にGoogleアカウントで接続してください。");
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const msg = errBody?.error?.message || `HTTP ${res.status}`;
      if (res.status === 401) accessToken = null;
      throw new Error(`GSC APIエラー: ${msg}`);
    }
    return res.json();
  }

  async function listSites() {
    const data = await apiFetch("https://www.googleapis.com/webmasters/v3/sites");
    return (data.siteEntry || [])
      .filter((s) => s.permissionLevel !== "siteUnverifiedUser")
      .map((s) => s.siteUrl)
      .sort();
  }

  async function fetchDashboardData(siteUrl, days = 90) {
    const end = new Date();
    end.setDate(end.getDate() - 2); // GSCデータの遅延（約2日）を考慮
    const start = new Date(end);
    start.setDate(end.getDate() - (days - 1));

    const startDate = formatDateYMD(start);
    const endDate = formatDateYMD(end);
    const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;

    const query = (body) =>
      apiFetch(endpoint, {
        method: "POST",
        body: JSON.stringify({ startDate, endDate, ...body }),
      });

    const [dailyRes, deviceRes, queryRes] = await Promise.all([
      query({ dimensions: ["date"], rowLimit: 250 }),
      query({ dimensions: ["device"], rowLimit: 10 }),
      query({ dimensions: ["query"], rowLimit: 15 }),
    ]);

    const daily = (dailyRes.rows || [])
      .map((r) => ({
        date: r.keys[0],
        clicks: r.clicks || 0,
        impressions: r.impressions || 0,
        ctr: (r.ctr || 0) * 100,
        position: r.position || 0,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const palette = ["#8B5CF6", "#FB7185", "#2DD4BF", "#F59E0B"];
    const deviceNames = { MOBILE: "モバイル", DESKTOP: "PC", TABLET: "タブレット" };
    const devices = (deviceRes.rows || [])
      .map((r, i) => ({
        label: deviceNames[String(r.keys[0]).toUpperCase()] || r.keys[0],
        clicks: r.clicks || 0,
        color: palette[i % palette.length],
      }))
      .filter((d) => d.clicks > 0);

    const queries = (queryRes.rows || [])
      .map((r) => ({
        query: r.keys[0],
        clicks: r.clicks || 0,
        impressions: r.impressions || 0,
        ctr: (r.ctr || 0) * 100,
        position: r.position || 0,
      }))
      .sort((a, b) => b.clicks - a.clicks);

    return { isLive: true, siteUrl, daily, devices, queries };
  }

  function disconnect() {
    if (accessToken && window.google?.accounts?.oauth2) {
      window.google.accounts.oauth2.revoke(accessToken, () => {});
    }
    accessToken = null;
  }

  return {
    loadConfig,
    saveConfig,
    isFileProtocol,
    isConnected: () => Boolean(accessToken),
    requestAccessToken,
    listSites,
    fetchDashboardData,
    disconnect,
  };
})();
