// GA4 リアルタイム＋ダーク地図ウィジェット（Leaflet + GAS経由）
const Ga4RealtimeWidget = (() => {
  const CONFIG_KEY = "growdash_ga4_config_v1";
  const GEOCODE_CACHE_KEY = "growdash_ga4_geocode_cache_v1";
  const AUTO_REFRESH_MS = 60000;
  const FETCH_TIMEOUT_MS = 15000;
  const JAPAN_CENTER = [36.2, 138.2];
  const JAPAN_ZOOM = 5;

  // 日本主要都市・東京23区・47都道府県庁所在地・政令指定都市・世界主要都市の座標辞書
  const CITY_COORDS = {
    tokyo: [35.6762, 139.6503, "東京"],
    shinjuku: [35.6938, 139.7034, "新宿"],
    shibuya: [35.658, 139.7016, "渋谷"],
    minato: [35.6581, 139.7514, "港区"],
    chiyoda: [35.694, 139.7536, "千代田区"],
    chuo: [35.6706, 139.772, "中央区"],
    setagaya: [35.6466, 139.6532, "世田谷区"],
    shinagawa: [35.6092, 139.7302, "品川区"],
    ota: [35.5614, 139.7161, "大田区"],
    toshima: [35.7261, 139.7166, "豊島区"],
    bunkyo: [35.7081, 139.7522, "文京区"],
    taito: [35.7126, 139.78, "台東区"],
    sumida: [35.7107, 139.8015, "墨田区"],
    koto: [35.6729, 139.8174, "江東区"],
    meguro: [35.6415, 139.6982, "目黒区"],
    nakano: [35.7074, 139.6638, "中野区"],
    suginami: [35.6995, 139.6364, "杉並区"],
    kita: [35.7528, 139.7335, "北区"],
    arakawa: [35.7361, 139.7834, "荒川区"],
    itabashi: [35.7512, 139.7092, "板橋区"],
    nerima: [35.7356, 139.6517, "練馬区"],
    adachi: [35.775, 139.8045, "足立区"],
    katsushika: [35.7434, 139.8472, "葛飾区"],
    edogawa: [35.7066, 139.8683, "江戸川区"],
    hachioji: [35.6664, 139.316, "八王子"],
    machida: [35.5467, 139.4469, "町田"],
    tachikawa: [35.698, 139.4138, "立川"],
    fuchu: [35.669, 139.4777, "府中"],
    chofu: [35.6506, 139.5407, "調布"],
    musashino: [35.7177, 139.5661, "武蔵野"],
    mitaka: [35.6835, 139.5596, "三鷹"],
    yokohama: [35.4437, 139.638, "横浜"],
    kawasaki: [35.5308, 139.7029, "川崎"],
    sagamihara: [35.5713, 139.3731, "相模原"],
    fujisawa: [35.3391, 139.491, "藤沢"],
    kamakura: [35.3192, 139.5467, "鎌倉"],
    yokosuka: [35.2813, 139.6722, "横須賀"],
    hiratsuka: [35.3274, 139.3497, "平塚"],
    chigasaki: [35.3339, 139.4046, "茅ヶ崎"],
    atsugi: [35.4431, 139.3618, "厚木"],
    odawara: [35.2646, 139.1522, "小田原"],
    osaka: [34.6937, 135.5023, "大阪"],
    sakai: [34.5733, 135.483, "堺"],
    higashiosaka: [34.6793, 135.6009, "東大阪"],
    suita: [34.7612, 135.5156, "吹田"],
    toyonaka: [34.7812, 135.4697, "豊中"],
    takatsuki: [34.8482, 135.6174, "高槻"],
    hirakata: [34.8144, 135.6506, "枚方"],
    ibaraki: [34.8164, 135.5683, "茨木"],
    yao: [34.6269, 135.6009, "八尾"],
    nagoya: [35.1815, 136.9066, "名古屋"],
    toyota: [35.0824, 137.1563, "豊田"],
    okazaki: [34.9547, 137.1744, "岡崎"],
    toyohashi: [34.7692, 137.3915, "豊橋"],
    ichinomiya: [35.3039, 136.8031, "一宮"],
    kasugai: [35.2475, 136.9722, "春日井"],
    sapporo: [43.0618, 141.3545, "札幌"],
    asahikawa: [43.7706, 142.365, "旭川"],
    hakodate: [41.7687, 140.7288, "函館"],
    obihiro: [42.9239, 143.1961, "帯広"],
    kushiro: [42.9849, 144.3814, "釧路"],
    fukuoka: [33.5902, 130.4017, "福岡"],
    kitakyushu: [33.8834, 130.8752, "北九州"],
    kurume: [33.3193, 130.5083, "久留米"],
    kobe: [34.6901, 135.1956, "神戸"],
    himeji: [34.8151, 134.6853, "姫路"],
    nishinomiya: [34.7376, 135.3414, "西宮"],
    amagasaki: [34.7336, 135.4064, "尼崎"],
    akashi: [34.6432, 134.9974, "明石"],
    takarazuka: [34.7998, 135.3602, "宝塚"],
    itami: [34.7844, 135.4011, "伊丹"],
    kyoto: [35.0116, 135.7681, "京都"],
    uji: [34.8843, 135.7997, "宇治"],
    saitama: [35.8617, 139.6455, "さいたま"],
    kawaguchi: [35.8077, 139.7242, "川口"],
    kawagoe: [35.9251, 139.4858, "川越"],
    tokorozawa: [35.7995, 139.4689, "所沢"],
    koshigaya: [35.8911, 139.7909, "越谷"],
    soka: [35.8254, 139.8055, "草加"],
    kasukabe: [35.9753, 139.7524, "春日部"],
    kumagaya: [36.1473, 139.3886, "熊谷"],
    chiba: [35.6074, 140.1065, "千葉"],
    funabashi: [35.6947, 139.9826, "船橋"],
    matsudo: [35.7876, 139.9032, "松戸"],
    kashiwa: [35.8676, 139.9757, "柏"],
    ichikawa: [35.7219, 139.9311, "市川"],
    ichihara: [35.498, 140.1155, "市原"],
    yachiyo: [35.7225, 140.0998, "八千代"],
    urayasu: [35.6532, 139.902, "浦安"],
    narashino: [35.6808, 140.0268, "習志野"],
    nagareyama: [35.8563, 139.9026, "流山"],
    hiroshima: [34.3853, 132.4553, "広島"],
    fukuyama: [34.4859, 133.3623, "福山"],
    kure: [34.2492, 132.5656, "呉"],
    sendai: [38.2682, 140.8694, "仙台"],
    niigata: [37.9162, 139.0364, "新潟"],
    nagaoka: [37.4462, 138.8513, "長岡"],
    hamamatsu: [34.7108, 137.7261, "浜松"],
    shizuoka: [34.9756, 138.3828, "静岡"],
    fuji: [35.1614, 138.6763, "富士"],
    numazu: [35.0956, 138.8635, "沼津"],
    kumamoto: [32.8031, 130.7079, "熊本"],
    okayama: [34.6551, 133.9195, "岡山"],
    kurashiki: [34.585, 133.772, "倉敷"],
    kagoshima: [31.5966, 130.5571, "鹿児島"],
    utsunomiya: [36.5551, 139.8828, "宇都宮"],
    matsuyama: [33.8392, 132.7657, "松山"],
    kanazawa: [36.5613, 136.6562, "金沢"],
    naha: [26.2124, 127.6809, "那覇"],
    nagano: [36.6486, 138.1942, "長野"],
    matsumoto: [36.238, 137.972, "松本"],
    takamatsu: [34.3428, 134.0466, "高松"],
    toyama: [36.6959, 137.2137, "富山"],
    gifu: [35.4233, 136.7607, "岐阜"],
    miyazaki: [31.9077, 131.4202, "宮崎"],
    oita: [33.2382, 131.6126, "大分"],
    nagasaki: [32.7503, 129.8777, "長崎"],
    wakayama: [34.2305, 135.1708, "和歌山"],
    nara: [34.6851, 135.8048, "奈良"],
    akita: [39.72, 140.1026, "秋田"],
    aomori: [40.8221, 140.7474, "青森"],
    morioka: [39.702, 141.1545, "盛岡"],
    yamagata: [38.2554, 140.3396, "山形"],
    fukushima: [37.7608, 140.4747, "福島"],
    koriyama: [37.4005, 140.3597, "郡山"],
    iwaki: [37.0504, 140.8877, "いわき"],
    mito: [36.3659, 140.4712, "水戸"],
    tsukuba: [36.0835, 140.0766, "つくば"],
    maebashi: [36.3895, 139.0634, "前橋"],
    takasaki: [36.3219, 139.0033, "高崎"],
    kofu: [35.6621, 138.5683, "甲府"],
    tsu: [34.7186, 136.5057, "津"],
    yokkaichi: [34.965, 136.6244, "四日市"],
    otsu: [35.0179, 135.8546, "大津"],
    kusatsu: [35.0185, 135.9606, "草津"],
    fukui: [36.0641, 136.2195, "福井"],
    tottori: [35.5011, 134.2351, "鳥取"],
    matsue: [35.4681, 133.0484, "松江"],
    yamaguchi: [34.1785, 131.4737, "山口"],
    shimonoseki: [33.9578, 130.9415, "下関"],
    tokushima: [34.0703, 134.5548, "徳島"],
    kochi: [33.5597, 133.5311, "高知"],
    saga: [33.2635, 130.3009, "佐賀"],
    // 海外主要都市
    seoul: [37.5665, 126.978, "ソウル"],
    busan: [35.1796, 129.0756, "釜山"],
    taipei: [25.033, 121.5654, "台北"],
    "hong kong": [22.3193, 114.1694, "香港"],
    singapore: [1.3521, 103.8198, "シンガポール"],
    shanghai: [31.2304, 121.4737, "上海"],
    beijing: [39.9042, 116.4074, "北京"],
    bangkok: [13.7563, 100.5018, "バンコク"],
    "new york": [40.7128, -74.006, "ニューヨーク"],
    "los angeles": [34.0522, -118.2437, "ロサンゼルス"],
    "san francisco": [37.7749, -122.4194, "サンフランシスコ"],
    ashburn: [39.0438, -77.4875, "アッシュバーン"],
    london: [51.5072, -0.1276, "ロンドン"],
    paris: [48.8566, 2.3522, "パリ"],
    frankfurt: [50.1109, 8.6821, "フランクフルト"],
    sydney: [-33.8688, 151.2093, "シドニー"],
  };

  const COUNTRY_COORDS = {
    japan: [36.2, 138.2, "日本"],
    "united states": [39.8, -98.5, "アメリカ"],
    "south korea": [36.5, 127.8, "韓国"],
    taiwan: [23.7, 121.0, "台湾"],
    "hong kong": [22.3, 114.2, "香港"],
    china: [35.8, 104.1, "中国"],
    singapore: [1.35, 103.8, "シンガポール"],
    thailand: [15.8, 100.9, "タイ"],
    vietnam: [14.0, 108.2, "ベトナム"],
    philippines: [12.8, 121.7, "フィリピン"],
    indonesia: [-0.8, 113.9, "インドネシア"],
    australia: [-25.2, 133.7, "オーストラリア"],
    canada: [56.1, -106.3, "カナダ"],
    "united kingdom": [55.3, -3.4, "イギリス"],
    germany: [51.1, 10.4, "ドイツ"],
    france: [46.2, 2.2, "フランス"],
    india: [20.5, 78.9, "インド"],
    brazil: [-14.2, -51.9, "ブラジル"],
  };

  const SAMPLE_DATA = {
    isLive: false,
    activeUsers: 18,
    locations: [
      { country: "Japan", city: "Tokyo", users: 8 },
      { country: "Japan", city: "Osaka", users: 4 },
      { country: "Japan", city: "Fukuoka", users: 3 },
      { country: "Japan", city: "Nagoya", users: 2 },
      { country: "Japan", city: "Sapporo", users: 1 },
    ],
    updatedAt: "",
  };

  let map = null;
  let markerLayer = null;
  let resizeObserver = null;
  let refreshTimer = null;
  let isFetching = false;
  let lastData = SAMPLE_DATA;
  let lastError = "";
  let geocodeCache = loadGeocodeCache();
  let geocodeQueueRunning = false;
  const geocodePendingKeys = new Set();

  function loadGeocodeCache() {
    try {
      const parsed = JSON.parse(localStorage.getItem(GEOCODE_CACHE_KEY));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveGeocodeCache() {
    try {
      localStorage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(geocodeCache));
    } catch {
      // 無視
    }
  }

  function normalizeCityKey(rawCity) {
    const base = String(rawCity || "")
      .trim()
      .toLowerCase()
      .replace(/[’'`]/g, "")
      .replace(/[-_]/g, " ")
      .replace(/\s+/g, " ");
    if (!base || base === "(not set)") return "";
    return base
      .replace(/\s+(special\s+ward|ward|city|town|village|prefecture|metropolis|municipality|ku|shi|cho|machi|mura)$/i, "")
      .trim();
  }

  function loadConfig() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CONFIG_KEY)) || {};
      return {
        propertyId: String(parsed.propertyId || "").trim(),
        autoRefresh: parsed.autoRefresh !== false,
      };
    } catch {
      return { propertyId: "", autoRefresh: true };
    }
  }

  function saveConfig(patch) {
    const next = { ...loadConfig(), ...patch };
    next.propertyId = String(next.propertyId || "").trim().replace(/^properties\//i, "");
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
    } catch {
      // 無視
    }
    updateAutoRefreshButton();
    scheduleAutoRefresh();
    return next;
  }

  function isReadyForLive() {
    const gasReady = typeof GscApi !== "undefined" && GscApi.isConfigured();
    const cfg = loadConfig();
    return Boolean(gasReady && /^\d+$/.test(cfg.propertyId));
  }

  function isWidgetVisible() {
    const el = document.querySelector('.widget-item[data-widget-id="ga4-realtime"]');
    if (!el) return false;
    const pool = document.getElementById("widgetPool");
    if (pool && pool.contains(el)) return false;
    return el.offsetParent !== null;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function resolveCoord(loc) {
    const rawCity = String(loc.city || "").trim();
    const rawCountry = String(loc.country || "").trim();
    const cityExact = rawCity.toLowerCase();
    const cityNorm = normalizeCityKey(rawCity);
    const countryKey = rawCountry.toLowerCase();

    if (cityExact && cityExact !== "(not set)") {
      const hit = CITY_COORDS[cityExact] || (cityNorm && CITY_COORDS[cityNorm]);
      if (hit) {
        const [lat, lng, jpName] = hit;
        return { lat, lng, label: jpName, sub: rawCity, isCountryFallback: false };
      }
      const cacheKey = `${cityNorm || cityExact}|${countryKey}`;
      const cached = geocodeCache[cacheKey];
      if (cached && Number.isFinite(cached.lat) && Number.isFinite(cached.lng)) {
        return { lat: cached.lat, lng: cached.lng, label: rawCity, sub: rawCountry, isCountryFallback: false };
      }
    }

    if (countryKey && countryKey !== "(not set)" && COUNTRY_COORDS[countryKey]) {
      const [lat, lng, jpName] = COUNTRY_COORDS[countryKey];
      const citySuffix = cityExact && cityExact !== "(not set)" ? ` (${rawCity})` : "";
      return {
        lat,
        lng,
        label: `${jpName}${citySuffix}`,
        sub: rawCountry,
        isCountryFallback: true,
        needsGeocode: Boolean(cityExact && cityExact !== "(not set)"),
        geocodeQuery: { city: rawCity, country: rawCountry, cacheKey: `${cityNorm || cityExact}|${countryKey}` },
      };
    }
    return null;
  }

  async function resolveUnknownCitiesAsync(queries) {
    const targets = queries.filter((q) => q && !geocodeCache[q.cacheKey] && !geocodePendingKeys.has(q.cacheKey));
    if (!targets.length || geocodeQueueRunning) return;
    geocodeQueueRunning = true;
    try {
      let updated = false;
      for (const q of targets.slice(0, 8)) {
        geocodePendingKeys.add(q.cacheKey);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const searchStr = q.country ? `${q.city}, ${q.country}` : q.city;
          const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(searchStr)}`;
          const res = await fetch(url, { headers: { Accept: "application/json" }, signal: controller.signal });
          if (res.ok) {
            const arr = await res.json();
            if (Array.isArray(arr) && arr[0]) {
              const lat = Number(arr[0].lat);
              const lng = Number(arr[0].lon);
              if (Number.isFinite(lat) && Number.isFinite(lng)) {
                geocodeCache[q.cacheKey] = { lat, lng };
                saveGeocodeCache();
                updated = true;
              }
            }
          }
        } catch {
          // ネットワークエラー時はフォールバック維持
        } finally {
          clearTimeout(timer);
        }
        await new Promise((r) => setTimeout(r, 1100));
      }
      if (updated) renderUI();
    } finally {
      geocodeQueueRunning = false;
    }
  }

  function ensureMap() {
    const container = document.getElementById("ga4RealtimeMap");
    if (!container) return false;
    if (map) return true;
    if (!isWidgetVisible() || container.clientWidth === 0 || container.clientHeight === 0) {
      return false;
    }
    if (typeof window.L === "undefined") {
      container.innerHTML = `<div class="ga4-map-fallback">地図ライブラリ（Leaflet）を読み込めませんでした。ネットワーク接続を確認して再読み込みしてください。</div>`;
      return false;
    }

    map = window.L.map(container, {
      center: JAPAN_CENTER,
      zoom: JAPAN_ZOOM,
      minZoom: 2,
      maxZoom: 12,
      zoomControl: true,
      attributionControl: true,
    });

    window.L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 16,
        attribution: 'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a>',
      }
    ).addTo(map);

    window.L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 16,
        opacity: 0.85,
        attribution: "",
      }
    ).addTo(map);

    markerLayer = window.L.layerGroup().addTo(map);

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        if (map && isWidgetVisible()) {
          map.invalidateSize({ animate: false });
        }
      });
      resizeObserver.observe(container);
    }

    return true;
  }

  function renderMarkers(locations) {
    if (!ensureMap() || !markerLayer) return { unmappedUsers: 0 };
    markerLayer.clearLayers();

    // 同一座標へフォールバックされた地域は合算して見やすく表示
    const grouped = new Map();
    const geocodeQueries = [];
    let unmappedUsers = 0;

    (locations || []).forEach((loc) => {
      const users = Number(loc.users) || 0;
      if (users <= 0) return;
      const resolved = resolveCoord(loc);
      if (!resolved) {
        unmappedUsers += users;
        return;
      }
      if (resolved.needsGeocode && resolved.geocodeQuery) {
        geocodeQueries.push(resolved.geocodeQuery);
      }
      const key = `${resolved.lat.toFixed(3)},${resolved.lng.toFixed(3)}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.users += users;
        if (!existing.details.includes(resolved.label)) {
          existing.details.push(resolved.label);
        }
      } else {
        grouped.set(key, {
          lat: resolved.lat,
          lng: resolved.lng,
          label: resolved.label,
          details: [resolved.label],
          users,
        });
      }
    });

    grouped.forEach((pt) => {
      const size = Math.min(34, Math.max(14, 12 + Math.round(Math.sqrt(pt.users) * 4.5)));
      const icon = window.L.divIcon({
        className: "ga4-pulse-icon-wrap",
        html: `<div class="ga4-pulse-dot" style="width:${size}px;height:${size}px;"><span class="ga4-pulse-ring"></span><span class="ga4-pulse-core">${pt.users >= 10 ? pt.users : ""}</span></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const titleText = pt.details.length > 1 ? `${pt.details.slice(0, 3).join(" / ")}` : pt.label;
      const popupHtml = `<div class="ga4-map-popup"><strong>${escapeHtml(titleText)}</strong><span>${pt.users.toLocaleString("ja-JP")} 人（直近30分）</span></div>`;

      window.L.marker([pt.lat, pt.lng], { icon })
        .bindTooltip(`${titleText}: ${pt.users}人`, { direction: "top", offset: [0, -size / 2], className: "ga4-map-tooltip" })
        .bindPopup(popupHtml, { className: "ga4-leaflet-popup" })
        .addTo(markerLayer);
    });

    if (geocodeQueries.length) {
      resolveUnknownCitiesAsync(geocodeQueries);
    }

    return { unmappedUsers };
  }

  function formatTime(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return "";
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  }

  function renderUI() {
    const countEl = document.getElementById("ga4ActiveUsersCount");
    const badgeEl = document.getElementById("ga4StatusBadge");
    const updatedEl = document.getElementById("ga4UpdatedAt");
    const noticeEl = document.getElementById("ga4SetupNotice");
    const errorEl = document.getElementById("ga4ErrorBanner");
    const footEl = document.getElementById("ga4MapFootnote");

    const ready = isReadyForLive();
    const data = ready && lastData.isLive ? lastData : SAMPLE_DATA;

    if (countEl) {
      countEl.textContent = Number(data.activeUsers || 0).toLocaleString("ja-JP");
    }

    if (badgeEl) {
      if (lastError) {
        badgeEl.textContent = "取得エラー";
        badgeEl.classList.remove("is-live");
        badgeEl.classList.add("is-error");
      } else if (ready && lastData.isLive) {
        badgeEl.textContent = "LIVE";
        badgeEl.classList.add("is-live");
        badgeEl.classList.remove("is-error");
      } else {
        badgeEl.textContent = "サンプル";
        badgeEl.classList.remove("is-live", "is-error");
      }
    }

    if (updatedEl) {
      const t = formatTime(data.updatedAt);
      updatedEl.textContent = t ? `更新 ${t}` : ready ? "取得待機中" : "プレビュー表示";
    }

    if (noticeEl) {
      noticeEl.hidden = ready;
    }

    if (errorEl) {
      errorEl.hidden = !lastError;
      if (lastError) errorEl.textContent = lastError;
    }

    const { unmappedUsers } = renderMarkers(data.locations);

    if (footEl) {
      const notes = [];
      if (unmappedUsers > 0) {
        notes.push(`地域未特定: ${unmappedUsers.toLocaleString("ja-JP")}人`);
      }
      if (ready && lastData.isLive && Number(data.activeUsers || 0) === 0) {
        notes.push("直近30分間のアクティブユーザーは0人です");
      }
      footEl.hidden = notes.length === 0;
      footEl.textContent = notes.join(" / ");
    }

    if (map && isWidgetVisible()) {
      setTimeout(() => map && map.invalidateSize({ animate: false }), 60);
    }
  }

  function updateAutoRefreshButton() {
    const btn = document.getElementById("ga4AutoRefreshBtn");
    if (!btn) return;
    const cfg = loadConfig();
    btn.classList.toggle("is-active", cfg.autoRefresh);
    btn.title = cfg.autoRefresh ? "60秒自動更新: ON（クリックでOFF）" : "60秒自動更新: OFF（クリックでON）";
    btn.textContent = cfg.autoRefresh ? "自動更新 ON" : "自動更新 OFF";
  }

  async function fetchRealtime(manual = false) {
    if (isFetching) return;
    if (!isReadyForLive()) {
      lastError = "";
      renderUI();
      if (manual && typeof window.showToast === "function") {
        window.showToast("先に設定から GAS URL と GA4 プロパティID（数字）を保存してください");
      }
      return;
    }

    const gasCfg = GscApi.loadConfig();
    const ga4Cfg = loadConfig();
    const refreshBtn = document.getElementById("ga4RefreshBtn");

    isFetching = true;
    if (refreshBtn) refreshBtn.classList.add("is-spinning");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const url = new URL(gasCfg.gasUrl.trim());
      url.searchParams.set("action", "ga4_realtime");
      url.searchParams.set("propertyId", ga4Cfg.propertyId);
      url.searchParams.set("_t", String(Date.now()));
      if (gasCfg.apiToken.trim()) url.searchParams.set("token", gasCfg.apiToken.trim());

      const res = await fetch(url.toString(), {
        method: "GET",
        redirect: "follow",
        cache: "no-store",
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`GAS通信エラー (${res.status})`);

      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error("GASからJSON以外が返りました。デプロイ設定（全員アクセス可）とURLを確認してください");
      }

      if (json.error) throw new Error(json.error);
      if (json.mode !== "ga4_realtime") {
        throw new Error("GASが旧バージョンです。gas/Code.gs を更新して「新バージョン」で再デプロイしてください");
      }

      lastData = {
        isLive: true,
        activeUsers: Number(json.activeUsers) || 0,
        locations: Array.isArray(json.locations) ? json.locations : [],
        updatedAt: json.updatedAt || new Date().toISOString(),
      };
      lastError = "";
      renderUI();

      if (manual && typeof window.showToast === "function") {
        window.showToast(`GA4リアルタイムを更新しました（現在 ${lastData.activeUsers}人）`);
      }
    } catch (err) {
      const msg =
        err && err.name === "AbortError"
          ? "GA4リアルタイム取得がタイムアウトしました（15秒）"
          : err?.message || "GA4リアルタイムの取得に失敗しました";
      lastError = msg;
      renderUI();
      if (manual && typeof window.showToast === "function") {
        window.showToast(msg);
      }
    } finally {
      clearTimeout(timer);
      isFetching = false;
      if (refreshBtn) refreshBtn.classList.remove("is-spinning");
    }
  }

  function scheduleAutoRefresh() {
    clearInterval(refreshTimer);
    refreshTimer = null;
    const cfg = loadConfig();
    if (!cfg.autoRefresh) return;

    refreshTimer = setInterval(() => {
      if (document.hidden || !isWidgetVisible() || !isReadyForLive()) return;
      fetchRealtime(false);
    }, AUTO_REFRESH_MS);
  }

  function resetMapView() {
    if (!map) return;
    map.setView(JAPAN_CENTER, JAPAN_ZOOM, { animate: true });
  }

  function init() {
    const widget = document.querySelector('.widget-item[data-widget-id="ga4-realtime"]');
    if (!widget) return;

    updateAutoRefreshButton();
    renderUI();

    document.getElementById("ga4RefreshBtn")?.addEventListener("click", () => fetchRealtime(true));
    document.getElementById("ga4ResetViewBtn")?.addEventListener("click", resetMapView);
    document.getElementById("ga4AutoRefreshBtn")?.addEventListener("click", () => {
      const cfg = loadConfig();
      saveConfig({ autoRefresh: !cfg.autoRefresh });
    });

    const openSettings = () => {
      if (typeof window.openApiModal === "function") {
        window.openApiModal();
      }
    };
    document.getElementById("ga4OpenSettingsBtn")?.addEventListener("click", openSettings);
    document.getElementById("ga4NoticeOpenSettingsBtn")?.addEventListener("click", openSettings);

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && loadConfig().autoRefresh && isWidgetVisible() && isReadyForLive()) {
        fetchRealtime(false);
      }
    });

    scheduleAutoRefresh();
    if (isReadyForLive()) {
      fetchRealtime(false);
    }
  }

  document.addEventListener("DOMContentLoaded", init);

  return {
    CONFIG_KEY,
    loadConfig,
    saveConfig,
    refresh: fetchRealtime,
    render: renderUI,
    resetMapView,
  };
})();
