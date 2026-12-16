// XVVVV ローカルログ（Antigravity / gpt-astra）から実使用量を自動集計し、GROW DASH の GAS へ送信するスクリプト
// 使い方: node tools/sync-ai-usage.mjs
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const GAS_URL =
  process.env.GROWDASH_GAS_URL ||
  "https://script.google.com/macros/s/AKfycbyplaVZuUuiVLe3Rh5QB_6c6EwMAIdLx13ElTiKtd7NJTtrZFfZKv-Dr-AQy_TUNSO9/exec";

// 5時間ローリング枠の上限目安（必要に応じて調整可能）
const NEON_5H_LIMIT_CALLS = Number(process.env.NEON_5H_LIMIT_CALLS) || 500;
const ASTRA_5H_LIMIT_CALLS = Number(process.env.ASTRA_5H_LIMIT_CALLS) || 40;

const BRAIN_DIR = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain");

function fmtTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function scanLogs() {
  const now = Date.now();
  const cut5h = now - 5 * 3600 * 1000;
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const cutToday = todayStart.getTime();

  const neon5h = { calls: 0, inTok: 0, outTok: 0, oldest: 0 };
  const neonToday = { calls: 0, inTok: 0, outTok: 0 };
  const astra5h = { calls: 0, oldest: 0 };
  const astraToday = { calls: 0 };

  if (!fs.existsSync(BRAIN_DIR)) {
    return { neon5h, neonToday, astra5h, astraToday };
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
    // 直近48時間以内に更新された会話ログのみ高速スキャン
    if (now - stat.mtimeMs > 48 * 3600 * 1000) continue;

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
      if (!ts || (ts < cutToday && ts < cut5h)) continue;

      // Gemini 4 Neon（および Gemini 系モデル応答）
      if (obj.source === "MODEL" && obj.model && /neon|gemini/i.test(String(obj.model))) {
        const inp = Number(obj.input_tokens) || 0;
        const out = Number(obj.output_tokens) || 0;
        if (ts >= cut5h) {
          neon5h.calls++;
          neon5h.inTok += inp;
          neon5h.outTok += out;
          if (!neon5h.oldest || ts < neon5h.oldest) neon5h.oldest = ts;
        }
        if (ts >= cutToday) {
          neonToday.calls++;
          neonToday.inTok += inp;
          neonToday.outTok += out;
        }
      }

      // GPT 6.3 Astra（ask_gpt_astra ツール呼び出しのみ厳密カウント）
      if (obj.source === "MODEL" && line.includes("ask_gpt_astra")) {
        if (ts >= cut5h) {
          astra5h.calls++;
          if (!astra5h.oldest || ts < astra5h.oldest) astra5h.oldest = ts;
        }
        if (ts >= cutToday) {
          astraToday.calls++;
        }
      }
    }
  }

  return { neon5h, neonToday, astra5h, astraToday };
}

async function main() {
  const { neon5h, neonToday, astra5h, astraToday } = scanLogs();

  const neonPct = Math.min(100, Math.round((neon5h.calls / NEON_5H_LIMIT_CALLS) * 100));
  const astraPct = Math.min(100, Math.round((astra5h.calls / ASTRA_5H_LIMIT_CALLS) * 100));
  const neonResetAt = neon5h.oldest ? neon5h.oldest + 5 * 3600 * 1000 : 0;
  const astraResetAt = astra5h.oldest ? astra5h.oldest + 5 * 3600 * 1000 : 0;

  const neonMeta = `5h: ${neon5h.calls}/${NEON_5H_LIMIT_CALLS}回 (${fmtTokens(neon5h.inTok + neon5h.outTok)} tok) ・ 今日 ${neonToday.calls}回`;
  const astraMeta = `5h: ${astra5h.calls}/${ASTRA_5H_LIMIT_CALLS}回 ・ 今日 ${astraToday.calls}回`;

  const payload = {
    action: "ai_quota_set",
    source: "auto",
    neonPct,
    neonResetAt,
    neonMeta,
    astraPct,
    astraResetAt,
    astraMeta,
  };

  const resp = await fetch(GAS_URL, {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
    body: JSON.stringify(payload),
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}: ${text.slice(0, 200)}`);
  }
  console.log("Synced:", text);
}

main().catch((err) => {
  console.error("Sync failed:", err.message || err);
  process.exit(1);
});
