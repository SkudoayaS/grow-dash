// Google Search Console 連携モジュール（Google Apps Script Webアプリ経由・自動取得）
const GSC_CONFIG_KEY = "growdash_gsc_gas_config_v1";

const GscApi = (() => {
  function loadConfig() {
    try {
      const parsed = JSON.parse(localStorage.getItem(GSC_CONFIG_KEY)) || {};
      return {
        gasUrl: parsed.gasUrl || "",
        apiToken: parsed.apiToken || "",
        siteUrl: parsed.siteUrl || "",
      };
    } catch {
      return { gasUrl: "", apiToken: "", siteUrl: "" };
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

  function isConfigured() {
    return Boolean(loadConfig().gasUrl.trim());
  }

  function isConnected() {
    return isConfigured();
  }

  function disconnect() {
    saveConfig({ gasUrl: "", apiToken: "", siteUrl: "" });
  }

  async function fetchDashboardData(siteUrl = "", days = 90) {
    const cfg = loadConfig();
    const baseUrl = cfg.gasUrl.trim();
    if (!baseUrl) {
      throw new Error("GAS ウェブアプリ URL が設定されていません");
    }

    const url = new URL(baseUrl);
    url.searchParams.set("days", String(days));
    if (siteUrl) url.searchParams.set("siteUrl", siteUrl);
    if (cfg.apiToken.trim()) url.searchParams.set("token", cfg.apiToken.trim());

    const res = await fetch(url.toString(), { method: "GET" });
    if (!res.ok) {
      throw new Error(`GAS取得エラー (${res.status})`);
    }
    const data = await res.json();
    if (data.error) {
      throw new Error(data.error);
    }

    return {
      isLive: true,
      siteUrl: data.siteUrl || siteUrl,
      sites: Array.isArray(data.sites) ? data.sites : [],
      daily: Array.isArray(data.daily) ? data.daily : [],
      devices: Array.isArray(data.devices) ? data.devices : [],
      queries: Array.isArray(data.queries) ? data.queries : [],
      updatedAt: data.updatedAt || new Date().toISOString(),
    };
  }

  return {
    loadConfig,
    saveConfig,
    isConfigured,
    isConnected,
    disconnect,
    fetchDashboardData,
  };
})();
