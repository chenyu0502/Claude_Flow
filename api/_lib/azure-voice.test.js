// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { assignPresets, buildSsml, typeOf, VOICE_PRESETS, TYPE_PRESETS } from './azure-voice.js';
import { checkQuota, taipeiDay, dailyLimit, addUsage } from './voice-quota.js';
import { animateVoiceHandler } from './animate-voice.js';

const pcm = (secs) => { const b = Buffer.alloc(Math.round(24000 * secs) * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i / 5) * 8000), i * 2); return b; };
const ENV = { AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'eastasia', FIREBASE_PROJECT_ID: 'p' };
const LINES = [{ text: '妹妹你看！', speaker: '哥哥', voice: 'boy' }, { text: '是三角龍耶！', speaker: '妹妹', voice: 'tw-girl' }, { text: '我也要看', speaker: '弟弟', voice: 'boy' }];

describe('聲音清單與分配', () => {
  it('每個類型的候選都是存在的聲音', () => {
    for (const list of Object.values(TYPE_PRESETS)) for (const p of list) expect(VOICE_PRESETS[p]).toBeTruthy();
    expect(typeOf('tw-grandma')).toBe('old-woman');
    expect(typeOf('girl')).toBe('girl');
    expect(typeOf('???')).toBe('boy');
  });
  it('指定的聲音照用；同類型的第二個角色換另一個聲音', () => {
    const a = assignPresets(LINES);
    expect(a['妹妹']).toEqual({ preset: 'tw-girl', shift: 0 });
    expect(a['哥哥'].preset).toBe('tw-boy');
    expect(a['弟弟'].preset).toBe('cn-boy');
  });
  it('候選用完時音高錯開', () => {
    const a = assignPresets([1, 2, 3].map((i) => ({ text: 'x', speaker: `爺${i}`, voice: 'old-man' })));
    expect(a['爺1']).toEqual({ preset: 'tw-grandpa', shift: 0 });
    expect(a['爺2'].shift).not.toBe(0);
    expect(a['爺3'].shift).not.toBe(a['爺2'].shift);
  });
  it('SSML 跳脫特殊字元、帶聲音與音高', () => {
    const s = buildSsml('<你好>&', 'tw-boy', 0);
    expect(s).toContain('zh-TW-YunJheNeural');
    expect(s).toContain('pitch="+14%"');
    expect(s).toContain('&lt;你好&gt;&amp;');
  });
});

describe('每日上限', () => {
  it('台灣時間的日期', () => {
    expect(taipeiDay(Date.UTC(2026, 11, 8, 17, 0))).toBe('2026-12-09');
    expect(dailyLimit({})).toBe(2000);
    expect(dailyLimit({ ANIMATE_VOICE_DAILY_CHARS: '500' })).toBe(500);
  });
  it('管理員不查用量', async () => {
    const f = vi.fn();
    expect(await checkQuota({ uid: 'a', role: 'admin', token: 't', env: ENV, chars: 99999, fetchImpl: f })).toMatchObject({ ok: true, unlimited: true });
    expect(f).not.toHaveBeenCalled();
  });
  it('一般使用者超過上限就拒絕；讀不到用量也拒絕', async () => {
    const used = (n) => vi.fn(async () => new Response(JSON.stringify({ fields: { chars: { integerValue: String(n) } } }), { status: 200 }));
    expect((await checkQuota({ uid: 'u', role: 'user', token: 't', env: ENV, chars: 100, fetchImpl: used(1950) })).ok).toBe(false);
    expect((await checkQuota({ uid: 'u', role: 'user', token: 't', env: ENV, chars: 100, fetchImpl: used(100) })).ok).toBe(true);
    expect((await checkQuota({ uid: 'u', role: 'user', token: 't', env: ENV, chars: 10, fetchImpl: vi.fn(async () => new Response('', { status: 404 })) })).ok).toBe(true);
    expect((await checkQuota({ uid: 'u', role: 'user', token: 't', env: ENV, chars: 10, fetchImpl: vi.fn(async () => new Response('', { status: 403 })) })).ok).toBe(false);
  });
  it('加用量用 increment 寫入本人的文件', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    await addUsage({ uid: 'u1', token: 't', env: ENV, chars: 42, now: Date.UTC(2026, 11, 8, 3), fetchImpl: f });
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(f.mock.calls[0][0]).toMatch(/documents:commit$/);
    expect(body.writes[0].update.name).toBe('projects/p/databases/(default)/documents/animateVoiceUsage/u1_2026-12-08');
    expect(body.writes[0].updateTransforms[0]).toEqual({ fieldPath: 'chars', increment: { integerValue: '42' } });
  });
});

