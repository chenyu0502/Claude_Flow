// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { IMAGE_MAX_CHARS, LOOK_INSTRUCTION, animateLookHandler, cleanLook, describeLookError, parseLookInput } from './animate-look.js';

const IMG = 'data:image/jpeg;base64,/9j/4AAQ';
const LOOK = { person: true, gender: 'female', age: 'adult', hair: 'bob', hairColor: '#AA3322', outfit: 'dress', main: '#112233', second: '紅', accessories: ['glasses', 'beard'], evil: 'x', note: '鞋子是推測的' };

describe('parseLookInput', () => {
  it('接受 data URL，或 base64 加 mimeType', () => {
    expect(parseLookInput({ image: IMG }).value).toEqual({ mimeType: 'image/jpeg', data: '/9j/4AAQ' });
    expect(parseLookInput({ image: 'iVBORw==', mimeType: 'image/png' }).value.mimeType).toBe('image/png');
  });
  it('拒絕沒有圖片、太大、不支援的格式、不是 base64 的內容', () => {
    expect(parseLookInput({}).error).toMatch(/選一張/);
    expect(parseLookInput({ image: 'A'.repeat(IMAGE_MAX_CHARS + 1), mimeType: 'image/png' }).error).toMatch(/太大/);
    expect(parseLookInput({ image: 'data:image/svg+xml;base64,AAAA' }).error).toMatch(/格式/);
    expect(parseLookInput({ image: 'data:image/png;base64,<svg>' }).error).toMatch(/讀不出來/);
  });
});

describe('cleanLook', () => {
  it('只留認得的欄位與值', () => {
    expect(cleanLook(LOOK)).toEqual({ gender: 'female', age: 'adult', hair: 'bob', hairColor: '#aa3322', outfit: 'dress', main: '#112233', accessories: ['glasses'] });
  });
  it('鬍子與衣服圖案', () => {
    expect(cleanLook({ ...LOOK, beard: 'goatee', pattern: 'plaid', patternColor: '#FFFFFF' })).toMatchObject({ beard: 'goatee', pattern: 'plaid', patternColor: '#ffffff' });
    expect(cleanLook({ ...LOOK, beard: 'x', pattern: 'zebra', patternColor: '' })).not.toHaveProperty('pattern');
  });
  it('重點欄位太少當作失敗', () => {
    expect(cleanLook({ gender: 'male', outfit: 'toString' })).toBeNull();
    expect(cleanLook(null)).toBeNull();
  });
});

describe('animateLookHandler', () => {
  const env = { GEMINI_API_KEY: 'k' };
  it('輸入錯誤回 400；沒有金鑰回 available: false', async () => {
    expect((await animateLookHandler({}, env)).status).toBe(400);
    expect((await animateLookHandler({ image: IMG }, {})).body.available).toBe(false);
  });
  it('把圖片交給 Gemini，回傳整理過的外觀與說明', async () => {
    const search = vi.fn().mockResolvedValue({ data: LOOK, model: 'm1' });
    const r = await animateLookHandler({ image: IMG }, env, { geminiKey: 'mine' }, { search });
    expect(search.mock.calls[0][0]).toMatchObject({ apiKey: 'mine', search: false, images: [{ mimeType: 'image/jpeg', data: '/9j/4AAQ' }] });
    expect(r).toMatchObject({ status: 200, noStore: true, body: { available: true, note: '鞋子是推測的', model: 'm1', look: { outfit: 'dress' } } });
  });
  it('沒有人物、結果不完整、被拒絕分析時說明原因', async () => {
    const run = async (search) => (await animateLookHandler({ image: IMG }, env, {}, { search })).body;
    expect((await run(async () => ({ data: { person: false } }))).reason).toMatch(/看不到人物/);
    expect((await run(async () => ({ data: { person: true } }))).reason).toMatch(/沒有看清楚/);
    expect((await run(async () => { throw new Error('Gemini 未正常結束：SAFETY'); })).reason).toMatch(/換一張/);
    expect(describeLookError(new Error('429 quota'), 'server')).toMatch(/額度/);
  });
  it('提示詞要求不辨識身分', () => {
    expect(LOOK_INSTRUCTION).toMatch(/不要辨識/);
  });
});
