/**
 * 動畫製作的 Azure 配音（台灣腔）：/api/animate/voice 在伺服器設定了 Azure 語音金鑰時優先使用。
 *
 * - 金鑰與區域放在 Vercel 環境變數 AZURE_SPEECH_KEY、AZURE_SPEECH_REGION（例如 eastasia），
 *   用 Azure 的免費方案（F0，每月約 50 萬字）；超過額度時 Azure 回 429，不會產生費用。
 * - 每句台詞各送一個請求（SSML 指定聲音、音高、語速），回傳 24kHz 單聲道 16 位元 PCM，
 *   和 Gemini 配音的回傳格式相同，網頁端不用分辨來源。
 * - 角色在「角色建立」選的聲音（VOICE_PRESETS 的 id）固定使用；沒選的依配音類型（boy、girl…）配預設聲音，
 *   同一部動畫裡兩個角色剛好同類型時，第二個換同類型的另一個聲音，聽得出是不同人。
 */

import { fetchWithRetry } from './http.js';

export const AZURE_RATE = 24000;
const PER_CALL_MS = 20000;
const CONCURRENCY = 3;

/**
 * 可以選的聲音。台灣腔（zh-TW）只有曉臻、曉雨、雲哲三個成人聲音，調音高裝小孩、長輩聽起來不像，
 * 所以小孩與長輩改用普通話（zh-CN）的童聲（曉雙、雲夏）與角色扮演（role：Girl、Boy、SeniorFemale、SeniorMale）；
 * 成人仍是台灣腔。id 保留舊名，已存的角色不用重選。
 * role：Azure 的角色扮演（mstts:express-as），只有曉墨、雲希、雲野等少數聲音支援。
 * type：對應的配音類型，Azure 失敗改用 Gemini 時依此挑 Gemini 的聲音。
 */
export const VOICE_PRESETS = {
  'tw-girl': { label: '小女孩（曉雙，普通話童聲）', voice: 'zh-CN-XiaoshuangNeural', pitch: 0, rate: 0, type: 'girl' },
  'tw-boy': { label: '小男孩（雲夏，普通話童聲）', voice: 'zh-CN-YunxiaNeural', pitch: 0, rate: 0, type: 'boy' },
  'tw-teen-girl': { label: '少女（曉雨）', voice: 'zh-TW-HsiaoYuNeural', pitch: 0, rate: 0, type: 'girl' },
  'tw-teen-boy': { label: '少年（雲哲・微調高）', voice: 'zh-TW-YunJheNeural', pitch: 15, rate: 3, type: 'boy' },
  'tw-woman': { label: '女性（曉臻）', voice: 'zh-TW-HsiaoChenNeural', pitch: 0, rate: 0, type: 'woman' },
  'tw-man': { label: '男性（雲哲）', voice: 'zh-TW-YunJheNeural', pitch: 0, rate: 0, type: 'man' },
  'tw-grandma': { label: '奶奶（曉墨・老奶奶，普通話）', voice: 'zh-CN-XiaomoNeural', role: 'SeniorFemale', pitch: 0, rate: -5, type: 'old-woman' },
  'tw-grandpa': { label: '爺爺（雲野・老爺爺，普通話）', voice: 'zh-CN-YunyeNeural', role: 'SeniorMale', pitch: 0, rate: -5, type: 'old-man' },
  'cn-girl': { label: '小女孩二（曉墨・女孩，普通話）', voice: 'zh-CN-XiaomoNeural', role: 'Girl', pitch: 0, rate: 0, type: 'girl' },
  'cn-boy': { label: '小男孩二（雲希・男孩，普通話）', voice: 'zh-CN-YunxiNeural', role: 'Boy', pitch: 0, rate: 0, type: 'boy' },
  'cn-woman': { label: '女性（曉曉，普通話）', voice: 'zh-CN-XiaoxiaoNeural', pitch: 0, rate: 0, type: 'woman' },
  'cn-man': { label: '男性（雲希，普通話）', voice: 'zh-CN-YunxiNeural', pitch: 0, rate: 0, type: 'man' },
  // 動物說話（貓狗）：不開放在角色建立選
  'tw-cat': { label: '貓', voice: 'zh-TW-HsiaoYuNeural', pitch: 30, rate: 10, type: 'cat', hidden: true },
  'tw-dog': { label: '狗', voice: 'zh-TW-YunJheNeural', pitch: 10, rate: 5, type: 'dog', hidden: true },
};

