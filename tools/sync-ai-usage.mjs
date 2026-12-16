// XVVVV ローカルログ（Antigravity / gpt-astra）から 5時間枠・週間枠の使用量を自動集計し、GROW DASH の GAS へ送信
// 使い方: node tools/sync-ai-usage.mjs
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const DEFAULT_ENV_PATH = path.join(os.homedir(), "discord-agy-bot", ".env");

function loadEnvFile(envPath) {
  const result = {};
  try {
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key) result[key] = val;
    }
  } catch {
    // .env が無くても環境変数から読める場合は続行
  }
  return result;
}

const envMap = loadEnvFile(process.env.GROWDASH_ENV_PATH || DEFAULT_ENV_PATH);
const GAS_URL =
  (process.env.GROWDASH_GAS_URL || process.env.GSC_GAS_URL || envMap.GSC_GAS_URL || "").trim() ||
  "https://script.google.com/macros/s/AKfycbyplaVZuUuiVLe3Rh5QB_6c6EwMAIdLx13ElTiKtd7NJTtrZFfZKv-Dr-AQy_TUNSO9/exec";
const GAS_TOKEN = (
  process.env.GROWDASH_GAS_TOKEN ||
  process.env.GSC_GAS_TOKEN ||
  envMap.GROWDASH_GAS_TOKEN ||
  envMap.GSC_GAS_TOKEN ||
  ""
).trim();

// 5時間枠・週間（7日）枠の上限目安（体感に合わせて調整可能）
const NEON_5H_LIMIT = Number(process.env.NEON_5H_LIMIT) || 500;
const NEON_WEEK_LIMIT = Number(process.env.NEON_WEEK_LIMIT) || 2500;
const ASTRA_5H_LIMIT = Number(process.env.ASTRA_5H_LIMIT) || 40;
const ASTRA_WEEK_LIMIT = Number(process.env.ASTRA_WEEK_LIMIT) || 200;

const BRAIN_DIR = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain");
const CODEX_SESSIONS_DIR = path.join(os.homedir(), ".codex", "sessions");

function scanCodexRateLimits() {
  if (!fs.existsSync(CODEX_SESSIONS_DIR)) return null;
  const files = [];
  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".jsonl")) {
        try {
          files.push({ p, mtime: fs.statSync(p).mtimeMs });
        } catch {
          // ignore
        }
      }
    }
  }
  walk(CODEX_SESSIONS_DIR);
  files.sort((a, b) => b.mtime - a.mtime);

  for (const f of files.slice(0, 20)) {
    let content = "";
    try {
      content = fs.readFileSync(f.p, "utf8");
    } catch {
      continue;
    }
    const lines = content.split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line || !line.includes("rate_limits")) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      const rl = obj?.payload?.rate_limits || obj?.rate_limits;
      if (rl && (rl.primary || rl.secondary)) {
        return rl;
      }
    }
  }
  return null;
}

function fmtTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function scanLogs() {
  const now = Date.now();
  const cut5h = now - 5 * 3600 * 1000;
  const cut7d = now - 7 * 24 * 3600 * 1000;
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const cutToday = todayStart.getTime();

  const neon5h = { calls: 0, tok: 0, oldest: 0 };
  const neonWeek = { calls: 0, tok: 0, oldest: 0 };
  const neonToday = { calls: 0 };

  const astra5h = { calls: 0, oldest: 0 };
  const astraWeek = { calls: 0, oldest: 0 };
  const astraToday = { calls: 0 };

  if (!fs.existsSync(BRAIN_DIR)) {
    return { neon5h, neonWeek, neonToday, astra5h, astraWeek, astraToday };
  }

  for (const dir of fs.readdirSync(BRAIN_DIR)) {
    const file = path.join(BRAIN_DIR, dir, ".system_generated", "logs", "transcript.jsonl");
    if (!fs.existsSync(file)) continue;
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    // 直近8日以内に更新された会話ログのみスキャン
    if (now - stat.mtimeMs > 8 * 24 * 3600 * 1000) continue;

    let content = "";
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }

    for (const line of content.split("\n")) {
      if (!line.trim()) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      const ts = Date.parse(obj.created_at || "");
      if (!ts || ts < cut7d) continue;

      // Gemini 4 Neon（Gemini系モデル応答）
      if (obj.source === "MODEL" && obj.model && /neon|gemini/i.test(String(obj.model))) {
        const tok = (Number(obj.input_tokens) || 0) + (Number(obj.output_tokens) || 0);
        neonWeek.calls++;
        neonWeek.tok += tok;
        if (!neonWeek.oldest || ts < neonWeek.oldest) neonWeek.oldest = ts;

        if (ts >= cut5h) {
          neon5h.calls++;
          neon5h.tok += tok;
          if (!neon5h.oldest || ts < neon5h.oldest) neon5h.oldest = ts;
        }
        if (ts >= cutToday) neonToday.calls++;
      }

      // GPT 6.3 Astra（ask_gpt_astra ツール呼び出し）
      if (obj.source === "MODEL" && line.includes("ask_gpt_astra")) {
        astraWeek.calls++;
        if (!astraWeek.oldest || ts < astraWeek.oldest) astraWeek.oldest = ts;

        if (ts >= cut5h) {
          astra5h.calls++;
          if (!astra5h.oldest || ts < astra5h.oldest) astra5h.oldest = ts;
        }
        if (ts >= cutToday) astraToday.calls++;
      }
    }
  }

  return { neon5h, neonWeek, neonToday, astra5h, astraWeek, astraToday };
}

