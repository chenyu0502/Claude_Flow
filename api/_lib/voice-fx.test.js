// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ageVoice } from './voice-fx.js';
import { azureSpeakAll } from './azure-voice.js';

const RATE = 24000;
/** 有基頻 140 Hz 的類母音聲音 */
const vowel = (secs) => {
  const n = Math.round(RATE * secs), b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 1; h <= 12; h++) v += Math.sin((2 * Math.PI * 140 * h * i) / RATE) / h;
    b.writeInt16LE(Math.round(v * 6000), i * 2);
  }
  return b;
};
const rms = (b) => { let e = 0; for (let i = 0; i < b.length / 2; i++) e += b.readInt16LE(i * 2) ** 2; return Math.sqrt(e / (b.length / 2)); };
/** 70 Hz（半個基頻）的強度 */
const at = (b, hz) => { let re = 0, im = 0; const n = b.length / 2; for (let i = 0; i < n; i++) { const v = b.readInt16LE(i * 2); re += v * Math.cos((2 * Math.PI * hz * i) / RATE); im += v * Math.sin((2 * Math.PI * hz * i) / RATE); } return Math.hypot(re, im) / n; };

describe('沙啞效果', () => {
  it('強度幾乎為零時和原本一樣', () => {
    const p = vowel(0.5), q = ageVoice(p, RATE, { rough: 1e-9, breath: 0 });
    let d = 0; for (let i = 0; i < p.length / 2; i++) d = Math.max(d, Math.abs(p.readInt16LE(i * 2) - q.readInt16LE(i * 2)));
    expect(d).toBeLessThanOrEqual(2);
  });
  it('粗糙會產生半個基頻的次諧波，音量維持', () => {
    const p = vowel(0.5), q = ageVoice(p, RATE);
    expect(at(q, 70)).toBeGreaterThan(at(p, 70) * 5);
    expect(rms(q) / rms(p)).toBeGreaterThan(0.8);
    expect(rms(q) / rms(p)).toBeLessThan(1.2);
    expect(ageVoice(p, RATE).equals(q)).toBe(true); // 固定種子，每次一樣
  });
  it('Azure 的爺爺奶奶會套用，其他人不套', async () => {
    const p = vowel(0.5);
    const f = vi.fn(async () => new Response(p, { status: 200 }));
    const out = await azureSpeakAll([{ text: 'a', speaker: '爺爺', voice: 'tw-grandpa' }, { text: 'b', speaker: '哥哥', voice: 'tw-man' }], { key: 'k', region: 'r' }, { fetchImpl: f });
    expect(out[0].pcm.equals(p)).toBe(false);
    expect(out[1].pcm.equals(p)).toBe(true);
  });
});
