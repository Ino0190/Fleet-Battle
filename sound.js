// 艦隊戦の音。Web Audio で合成していて、音のファイルは使わない。
//   play(種類, 左右, 大きさ, こもり) … 種類は main(主砲) / sec(副砲) / hit(命中) / splash(水柱) / sink(沈没) / bell(針路の鐘) / telegraph(速力の鐘)
//   左右は -1〜1、こもりは 0.25〜1（遠い音ほど小さい値にして、高い音を落とす）。
// ブラウザの決まりで、音は画面を一度押したあとにしか出せない。出撃のボタンで resume() を呼ぶ。
window.FleetSound = (() => {
  'use strict';
  const VOL = 0.8, MAX_VOICES = 26;
  // 同じ種類の音を続けて鳴らすときの、最短の間隔（秒）。5隻対5隻で音が重なりすぎないようにする
  const GAP = { main: 0.03, sec: 0.07, hit: 0.04, splash: 0.09, sink: 0.3, bell: 0.08, telegraph: 0.2 };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  let ctx = null, master = null, meter = null, noiseBuf = null, amb = null, voices = 0, reverb = null, curve = null;
  function level() {                // いま出ている音の大きさ（0〜1 の実効値）
    if (!meter) return 0;
    const d = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(d);
    let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i];
    return Math.sqrt(s / d.length);
  }
  let on = true;
  try { on = localStorage.getItem('fleet.sound') !== 'off'; } catch (_) { /* 保存できない環境では入のまま */ }
  const lastAt = {}, stats = { main: 0, sec: 0, hit: 0, splash: 0, sink: 0, bell: 0, telegraph: 0, skipped: 0 };

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = on ? VOL : 0;
    const comp = limiter(ctx);                             // 砲声が重なっても音が割れないようにする
    meter = ctx.createAnalyser(); meter.fftSize = 2048;   // 出ている音の大きさを測る（確認用）
    master.connect(comp); comp.connect(meter); meter.connect(ctx.destination);
    ({ noiseBuf, reverb, curve } = kit(ctx, master));
  }
  // 音のもとになる部品: 雑音、残響、歪み。残響は、海の上で砲声が遠くまで転がっていく響きで、
  // 後ろへ行くほど弱く・こもっていく雑音を、畳み込みの型にして作る（録音は使わない）
  function kit(c, dest) {
    const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const n = Math.floor(c.sampleRate * 3.4), ir = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const b = ir.getChannelData(ch); let lp = 0;
      for (let i = 0; i < n; i++) {
        const u = i / n, k = 0.45 * Math.exp(-u * 6) + 0.015;
        lp += k * ((Math.random() * 2 - 1) - lp);
        b[i] = lp * Math.exp(-u * 4.0) * (1 + 0.5 * Math.sin(u * 41 + ch * 1.7)) * 2.4;
      }
    }
    const rv = c.createConvolver(); rv.buffer = ir;
    const ro = c.createGain(); ro.gain.value = 0.5; rv.connect(ro); ro.connect(dest);
    const cv = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) cv[i] = Math.tanh(3.2 * (i / 512 - 1));
    return { noiseBuf: nb, reverb: rv, curve: cv };
  }
  // 最後に通す圧縮（ほぼリミッタ）。12門が続けて鳴っても ±1 を超えないように、-6dB から強く抑える（値は仮）
  function limiter(c) {
    const k = c.createDynamicsCompressor();
    k.threshold.value = -8; k.knee.value = 4; k.ratio.value = 20; k.attack.value = 0.002; k.release.value = 0.25;
    return k;
  }
  const live = () => !!ctx && ctx.state === 'running' && on;

  // 雑音のかたまり（砲声・爆発・水の音のもと）
  function noise(dest, t, dur, o) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = o.type || 'lowpass'; f.Q.value = o.q || 0.7;
    f.frequency.setValueAtTime(o.f0, t); f.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(o.peak, t + (o.attack || 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
  }
  // 音程のある音（腹に響く低い音・鐘）
  function tone(dest, t, dur, o) {
    const osc = ctx.createOscillator(); osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t); osc.frequency.exponentialRampToValueAtTime(o.f1 || o.f0, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(o.peak, t + (o.attack || 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(dest);
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  function play(type, pan = 0, gain = 1, muffle = 1, cal, old = false) {
    if (!live()) return;
    const t = ctx.currentTime;
    // 音が混んできたら、水柱、副砲の順に先に省いて、主砲・命中・鐘の音を残す
    const room = type === 'splash' ? 14 : type === 'sec' ? 20 : MAX_VOICES;
    if (t - (lastAt[type] ?? -9) < GAP[type] || voices >= room) { stats.skipped++; return; }
    lastAt[type] = t; stats[type]++;
    const out = ctx.createGain(); out.gain.value = gain;
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); out.connect(p); p.connect(master); }
    else out.connect(master);
    const m = clamp(muffle, 0.25, 1);
    const dur = old ? voiceOld(type, out, t, m) : voice(type, out, t, m, cal);
    voices++;
    setTimeout(() => { voices--; }, Math.min(dur, 1.6) * 1000 + 250);     // 余韻のあいだは、同時に鳴らせる数に数えない
    setTimeout(() => out.disconnect(), dur * 1000 + 400);
  }

  // 砲声（新しい作り。打ち上げ花火が開くときの爆発音をめあてにした）。cal は口径 cm（15〜30）。k = 0（15cm 副砲）〜1（30cm 主砲）で値を連続に変える。
  //   1) 低い衝撃: 正弦波を高い所から一気に下げる（30cm: 85Hz->34Hz、15cm: 140Hz->60Hz）。立ち上がり1.5ms
  //   2) 破裂: 広い帯域の雑音を、低域（lowpass）と中域（bandpass）に分けて、別々の速さで減らす。どちらも歪み（WaveShaper）を通して厚みを出す
  //   3) ごろごろ: 遅れて立ち上がる低い雑音（30cm: 2.2秒、15cm: 0.6秒）と、遅れて返る弱い反響2〜3本（遠くの海面や艦で跳ね返った音のつもり）
  //   4) 残響へ送る量も口径で変える。値はどれも耳で確かめていない仮の値
  function gun(out, t, m, cal) {
    // k: 15cm=0、30cm=1。L は全体の大きさ（副砲を小さくして、圧縮の手前で主砲との差が残るように 0.55+0.45k -> 0.38+0.62k）。
    // kq = √k は低い音の量に使う（20cm でも低い成分が出るように。k のままだと 20cm は副砲に近い音だった）
    const k = clamp(((cal || 30) - 15) / 15, 0, 1), L = 0.38 + 0.62 * k, kq = Math.sqrt(k);
    const d = ctx.createWaveShaper(); d.curve = curve; const dg = ctx.createGain(); dg.gain.value = 0.55; d.connect(dg); dg.connect(out);
    const e = ctx.createGain(); e.gain.value = 0.35 + 0.65 * k; out.connect(e); e.connect(reverb);
    tone(out, t, 0.22 + 0.5 * kq, { f0: 140 - 70 * kq, f1: 60 - 26 * kq, peak: 0.95 * L, attack: 0.0015 });                                    // 1) 低い衝撃
    if (k > 0) tone(out, t, 0.3 + 0.4 * k, { f0: 62, f1: 36, peak: 0.5 * kq * L, attack: 0.004 });                                          //    主砲だけの、さらに低い押し
    tone(d, t, 0.08 + 0.12 * k, { f0: 220 - 90 * k, f1: 70 - 25 * k, peak: 0.6 * L, attack: 0.0015 });
    noise(d, t, 0.25 + 0.7 * k, { f0: (1800 - 900 * k) * m + 200, f1: 60, peak: 1.3 * L, attack: 0.0015 });                               // 2) 破裂の低域
    noise(d, t, 0.07 + 0.12 * k, { type: 'bandpass', q: 0.6, f0: (2600 - 1000 * k) * m + 300, f1: 500, peak: (1.1 - 0.3 * k) * m * L, attack: 0.001 });  //    破裂の中域
    noise(out, t, 0.03, { type: 'highpass', f0: 3500 * m + 500, f1: 1800, peak: (0.5 - 0.15 * k) * m * (0.6 + 0.4 * L), attack: 0.001 });                  //    はじける高い音
    noise(out, t + 0.06, 0.6 + 1.6 * k, { f0: 260 - 110 * kq, f1: 38, peak: 0.45 * L, attack: 0.12 + 0.15 * k });                           // 3) ごろごろ
    const ech = k > 0.4 ? [[0.32, 0.22], [0.71, 0.13], [1.25, 0.07]] : [[0.18, 0.16], [0.42, 0.08]];
    for (const [dt, a] of ech) noise(out, t + dt * (0.7 + 0.3 * k), 0.4 + 0.5 * k, { f0: 420 * m + 80, f1: 50, peak: a * L, attack: 0.02 });
    return 0.9 + 2.2 * k;
  }
  // 1つの音を組み立てる。戻り: 鳴り終わるまでの秒数。主砲・副砲は gun（新しい作り）、ほかは前と同じ
  function voice(type, out, t, m, cal) {
    if (type === 'main' || type === 'sec') return gun(out, t, m, cal || (type === 'main' ? 30 : 15));
    if (type === 'hit' && cal) { const g = ctx.createGain(); g.gain.value = 0.5 + 0.5 * clamp((cal - 15) / 15, 0, 1); g.connect(out); return voiceOld(type, g, t, m); }      // 命中の音は、口径で大きさだけ変える
    return voiceOld(type, out, t, m);
  }
  // 前の作り（2026-12-25 までの音）。聴き比べ用に残す。ゲーム本体は主砲・副砲には使わない
  function voiceOld(type, out, t, m) {
    let dur = 1;
    const blast = () => { const d = ctx.createWaveShaper(); d.curve = curve; d.connect(out); return d; };          // 爆風の荒さ（歪ませる）
    const echo = k => { const g = ctx.createGain(); g.gain.value = k; out.connect(g); g.connect(reverb); };        // 残響へ送る量
    if (type === 'main') {
      // 30cm 主砲: 鋭い発砲の音、荒い爆風、音程のない低い響き、海の上を転がる余韻。
      // 以前は低い正弦波（95Hzから32Hzへ下がる音）を強く鳴らしていて、太鼓のように聞こえたので、低い響きは雑音から作る
      dur = 3.4;
      const d = blast(); echo(0.9);
      noise(out, t, 0.04, { type: 'highpass', f0: 3600 * m + 400, f1: 1500, peak: 0.9 * m, attack: 0.001 });
      noise(d, t, 0.55, { f0: 2600 * m + 300, f1: 70, peak: 1.6, attack: 0.002 });
      noise(d, t + 0.03, 1.5, { f0: 260, f1: 38, peak: 1.2, attack: 0.02 });
      tone(out, t, 0.9, { f0: 46, f1: 27, peak: 0.32, attack: 0.015 });
      noise(out, t + 0.3, 2.8, { f0: 170, f1: 45, peak: 0.3, attack: 0.3 });
    } else if (type === 'sec') {      // 15cm 副砲: 短く鋭い音と、小さな爆風
      dur = 1.5;
      const d = blast(); echo(0.5);
      noise(out, t, 0.022, { type: 'highpass', f0: 4200 * m + 500, f1: 2000, peak: 0.55 * m, attack: 0.001 });
      noise(d, t, 0.28, { f0: 3200 * m + 300, f1: 140, peak: 0.85, attack: 0.002 });
      noise(d, t + 0.02, 0.55, { f0: 420, f1: 70, peak: 0.45, attack: 0.01 });
    } else if (type === 'hit') {      // 命中: 爆発と、鉄を打つ音
      dur = 2.2;
      const d = blast(); echo(0.6);
      noise(d, t, 0.9, { f0: 2400 * m + 200, f1: 90, peak: 1.0 });
      noise(d, t + 0.02, 1.0, { f0: 300, f1: 45, peak: 0.7, attack: 0.02 });
      tone(out, t, 0.3, { type: 'triangle', f0: 430, f1: 390, peak: 0.16 * m });
    } else if (type === 'splash') {   // 水柱: 立ち上がりの遅い水の音
      dur = 0.9;
      noise(out, t, dur, { type: 'bandpass', q: 0.8, f0: 900, f1: 2600 * m + 300, attack: 0.12, peak: 0.3 });
    } else if (type === 'sink') {     // 沈没: 長い低い響きと、蒸気の抜ける音
      dur = 5;
      noise(out, t, 4, { f0: 400, f1: 40, attack: 0.5, peak: 0.8 });
      noise(out, t, dur, { type: 'highpass', f0: 3000, f1: 1500, attack: 1.5, peak: 0.15 });
    } else if (type === 'bell') {     // 針路を指示したときの鐘
      dur = 1;
      tone(out, t, dur, { f0: 1318, peak: 0.25 }); tone(out, t, 0.6, { f0: 1976, peak: 0.1 });
    } else if (type === 'telegraph') { // 速力を指示したときの鐘（2回）
      dur = 0.9;
      for (const dt of [0, 0.17]) { tone(out, t + dt, 0.6, { f0: 1568, peak: 0.22 }); tone(out, t + dt, 0.35, { f0: 2352, peak: 0.08 }); }
    }
    return dur;
  }

  // 確認用: 1つの音を、鳴らさずに計算だけして、波形の特徴を返す（headless Chrome は音を出さない設定なので、数で確かめる）
  async function render(type, muffle = 1) {
    const keep = [ctx, master, noiseBuf, reverb, curve], sr = 44100, off = new OfflineAudioContext(1, sr * 4, sr);
    try {
      ctx = off; master = off.createGain(); master.connect(off.destination);
      ({ noiseBuf, reverb, curve } = kit(off, master));
      const out = off.createGain(); out.connect(master);
      voice(type, out, 0.02, muffle);
    } finally { [ctx, master, noiseBuf, reverb, curve] = keep; }
    return features((await off.startRendering()).getChannelData(0), sr);
  }
  // 確認用: 本体と同じ道筋（音量 VOL・最後の圧縮）で、鳴らさずに書き出した標本を返す。o = { cal, old, n（門数）, every（間隔 秒）, muffle, gain, secs }
  async function renderRaw(type, o = {}) {
    const keep = [ctx, master, noiseBuf, reverb, curve], sr = 44100, secs = o.secs || 4, off = new OfflineAudioContext(1, Math.floor(sr * secs), sr);
    try {
      ctx = off; master = off.createGain(); master.gain.value = VOL; const lim = limiter(off); master.connect(lim); lim.connect(off.destination);
      ({ noiseBuf, reverb, curve } = kit(off, master));
      for (let i = 0; i < (o.n || 1); i++) { const out = off.createGain(); out.gain.value = o.gain ?? 1; out.connect(master); const t = 0.02 + i * (o.every || 0.1); if (o.old) voiceOld(type, out, t, o.muffle ?? 1); else voice(type, out, t, o.muffle ?? 1, o.cal); }
    } finally { [ctx, master, noiseBuf, reverb, curve] = keep; }
    return (await off.startRendering()).getChannelData(0);
  }
  // 確認用の測り: 立ち上がり（10ms ごとの実効値ではなく、絶対値の包絡で最大の10%->90%）、最大、-60dB まで減る時間、帯域ごとの力の割合（最初の1.49秒）、割れた標本の数
  function measure(d, sr = 44100) {
    let pk = 0, pi = 0; for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > pk) { pk = a; pi = i; } }
    let clip = 0; for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 1) clip++;
    const w = Math.floor(sr * 0.001), env = []; for (let i = 0; i + w <= d.length; i += w) { let m = 0; for (let j = 0; j < w; j++) m = Math.max(m, Math.abs(d[i + j])); env.push(m); }
    const ep = Math.max(...env), ei = env.indexOf(ep); let i10 = 0, i90 = 0;
    for (let i = 0; i <= ei; i++) { if (!i10 && env[i] >= 0.1 * ep) i10 = i + 1e-9; if (!i90 && env[i] >= 0.9 * ep) i90 = i; }
    let t60 = 0; const w10 = Math.floor(sr * 0.01); for (let i = 0; i + w10 <= d.length; i += w10) { let e = 0; for (let j = 0; j < w10; j++) e += d[i + j] * d[i + j]; if (Math.sqrt(e / w10) > pk * 0.001) t60 = (i + w10) / sr; }
    const N = 65536, re = new Float32Array(N), im = new Float32Array(N); for (let i = 0; i < N && i < d.length; i++) re[i] = d[i];
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
    for (let len = 2; len <= N; len <<= 1) { const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a); for (let i = 0; i < N; i += len) { let cr = 1, ci = 0; for (let j = 0; j < len / 2; j++) { const ur = re[i + j], ui = im[i + j], vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci, vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr; re[i + j] = ur + vr; im[i + j] = ui + vi; re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi; const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr; } } }
    let lo = 0, mid = 0, hi = 0; for (let i = 1; i < N / 2; i++) { const f = i * sr / N, p = re[i] * re[i] + im[i] * im[i]; if (f < 100) lo += p; else if (f < 1000) mid += p; else hi += p; }
    const tot = lo + mid + hi || 1;
    return { rise_ms: +(Math.max(0, i90 - i10)).toFixed(1), peak: +pk.toFixed(3), peak_at_ms: +(pi / sr * 1000).toFixed(1), t60_s: +t60.toFixed(2), lo_pct: +(100 * lo / tot).toFixed(1), mid_pct: +(100 * mid / tot).toFixed(1), hi_pct: +(100 * hi / tot).toFixed(1), clip };
  }
  // 波形の特徴: 大きさの移り変わり、-30dB まで弱まる時間、音程のはっきりさ（0〜1。太鼓や鐘のように音程があると大きい）、高い音の割合
  function features(d, sr) {
    const win = Math.floor(sr * 0.05), env = [];
    for (let i = 0; i + win <= d.length; i += win) { let e = 0; for (let k = 0; k < win; k++) e += d[i + k] * d[i + k]; env.push(Math.sqrt(e / win)); }
    const pk = Math.max(...env), last = env.reduce((a, v, i) => (v > pk * 0.0316 ? i : a), 0);
    const a0 = Math.floor(sr * 0.06), n = Math.floor(sr * 0.5); let e0 = 0, best = 0;
    for (let i = 0; i < n; i++) e0 += d[a0 + i] * d[a0 + i];
    for (let lag = Math.floor(sr / 160); lag <= Math.floor(sr / 25); lag += 4) {
      let c = 0, e1 = 0;
      for (let i = 0; i < n; i++) { c += d[a0 + i] * d[a0 + i + lag]; e1 += d[a0 + i + lag] * d[a0 + i + lag]; }
      best = Math.max(best, c / Math.sqrt(e0 * e1 + 1e-12));
    }
    let hi = 0, all = 0;
    for (let i = 1; i < Math.floor(sr * 0.1); i++) { const x = d[i] - d[i - 1]; hi += x * x; all += d[i] * d[i]; }
    return { peak: +pk.toFixed(3), tail_s: +((last + 1) * 0.05).toFixed(2), pitch: +best.toFixed(2), bright: +(hi / (all + 1e-12)).toFixed(3) };
  }

  // 波の音と機関の音（鳴らし続ける）
  function ambient() {
    if (amb || !ctx) return;
    const sea = ctx.createBufferSource(); sea.buffer = noiseBuf; sea.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    const g = ctx.createGain(); g.gain.value = 0.05;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.11;        // 波が寄せて引く、ゆっくりした強弱
    const lg = ctx.createGain(); lg.gain.value = 0.025;
    lfo.connect(lg); lg.connect(g.gain);
    sea.connect(lp); lp.connect(g); g.connect(master);
    const eng = ctx.createOscillator(); eng.type = 'sawtooth'; eng.frequency.value = 48;
    const elp = ctx.createBiquadFilter(); elp.type = 'lowpass'; elp.frequency.value = 240;
    const eg = ctx.createGain(); eg.gain.value = 0;
    eng.connect(elp); elp.connect(eg); eg.connect(master);
    sea.start(); lfo.start(); eng.start();
    amb = { eg, eng };
  }
  // 機関の音を、旗艦の速さ（0〜1）に合わせる
  function engine(k) {
    if (!amb) return;
    const t = ctx.currentTime; k = clamp(k, 0, 1);
    amb.eg.gain.setTargetAtTime(k > 0.02 ? 0.015 + 0.05 * k : 0, t, 0.6);
    amb.eng.frequency.setTargetAtTime(48 + 30 * k, t, 0.6);
  }

  function resume() {
    init();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume();
    ambient();
  }
  function setOn(v) {
    on = !!v;
    try { localStorage.setItem('fleet.sound', on ? 'on' : 'off'); } catch (_) { /* 保存できなくても切り替えは効く */ }
    if (on) resume();
    if (master) master.gain.setTargetAtTime(on ? VOL : 0, ctx.currentTime, 0.05);
  }

  return { resume, play, engine, setOn, render, renderRaw, measure, features, isOn: () => on, state: () => ({ on, ctx: ctx ? ctx.state : 'none', voices, ambient: !!amb, level: +level().toFixed(4), stats: { ...stats } }) };
})();
