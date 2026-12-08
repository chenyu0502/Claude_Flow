/**
 * 台灣腔配音（Azure）的每人每日字數上限：網站共用一把 Azure 免費金鑰，避免單一使用者把整個月的額度用光。
 *
 * - 管理員（users/{uid}.role == 'admin'）不受限制。
 * - 一般使用者每天（台灣時間）最多 ANIMATE_VOICE_DAILY_CHARS 字（預設 2000，約 6～8 部動畫）。
 * - 用量記在 Firestore 的 animateVoiceUsage/{uid}_{YYYY-MM-DD}（欄位 uid、day、chars），
 *   用「使用者自己的登入憑證」讀寫，和 auth.js 一樣不需要服務帳戶金鑰。
 *   規則只允許本人建立、只能往上加（chars 不能變小、不能刪除），所以使用者自己改也只能讓上限更早到。
 * - 讀不到或寫不進用量（例如規則還沒發布）時，一般使用者視為不能用（失敗時拒絕）。
 */

export const DEFAULT_DAILY_CHARS = 2000;

/** 台灣時間的日期 YYYY-MM-DD */
export function taipeiDay(now = Date.now()) {
  return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function dailyLimit(env = {}) {
  const n = Number(env.ANIMATE_VOICE_DAILY_CHARS);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_DAILY_CHARS;
}

function docBase(env) {
  const projectId = env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID;
  if (!projectId) return null;
  const host = env.VITE_USE_EMULATOR === 'true' ? 'http://127.0.0.1:8080' : 'https://firestore.googleapis.com';
  return `${host}/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
}

/**
 * 今天已用的字數。
 * @returns {Promise<{ ok: true, used: number } | { ok: false }>}
 */
export async function readUsage({ uid, token, env, now = Date.now(), fetchImpl = fetch }) {
  const base = docBase(env);
  if (!base || !token) return { ok: false };
  try {
    const res = await fetchImpl(`${base}/animateVoiceUsage/${encodeURIComponent(`${uid}_${taipeiDay(now)}`)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 404) return { ok: true, used: 0 };
    if (!res.ok) return { ok: false };
    const doc = await res.json();
    return { ok: true, used: Number(doc?.fields?.chars?.integerValue ?? 0) || 0 };
  } catch {
    return { ok: false };
  }
}

/** 今天的用量加 chars（Firestore 的 increment，兩個請求同時加也不會互相蓋掉） */
export async function addUsage({ uid, token, env, chars, now = Date.now(), fetchImpl = fetch }) {
  const base = docBase(env);
  if (!base || !token) return false;
  const day = taipeiDay(now), id = `${uid}_${day}`;
  const name = `${base.replace(/^https?:\/\/[^/]+\/v1\//, '')}/animateVoiceUsage/${id}`;
  try {
    const res = await fetchImpl(`${base}:commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: [{
        update: { name, fields: { uid: { stringValue: uid }, day: { stringValue: day } } },
        updateMask: { fieldPaths: ['uid', 'day'] },
        updateTransforms: [{ fieldPath: 'chars', increment: { integerValue: String(chars) } }],
      }] }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * 這次要念 chars 字，今天還能不能用。
 * @returns {Promise<{ ok: boolean, unlimited?: boolean, used?: number, limit: number, reason?: string }>}
 */
export async function checkQuota({ uid, role, token, env, chars, now, fetchImpl }) {
  const limit = dailyLimit(env);
  if (role === 'admin') return { ok: true, unlimited: true, limit };
  const u = await readUsage({ uid, token, env, now, fetchImpl });
  if (!u.ok) return { ok: false, limit, reason: '暫時無法確認今天的配音用量' };
  if (u.used + chars > limit) return { ok: false, used: u.used, limit, reason: `今天的台灣腔配音已用 ${u.used} 字，每人每天上限 ${limit} 字` };
  return { ok: true, used: u.used, limit };
}
