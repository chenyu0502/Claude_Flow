/**
 * 配音的聲音效果（伺服器端對 16 位元單聲道 PCM 做處理）。
 *
 * ageVoice：讓聲音聽起來沙啞、蒼老。Azure 的台灣腔沒有老人聲，也沒有「沙啞」的參數，
 * 所以合成之後用「線性預測（LPC）分析再合成」改聲帶的部分，保留嘴巴形狀（共振峰）：
 * 1. 每 10 毫秒算一次聲道濾波器（LPC），把聲音拆成「聲帶訊號」和「聲道」。
 * 2. 改聲帶訊號：
 *    - 粗糙（rough）：每隔一個聲帶週期強弱交替（半個音高頻率的調變），
 *      產生次諧波，就是聲帶不規則振動的「沙沙、破破」的感覺。
 *    - 氣聲（breath）：一部分聲帶訊號換成雜訊，再經過同一個聲道濾波器，
 *      雜訊帶著母音的形狀，聽起來是「漏氣」而不是背景雜音。
 * 3. 再用同一個聲道濾波器合成回來。兩個參數都是 0 時輸出和輸入相同。
 * 隨機數用固定種子，同一句每次處理的結果都一樣。
 */

const ORDER = 18;

function rng(seed = 12345) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/** 自相關 + Levinson-Durbin，回傳 a[1..p]（e[n] = x[n] + Σ a_k x[n-k]） */
function lpc(frame, p) {
  const n = frame.length, r = new Float64Array(p + 1);
  for (let k = 0; k <= p; k++) { let s = 0; for (let i = k; i < n; i++) s += frame[i] * frame[i - k]; r[k] = s; }
  r[0] *= 1.0001; // 一點點白雜訊修正，避免數值不穩
  const a = new Float64Array(p + 1); a[0] = 1;
  if (r[0] <= 1e-9) return a;
  let err = r[0];
  for (let i = 1; i <= p; i++) {
    let acc = r[i];
    for (let j = 1; j < i; j++) acc += a[j] * r[i - j];
    const k = -acc / err;
    const prev = a.slice();
    for (let j = 1; j < i; j++) a[j] = prev[j] + k * prev[i - j];
    a[i] = k;
    err *= 1 - k * k;
    if (err <= 1e-12) break;
  }
  return a;
}

/** 一個音框的基頻（Hz），不是有聲的音就回 0 */
function pitchOf(x, start, len, rate) {
  const minLag = Math.floor(rate / 450), maxLag = Math.floor(rate / 70);
  if (start + len + maxLag > x.length) return 0;
  let e0 = 0; for (let i = 0; i < len; i++) e0 += x[start + i] * x[start + i];
  if (e0 < len * 1e-5) return 0;
  let best = 0, lag = 0;
  for (let L = minLag; L <= maxLag; L++) {
    let s = 0, e1 = 0;
    for (let i = 0; i < len; i++) { s += x[start + i] * x[start + i + L]; e1 += x[start + i + L] * x[start + i + L]; }
    const c = s / Math.sqrt(e0 * e1 + 1e-12);
    if (c > best) { best = c; lag = L; }
  }
  return best > 0.45 ? rate / lag : 0;
}

/**
 * @param {Buffer} pcm 16 位元單聲道 PCM
 * @param {number} rate 取樣率
 * @param {{ rough?: number, breath?: number }} opts 0～1
 * @returns {Buffer}
 */
export function ageVoice(pcm, rate, { rough = 0.8, breath = 0 } = {}) {
  const n = Math.floor(pcm.length / 2);
  if (!n || (rough <= 0 && breath <= 0)) return pcm;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = pcm.readInt16LE(i * 2) / 32768;
  const rand = rng(n);
  const hop = Math.round(rate * 0.01), win = Math.round(rate * 0.03);
  const frames = Math.ceil(n / hop);

  // 每個音框的 LPC 與基頻
  const coefs = [], f0 = new Float32Array(frames);
  const w = new Float64Array(win);
  for (let f = 0; f < frames; f++) {
    const c = f * hop + hop / 2 - win / 2;
    for (let i = 0; i < win; i++) {
      const k = Math.round(c + i);
      const v = k >= 0 && k < n ? x[k] : 0;
      w[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (win - 1)));
    }
    coefs.push(lpc(w, ORDER));
    f0[f] = pitchOf(x, Math.max(0, Math.round(c)), win, rate);
  }

  // 殘差（聲帶訊號），用連續的濾波器狀態
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = coefs[Math.min(frames - 1, Math.floor(i / hop))];
    let s = x[i];
    for (let k = 1; k <= ORDER && i - k >= 0; k++) s += a[k] * x[i - k];
    e[i] = s;
  }

  // 改聲帶訊號
  const e2 = new Float32Array(n);
  let ph = 0, rms = 0;
  const rmsA = Math.exp(-1 / (0.02 * rate));
  for (let i = 0; i < n; i++) {
    rms = rmsA * rms + (1 - rmsA) * e[i] * e[i];
    const fr = i / hop, f = Math.min(frames - 1, Math.floor(fr));
    const hz = f0[f];
    let v = e[i];
    if (hz > 0) {
      ph += (Math.PI * hz) / rate; // 半個音高頻率
      // 週期交替強弱，再帶一點不規則的抖動
      v *= 1 + rough * 0.85 * Math.cos(ph) + rough * 0.25 * (rand() * 2 - 1);
    }
    const noise = (rand() * 2 - 1) * Math.sqrt(3 * rms);
    e2[i] = (1 - breath * 0.6) * v + breath * noise;
  }

  // 用同一個聲道濾波器合成回來
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = coefs[Math.min(frames - 1, Math.floor(i / hop))];
    let s = e2[i];
    for (let k = 1; k <= ORDER && i - k >= 0; k++) s -= a[k] * y[i - k];
    y[i] = s;
  }

  // 音量對齊原本（以均方根），超過的峰值柔和壓下，避免爆音
  let ex = 0, ey = 0;
  for (let i = 0; i < n; i++) { ex += x[i] * x[i]; ey += y[i] * y[i]; }
  const g = ey > 0 ? Math.min(4, Math.sqrt(ex / ey)) : 1;
  const out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    let v = y[i] * g;
    const m = Math.abs(v);
    if (m > 0.8) v = Math.sign(v) * (0.8 + 0.19 * Math.tanh((m - 0.8) / 0.19));
    out.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  return out;
}