/** 沒選聲音時，依配音類型的候選（同類型的第二、三個角色依序往後換） */
export const TYPE_PRESETS = {
  boy: ['tw-boy', 'cn-boy', 'tw-teen-boy'],
  girl: ['tw-girl', 'cn-girl', 'tw-teen-girl'],
  man: ['tw-man', 'cn-man'],
  woman: ['tw-woman', 'cn-woman'],
  'old-man': ['tw-grandpa'],
  'old-woman': ['tw-grandma'],
  cat: ['tw-cat'],
  dog: ['tw-dog'],
};

/** 配音類型或聲音 id → 配音類型 */
export const typeOf = (voice) => VOICE_PRESETS[voice]?.type ?? (TYPE_PRESETS[voice] ? voice : 'boy');

/**
 * 每個說話者用哪個聲音。指定了聲音的照用；沒指定的依類型挑還沒被用掉的候選，
 * 候選都用完時沿用第一個、音高再錯開一點（+6%、-6%…），還是聽得出不同人。
 * @param {{ speaker: string, voice: string }[]} lines
 * @returns {Record<string, { preset: string, shift: number }>}
 */
export function assignPresets(lines) {
  const speakers = [];
  for (const l of lines) if (!speakers.some((s) => s.speaker === l.speaker)) speakers.push({ speaker: l.speaker, voice: l.voice });
  const used = new Set(speakers.filter((s) => VOICE_PRESETS[s.voice]).map((s) => s.voice));
  const out = {};
  for (const s of speakers) {
    if (VOICE_PRESETS[s.voice]) { out[s.speaker] = { preset: s.voice, shift: 0 }; continue; }
    const list = TYPE_PRESETS[typeOf(s.voice)];
    const free = list.find((p) => !used.has(p));
    if (free) { used.add(free); out[s.speaker] = { preset: free, shift: 0 }; continue; }
    const same = Object.values(out).filter((o) => o.preset === list[0]).length;
    out[s.speaker] = { preset: list[0], shift: (same % 2 ? -1 : 1) * 6 * Math.ceil(same / 2) };
  }
  return out;
}

const xml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
const pct = (n) => `${n >= 0 ? '+' : ''}${n}%`;

/** 一句台詞的 SSML */
export function buildSsml(text, preset, shift = 0) {
  const p = VOICE_PRESETS[preset];
  const lang = p.voice.slice(0, 5);
  const body = `<prosody pitch="${pct(p.pitch + shift)}" rate="${pct(p.rate)}">${xml(text)}</prosody>`;
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${lang}"><voice name="${p.voice}">`
    + (p.role ? `<mstts:express-as role="${p.role}">${body}</mstts:express-as>` : body) + '</voice></speak>';
}

/**
 * 整部動畫的台詞用 Azure 念出來（每句一個請求，最多同時 3 個）。
 * @returns {Promise<{ sampleRate: number, pcm: Buffer }[]>} 和 lines 一一對應
 */
export async function azureSpeakAll(lines, { key, region }, { fetchImpl = fetchWithRetry, deadline } = {}) {
  const who = assignPresets(lines);
  const url = `https://${encodeURIComponent(region)}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const out = new Array(lines.length);
  let next = 0;
  const worker = async () => {
    while (next < lines.length) {
      const i = next++;
      const { preset, shift } = who[lines[i].speaker];
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'raw-24khz-16bit-mono-pcm',
          'User-Agent': 'claude-flow-animate',
        },
        body: buildSsml(lines[i].text, preset, shift),
        timeoutMs: PER_CALL_MS,
        retries: 0,
        deadline,
      });
      if (!res.ok) throw new Error(`Azure 回應 ${res.status}：${(await res.text()).slice(0, 160)}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < AZURE_RATE * 2 * 0.2) throw new Error(`Azure 第 ${i + 1} 句的語音太短`);
      out[i] = { sampleRate: AZURE_RATE, pcm: buf.subarray(0, buf.length - (buf.length % 2)) };
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, lines.length) }, worker));
  return out;
}

/** Azure 的錯誤 → 給使用者看的說明 */
export function describeAzureError(err) {
  const m = String(err?.message ?? '');
  if (/\b429\b/.test(m)) return '台灣腔配音（Azure）這個月的免費額度已用完或請求太頻繁';
  if (/\b40[13]\b/.test(m)) return '網站的 Azure 語音金鑰無效或區域設定錯誤';
  return '台灣腔配音（Azure）失敗';
}