async function main() {
  const now = Date.now();
  const { neon5h, neonWeek, neonToday, astra5h, astraWeek, astraToday } = scanLogs();
  const codexRl = scanCodexRateLimits();

  const neonPct = Math.min(100, Math.round((neon5h.calls / NEON_5H_LIMIT) * 100));
  const neonWeekPct = Math.min(100, Math.round((neonWeek.calls / NEON_WEEK_LIMIT) * 100));
  const neonResetAt = neon5h.oldest ? neon5h.oldest + 5 * 3600 * 1000 : 0;
  const neonWeekResetAt = neonWeek.oldest ? neonWeek.oldest + 7 * 24 * 3600 * 1000 : 0;

  let astraPct = Math.min(100, Math.round((astra5h.calls / ASTRA_5H_LIMIT) * 100));
  let astraWeekPct = Math.min(100, Math.round((astraWeek.calls / ASTRA_WEEK_LIMIT) * 100));
  let astraResetAt = astra5h.oldest ? astra5h.oldest + 5 * 3600 * 1000 : 0;
  let astraWeekResetAt = astraWeek.oldest ? astraWeek.oldest + 7 * 24 * 3600 * 1000 : 0;
  let astraMeta = `${astra5h.calls}/${ASTRA_5H_LIMIT}回 ・ 今日 ${astraToday.calls}回`;
  let astraWeekMeta = `${astraWeek.calls}/${ASTRA_WEEK_LIMIT}回`;

  if (codexRl) {
    const plan = codexRl.plan_type ? ` (${codexRl.plan_type})` : "";
    if (codexRl.primary) {
      const pReset = (Number(codexRl.primary.resets_at) || 0) * 1000;
      const pActive = !pReset || pReset > now;
      astraPct = pActive ? Math.min(100, Math.max(0, Math.round(Number(codexRl.primary.used_percent) || 0))) : 0;
      astraResetAt = pActive ? pReset : 0;
      astraMeta = `Codex実測${plan}`;
    }
    if (codexRl.secondary) {
      const sReset = (Number(codexRl.secondary.resets_at) || 0) * 1000;
      const sActive = !sReset || sReset > now;
      astraWeekPct = sActive ? Math.min(100, Math.max(0, Math.round(Number(codexRl.secondary.used_percent) || 0))) : 0;
      astraWeekResetAt = sActive ? sReset : 0;
      astraWeekMeta = `Codex実測${plan}`;
    }
  }

  const payload = {
    action: "ai_quota_set",
    ...(GAS_TOKEN ? { token: GAS_TOKEN } : {}),
    source: "auto",
    neonPct,
    neonResetAt,
    neonMeta: `${neon5h.calls}/${NEON_5H_LIMIT}回 (${fmtTokens(neon5h.tok)} tok) ・ 今日 ${neonToday.calls}回`,
    neonWeekPct,
    neonWeekResetAt,
    neonWeekMeta: `${neonWeek.calls}/${NEON_WEEK_LIMIT}回 (${fmtTokens(neonWeek.tok)} tok)`,
    astraPct,
    astraResetAt,
    astraMeta,
    astraWeekPct,
    astraWeekResetAt,
    astraWeekMeta,
  };

  const resp = await fetch(GAS_URL, {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}: ${text.slice(0, 200)}`);
  }
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON response: ${text.slice(0, 200)}`);
  }
  if (parsed && parsed.error) {
    throw new Error(`GAS error: ${parsed.error}`);
  }
  console.log("Synced:", text);
}

main().catch((err) => {
  console.error("Sync failed:", err.message || err);
  process.exit(1);
});