describe('配音 handler 走 Azure', () => {
  const azure = vi.fn(async () => new Response(pcm(1.2), { status: 200 }));
  it('有 Azure 金鑰時用 Azure，一般使用者記用量', async () => {
    const quota = vi.fn(async (url) => (String(url).endsWith(':commit') ? new Response('{}', { status: 200 }) : new Response('', { status: 404 })));
    const r = await animateVoiceHandler({ lines: LINES }, ENV, { uid: 'u', role: 'user', token: 't' }, { fetchImpl: azure, quotaFetch: quota });
    expect(r.body.available).toBe(true);
    expect(r.body.model).toBe('Azure 台灣腔');
    expect(r.body.clips).toHaveLength(3);
    expect(r.body.usage).toEqual({ used: 15, limit: 2000 });
    expect(quota.mock.calls.some(([u]) => String(u).endsWith(':commit'))).toBe(true);
  });
  it('超過上限不呼叫 Azure', async () => {
    const az = vi.fn();
    const quota = vi.fn(async () => new Response(JSON.stringify({ fields: { chars: { integerValue: '1999' } } }), { status: 200 }));
    const r = await animateVoiceHandler({ lines: LINES }, ENV, { uid: 'u', role: 'user', token: 't' }, { fetchImpl: az, quotaFetch: quota });
    expect(r.body.available).toBe(false);
    expect(r.body.reason).toMatch(/上限 2000 字/);
    expect(az).not.toHaveBeenCalled();
  });
  it('管理員不受限、不記用量', async () => {
    const quota = vi.fn();
    const r = await animateVoiceHandler({ lines: LINES }, ENV, { uid: 'me', role: 'admin', token: 't' }, { fetchImpl: azure, quotaFetch: quota });
    expect(r.body.available).toBe(true);
    expect(r.body.usage).toBeUndefined();
    expect(quota).not.toHaveBeenCalled();
  });
  it('Azure 失敗而沒有 Gemini 金鑰時說明原因', async () => {
    const bad = vi.fn(async () => new Response('quota', { status: 429 }));
    const r = await animateVoiceHandler({ lines: LINES }, ENV, { uid: 'me', role: 'admin', token: 't' }, { fetchImpl: bad, quotaFetch: vi.fn() });
    expect(r.body.available).toBe(false);
    expect(r.body.reason).toMatch(/免費額度/);
  });
});

describe('爺爺奶奶改用 Gemini', () => {
  const GL = [{ text: '乖孫回來啦', speaker: '爺爺', voice: 'tw-grandpa' }, { text: '爺爺好！', speaker: '小明', voice: 'tw-boy' }];
  const gemOk = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: pcm(1.5).toString('base64') } }] } }] }), { status: 200 });
  it('爺爺走 Gemini（提示詞要粗糙沙啞），小明走 Azure', async () => {
    const f = vi.fn(async (url) => (String(url).includes('generativelanguage') ? gemOk() : new Response(pcm(1.2), { status: 200 })));
    const r = await animateVoiceHandler({ lines: GL }, { ...ENV, GEMINI_API_KEY: 'g' }, { uid: 'me', role: 'admin', token: 't' }, { fetchImpl: f, quotaFetch: vi.fn() });
    expect(r.body.available).toBe(true);
    expect(r.body.clips).toHaveLength(2);
    expect(r.body.model).toMatch(/Gemini（爺爺奶奶）/);
    const gem = f.mock.calls.filter(([u]) => String(u).includes('generativelanguage'));
    expect(gem).toHaveLength(1);
    const prompt = JSON.parse(gem[0][1].body).contents[0].parts[0].text;
    expect(prompt).toContain('粗糙沙啞');
    expect(prompt).toContain('乖孫回來啦');
    expect(prompt).not.toContain('爺爺好');
    const az = f.mock.calls.filter(([u]) => String(u).includes('microsoft'));
    expect(az).toHaveLength(1);
    expect(az[0][1].body).toContain('YunJhe');
  });
  it('Gemini 失敗時爺爺改用 Azure', async () => {
    const f = vi.fn(async (url) => (String(url).includes('generativelanguage') ? new Response('{}', { status: 429 }) : new Response(pcm(1.2), { status: 200 })));
    const r = await animateVoiceHandler({ lines: GL }, { ...ENV, GEMINI_API_KEY: 'g' }, { uid: 'me', role: 'admin', token: 't' }, { fetchImpl: f, quotaFetch: vi.fn() });
    expect(r.body.available).toBe(true);
    expect(r.body.model).toBe('Azure 台灣腔');
    expect(r.body.clips.every(Boolean)).toBe(true);
    expect(f.mock.calls.filter(([u]) => String(u).includes('microsoft'))).toHaveLength(2);
  });
  it('沒有 Gemini 金鑰時全部用 Azure', async () => {
    const f = vi.fn(async () => new Response(pcm(1.2), { status: 200 }));
    const r = await animateVoiceHandler({ lines: GL }, ENV, { uid: 'me', role: 'admin', token: 't' }, { fetchImpl: f, quotaFetch: vi.fn() });
    expect(r.body.model).toBe('Azure 台灣腔');
    expect(f).toHaveBeenCalledTimes(2);
  });
});
