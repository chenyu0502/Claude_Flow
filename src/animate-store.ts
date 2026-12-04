/**
 * 動畫製作（/animate/）的作品與角色存取：Firestore animate/{uid}/data/{kind}。
 *
 * 動畫製作本身不載入 Firebase；animate-gate.ts 通過登入檢查後，把這裡的函式放進 AnimateBridge
 * （window.ClaudeFlowAnimate）提供給它。kind 只有 works（我的作品）與 cast（建立的角色），
 * 內容是動畫製作自己的 JSON 陣列，這裡只負責存取，不解讀內容。
 * 權限由 firestore.rules 的 animate 規則把關：只有本人能讀寫。
 */
import { doc, getDoc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';

/** JSON 字串長度上限，與 firestore.rules 的 validAnimateData 一致 */
export const ANIMATE_JSON_MAX = 300000;
export const ANIMATE_KINDS = ['works', 'cast'] as const;
export type AnimateDataKind = (typeof ANIMATE_KINDS)[number];

export interface AnimateDataResult {
  /** false：雲端讀寫失敗（例如規則尚未發布、離線），reason 說明原因 */
  ok: boolean;
  /** 讀取時：雲端上的內容；還沒存過時是 null */
  value?: unknown;
  reason?: string;
}

function checkKind(kind: string): kind is AnimateDataKind {
  return (ANIMATE_KINDS as readonly string[]).includes(kind);
}

function describe(err: unknown): string {
  const code = (err as { code?: string } | null)?.code ?? '';
  if (code === 'permission-denied') return '雲端儲存尚未開放（資料庫權限不足）';
  if (code === 'unavailable') return '連不上雲端，請確認網路';
  return '雲端存取失敗';
}

export async function loadAnimateData(db: Firestore, uid: string, kind: string): Promise<AnimateDataResult> {
  if (!checkKind(kind)) return { ok: false, reason: '不支援的資料種類' };
  try {
    const snap = await getDoc(doc(db, 'animate', uid, 'data', kind));
    if (!snap.exists()) return { ok: true, value: null };
    const json = snap.data().json;
    return { ok: true, value: typeof json === 'string' ? JSON.parse(json) : null };
  } catch (err) {
    return { ok: false, reason: describe(err) };
  }
}

export async function saveAnimateData(db: Firestore, uid: string, kind: string, value: unknown): Promise<AnimateDataResult> {
  if (!checkKind(kind)) return { ok: false, reason: '不支援的資料種類' };
  const json = JSON.stringify(value ?? []);
  if (json.length > ANIMATE_JSON_MAX) return { ok: false, reason: '資料太大，請刪掉幾部作品後再試' };
  try {
    await setDoc(doc(db, 'animate', uid, 'data', kind), { json, updatedAt: serverTimestamp() });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: describe(err) };
  }
}
