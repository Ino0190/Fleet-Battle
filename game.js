// 艦隊戦（試作）。艦隊の針路と速力を指示し、砲撃は自動で進む。
// 単位: 距離は m、角度はラジアン、速さは m/s。「ゲームの秒」は実時間の秒に CFG.timeScale を掛けたもの。
// 向き th は X軸（東）から Z軸（南）へ回る角度。艦の前は (cos th, sin th)。
(() => {
  'use strict';
  const errs = (window.__errs = []);
  window.addEventListener('error', e => errs.push(String(e.message)));
  { const ce = console.error.bind(console); console.error = (...a) => { errs.push(a.map(String).join(' ').slice(0, 300)); ce(...a); }; }

  const KN = 0.5144, DEG = Math.PI / 180;
  const wrap = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const hypot = Math.hypot;
  const $ = id => document.getElementById(id);

  const Q = new URLSearchParams(location.search);
  // スマホの配置（index.html の @media と同じ条件）。配置・カメラの引き方・描く細かさを変える
  const PHONE = window.matchMedia('(max-width:900px),(max-height:520px)'), phone = () => PHONE.matches;
  const CFG = { timeScale: +Q.get('time') || 20, shipScale: +Q.get('scale') || 3, shellCap: 1, n: +Q.get('n') || 5, arcs: 'lead', turn: 'column', fire: 'salvo', ru: 'fresh', side: 'jp', peace: false, view: null };      // ru: ロシア艦隊の状態（voyage=長旅のあと / fresh=万全）   // arcs: 射界の図を出す艦（lead=両軍の先頭艦 / all=全艦 / none=出さない）

  // ---------- 艦隊と砲の設定 ----------
  // 艦ごとの形と砲の配置は ships/<名前>.js（tools/shipyard.py が CadKit で作って書き出したもの）。色は国ごと。
  // 艦の表: [名前, 形, 出せる最高の速力（ノット）]。速力は公試（完成時の試運転）の記録で、出どころは英語版 Wikipedia の各艦・各級の記事。
  //   公試の記録: 三笠18.45・敷島19・春日20.05・日進20.15・八雲21.0・アレクサンドル3世17.7・ボロジノ16.2・オスリャービャ18.33・シソイ15.65・ニコライ1世14
  //   計画や要目の値: 朝日18・富士18.25・吾妻21・ナヴァリン15・ナヒーモフ17・ウシャーコフ級16・アプラクシン15。オリョール18は「計画の速力に届いた」という記述
  //   出雲・磐手21.75は「計画の20.75ノットを1ノット以上超えた」、浅間・常磐22は「計画の22ノットを超えた」という記述から
  //   スヴォーロフ17.5は仮（ボロジノ級で計画の18ノットに届いたのはオリョールだけ、という記述から置いた）
  const SHIP = {
    mikasa: ['三笠', 'mikasa', 18.45], shikishima: ['敷島', 'shikishima', 19], fuji: ['富士', 'fuji', 18.25], asahi: ['朝日', 'asahi', 18], kasuga: ['春日', 'kasuga', 20.05], nisshin: ['日進', 'nisshin', 20.15],
    izumo: ['出雲', 'izumo', 21.75], azuma: ['吾妻', 'azuma', 21], tokiwa: ['常磐', 'asama', 22], yakumo: ['八雲', 'yakumo', 21], asama: ['浅間', 'asama', 22], iwate: ['磐手', 'izumo', 21.75],
    suvorov: ['クニャージ・スヴォーロフ', 'borodino', 17.5], aleksandr: ['インペラートル・アレクサンドル3世', 'borodino', 17.7], borodino: ['ボロジノ', 'borodino', 16.2], oryol: ['オリョール', 'borodino', 18],
    oslyabya: ['オスリャービャ', 'oslyabya', 18.33], sissoi: ['シソイ・ヴェリーキー', 'sissoi', 15.65], navarin: ['ナヴァリン', 'navarin', 15], nakhimov: ['アドミラル・ナヒーモフ', 'nakhimov', 17],
    nikolai: ['インペラートル・ニコライ1世', 'nikolai', 14], apraksin: ['ゲネラル・アドミラル・アプラクシン', 'apraksin', 15], senyavin: ['アドミラル・セニャーヴィン', 'ushakov', 16], ushakov: ['アドミラル・ウシャーコフ', 'ushakov', 16],
  };
  // 艦ごとの耐久（maxHp。沈むまでの体力）と装甲（armor。受ける損害をこの値で割る。1.0 が基準で、大きいほど硬い）。
  // 艦種の差をつけるためのゲームの調整値で、史実の装甲厚から計算したものではない。表に無い艦は SHIP_STATS_DEFAULT
  const SHIP_STATS_DEFAULT = { maxHp: 100, armor: 1.0 };
  const SHIP_STATS = {
    // 主力戦艦
    mikasa: { maxHp: 120, armor: 1.4 }, shikishima: { maxHp: 115, armor: 1.35 }, asahi: { maxHp: 115, armor: 1.35 }, fuji: { maxHp: 110, armor: 1.3 },
    // ボロジノ級
    suvorov: { maxHp: 110, armor: 1.3 }, aleksandr: { maxHp: 108, armor: 1.28 }, borodino: { maxHp: 108, armor: 1.28 }, oryol: { maxHp: 108, armor: 1.28 },
    // 装甲巡洋艦
    kasuga: { maxHp: 90, armor: 1.1 }, nisshin: { maxHp: 90, armor: 1.1 }, izumo: { maxHp: 88, armor: 1.08 }, iwate: { maxHp: 88, armor: 1.08 },
    tokiwa: { maxHp: 86, armor: 1.05 }, asama: { maxHp: 86, armor: 1.05 }, yakumo: { maxHp: 86, armor: 1.05 }, azuma: { maxHp: 82, armor: 1.0 },
    // 古い戦艦・海防艦など
    oslyabya: { maxHp: 95, armor: 1.1 }, sissoi: { maxHp: 92, armor: 1.1 }, navarin: { maxHp: 92, armor: 1.1 }, nikolai: { maxHp: 88, armor: 1.0 }, nakhimov: { maxHp: 78, armor: 0.95 },
    apraksin: { maxHp: 72, armor: 0.95 }, senyavin: { maxHp: 72, armor: 0.95 }, ushakov: { maxHp: 72, armor: 0.95 },
  };
  // 編成。12隻対12隻は、日本海海戦の主力の列（英語版 Wikipedia「Battle of Tsushima order of battle」と各艦の記事）。
  //   日本: 第一戦隊（東郷。井内さんが指示する）と、第二戦隊（上村。第一戦隊の後ろに1本の列で続き、第一戦隊がいなくなると、自分の判断で動く）
  //   ロシア: 第一戦艦隊（ロジェストヴェンスキー）の後ろに、第二・第三戦艦隊が1本の列で続く。前の隊がいなくなると、自分の判断で動く
  const SETUPS = {
    1: [{ navy: 'jp', name: '', ships: ['mikasa'] }, { navy: 'ru', name: '', ships: ['suvorov'] }],
    5: [{ navy: 'jp', name: '', ships: ['mikasa', 'shikishima', 'fuji', 'asahi', 'kasuga'] }, { navy: 'ru', name: '', ships: ['suvorov', 'aleksandr', 'borodino', 'oryol', 'oslyabya'] }],
    12: [
      { navy: 'jp', name: '第一戦隊', ships: ['mikasa', 'shikishima', 'fuji', 'asahi', 'kasuga', 'nisshin'] },
      { navy: 'jp', name: '第二戦隊', ships: ['izumo', 'azuma', 'tokiwa', 'yakumo', 'asama', 'iwate'], column: true },
      { navy: 'ru', name: '第一戦艦隊', ships: ['suvorov', 'aleksandr', 'borodino', 'oryol'] },
      { navy: 'ru', name: '第二戦艦隊', ships: ['oslyabya', 'sissoi', 'navarin', 'nakhimov'], column: true },
      { navy: 'ru', name: '第三戦艦隊', ships: ['nikolai', 'apraksin', 'senyavin', 'ushakov'], column: true },
    ],
  };
  // 艦を眺めるモードの編成: 日本海海戦の主力24隻を、戦いの画面（12隻対12隻）と同じ隊列の順に並べる。日本は第一戦隊の後ろに第二戦隊、ロシアは第一〜第三戦艦隊が1本の列。
  // 同じ国の2つ目より後ろの隊は、前の隊の最後尾に続く（column）。両軍は同じ針路・同じ速さで、横に VIEW_FLEET.gap だけ離れて並んで進む
  // 日本海海戦（再現）: 12隻対12隻の編成。日本の第二戦隊も第一戦隊の後ろに1本の列で続く。旗艦（三笠・スヴォーロフ）だけを、資料の時刻の針路・速力で動かす（NOTES.md「再現モード」）
  SETUPS.tsushima = SETUPS[12].map((d, i, a) => ({ ...d, column: d.column || (d.navy === 'jp' && i > 0) }));
  // 旗艦の針路表。t は 13:39 からの秒、c は北から時計回りの針路（度）、kn は速力。資料（research/tsushima_timeline.json）の行だけを使う。★は資料に無い仮の値
  const TS_T0 = 13 * 3600 + 39 * 60, hm = (h, m) => h * 3600 + m * 60 - TS_T0;
  const TS_SCRIPT = {
    jp: [{ t: 0, c: 326.25, kn: 15 }, { t: hm(13, 55), c: 270, kn: 15 }, { t: hm(14, 2), c: 213.75, kn: 15 }, { t: hm(14, 5), c: 67.5, kn: 15 }, { t: hm(14, 35), c: 90, kn: 15 }, { t: hm(14, 43), c: 112.5, kn: 15 }],
    ru: [{ t: 0, c: 33.75, kn: 11 }, { t: hm(13, 55), c: 33.75, kn: 11 }, { t: hm(14, 11), c: 45, kn: 11 /* ★右へ11.25°（角度は資料に無い。距離に合う針路は無い。NOTES.md） */ }, { t: hm(14, 37), c: 90, kn: 11 /* ★東。三笠の 14:35 の東への転針に2分遅れて応じたとする仮（英語版 14:25 の行「Russian Left column turns NE and to ESE in response」は時刻が1点だけ） */ }, { t: hm(14, 45), c: 112.5, kn: 11 /* 東南東は資料（英語版の同じ行、日本語版 14:50 アレクサンドル3世が東南東を保持）。★時刻は、三笠の 14:43 の東南東への転針に2分遅れて応じたとする仮 */ }, { t: hm(14, 55), c: 0, kn: 11 /* 北は資料（日本語版 14:55 ボロジノが左へ大きく回頭して北へ。英語版は 14:50 にアレクサンドル3世が北へ）。★時刻は日本語版の 14:55 */ },
      // 日本語版「右へ回頭して一時的に東進し…右へ回頭を続け一周回しながら乱れた艦列をまとめ」。★時刻と角度は仮
      { t: hm(15, 10), c: 90, kn: 11 }, { t: hm(15, 18), c: 135, kn: 11 }, { t: hm(15, 24), c: 200, kn: 11 }, { t: hm(15, 30), c: 290, kn: 11 }],
  };
  // 砲撃を始める時刻（13:39 からの秒）。資料: ロシア 14:08、日本 14:10。それまで再現モードでは撃たせない
  // 再現モードでは、資料に沈没や離脱の時刻が無い艦は、耐久がこの値より下がらず（★仮）、被害で遅れて列を離れることもない。耐久の棒・火災・煙はそのまま出る
  const TS_HP_FLOOR = 10;      // 最大の耐久に対する %
  const hm28 = (h, m) => hm(h + 24, m);      // 5月28日の時刻（clock は 27日 13:39 からの秒を続けて数える）
  const TS_END = hm28(18, 10);      // 海戦の終わり: ウシャーコフの沈没（日本語版 28日 18:10）。この時刻で時間を止めて、結果の欄を出す
  // 隊ごとの出来事（13:39 からの秒）。navy・div は隊の番号（日本の 0=第一戦隊・1=第二戦隊）。c は針路（北から時計回り）、tg=true は一斉回頭、detach=true は前の隊の列から切り離して自分で動く
  //   日本語版: 14:56 第二戦隊は第一戦隊の後尾を通って東南東へ直進。14:58 第一戦隊が左八点一斉回頭、15:05 もう一度（針路 292.5°、日進が先頭の逆順）。15:10 第二戦隊が砲撃を止めて左十六点逐次回頭、15:16 に西北西（292.5°）
  const TS_EVENTS = [
    { t: hm(14, 56), navy: 'jp', div: 1, c: 112.5, detach: true },
    { t: hm(14, 58), navy: 'jp', div: 0, c: 22.5, tg: true },
    { t: hm(15, 5), navy: 'jp', div: 0, c: 292.5, tg: true },
    { t: hm(15, 10), navy: 'jp', div: 1, c: 292.5 },
  ];
  // 砲を撃つ時間帯（13:39 からの秒の [始め, 終わり]）。これ以外の時間は撃たせない。始め 14:08・14:10 は資料。
  //   15:35（第二戦隊が砲撃を中止 15:34）〜16:01（第一戦隊が再開）、16:43（両軍が見失う）〜17:57（再開）、19:10（三笠が砲撃中止）・19:20（砲戦終了）は日本語版。
  //   28日は 10:30〜10:53（ネボガトフ隊。ロシア側は撃ち返さない）と、17:30〜18:10（ウシャーコフ）
  const TS_WINDOWS = {
    jp: [[hm(14, 10), hm(15, 35)], [hm(16, 1), hm(16, 43)], [hm(17, 57), hm(19, 10)], [hm28(10, 30), hm28(10, 53)], [hm28(17, 30), TS_END]],
    ru: [[hm(14, 8), hm(15, 35)], [hm(16, 1), hm(16, 43)], [hm(17, 57), hm(19, 20)], [hm28(17, 30), TS_END]],
  };
  const tsCanFire = s => s.st !== '降伏' && s.st !== '拿捕' && TS_WINDOWS[s.navy].some(w => clock >= w[0] && clock < w[1]);
  // 画面の1行で使う短い艦名
  const TS_SHORT = { suvorov: 'スヴォーロフ', aleksandr: 'アレクサンドル3世', sissoi: 'シソイ・ヴェリーキー', nakhimov: 'ナヒーモフ', nikolai: 'ニコライ1世', apraksin: 'アプラクシン', senyavin: 'セニャーヴィン', ushakov: 'ウシャーコフ' };
  // 主力艦に起きたこと（時刻の順）。st: 落伍・航行不能・沈没・降伏・拿捕（null は列へ復帰）。say は画面の1行で、状態の名前と違う言い方にするとき。出どころは research/tsushima_timeline.md
  const TS_FATE = [
    { t: hm(14, 27), k: ['asama'], st: '落伍' },
    { t: hm(14, 50), k: ['suvorov', 'oslyabya'], st: '落伍' },
    { t: hm(15, 10), k: ['oslyabya'], st: '沈没' },
    { t: hm(15, 15), k: ['asama'], st: null, say: '列へ復帰' },
    { t: hm(16, 1), say: '第一戦隊が砲撃を再開' },
    { t: hm(17, 30), k: ['suvorov'], st: '航行不能' },
    { t: hm(17, 57), say: '第一戦隊がロシア主力を発見し砲撃を再開' },
    { t: hm(19, 0), k: ['aleksandr'], st: '沈没' },
    { t: hm(19, 0), k: ['ushakov', 'sissoi', 'navarin', 'nakhimov'], st: '落伍' },
    { t: hm(19, 20), k: ['suvorov', 'borodino'], st: '沈没' },
    { t: hm(19, 20), say: '昼の砲戦が終わる' },
    { t: hm(21, 0), k: ['navarin'], st: '航行不能' },
    { t: hm(21, 5), k: ['navarin'], st: '沈没' },
    { t: hm(21, 30), k: ['nakhimov'], say: '被雷' },
    { t: hm28(2, 30), k: ['sissoi'], say: '被雷' },
    { t: hm28(7, 20), k: ['sissoi'], st: '降伏' },
    { t: hm28(10, 0), k: ['nakhimov'], st: '沈没' },
    { t: hm28(10, 5), k: ['sissoi'], st: '沈没' },
    { t: hm28(10, 30), say: '第一・第二戦隊がネボガトフ隊を砲撃' },
    { t: hm28(10, 34), k: ['nikolai', 'oryol', 'apraksin', 'senyavin'], st: '降伏' },
    { t: hm28(10, 53), k: ['nikolai', 'oryol', 'apraksin', 'senyavin'], st: '拿捕' },
    { t: hm28(17, 30), say: '磐手・八雲がウシャーコフを砲撃' },
    { t: TS_END, k: ['ushakov'], st: '沈没' },
  ];
  // 時刻を飛ばしてつなぐ場面（★位置・針路・速力はすべて仮。資料は「どちらがどちらに見えたか」と距離の一部だけ）。
  //   end: この時刻を過ぎ、場面に入ってから real 秒（実時間）がたち、沈む艦が沈みきったら、次の場面の at へ飛ぶ
  //   g: 艦の組。ref からの方位 b（°）と距離 d（m）に置く。c は針路（°）、kn は速力。line は1本の列（先頭から順）、無ければ1隻ずつ別に動く。turns は [時刻, 針路, 一斉回頭か]
  //   書いていない艦は、遠く（日本は北へ、ロシアは西へ60km）に置く。cam: 画面に入れる艦（無ければ g の艦すべて）
  const TS_J1 = ['mikasa', 'shikishima', 'fuji', 'asahi', 'kasuga', 'nisshin'], TS_J2 = ['izumo', 'azuma', 'tokiwa', 'yakumo', 'asama', 'iwate'];
  const TS_RU = ['borodino', 'oryol', 'nikolai', 'apraksin', 'senyavin', 'ushakov', 'aleksandr', 'navarin', 'sissoi', 'nakhimov'];      // 夕方の列: ボロジノが先頭、オリョールが続き、アレクサンドル3世などは後ろ（日本語版 17:57）
  const TS_SCENES = [
    { end: hm(15, 35), real: 0 },      // 13:39 からの通し（旗艦の針路表 TS_SCRIPT）
    { at: hm(15, 55), end: hm(16, 52), real: 0, g: [
      { line: TS_J1, b: 0, d: 0, c: 45, kn: 13, turns: [[hm(16, 15), 67.5], [hm(16, 24), 90], [hm(16, 35), 0, true], [hm(16, 43), 90, true], [hm(16, 51), 180]] },
      { line: TS_J2, b: 45, d: 3000, c: 45, kn: 14, turns: [[hm(16, 16), 67.5], [hm(16, 26), 90], [hm(16, 47), 135]] },      // 第二戦隊が先行（日本語版）
      { line: TS_RU, b: 101.25, d: 7000, c: 0, kn: 11, turns: [[hm(15, 58), 45], [hm(16, 18), 72], [hm(16, 27), 95], [hm(16, 36), 140], [hm(16, 45), 30]] },      // 15:55 東微南 約7,000m（日本語版）
      { ships: ['suvorov'], b: 85, d: 6000, c: 45, kn: 9, turns: [[hm(16, 20), 80], [hm(16, 40), 135]] },      // 主力の前を単独で進む（日本語版）
    ] },
    { at: hm(17, 55), end: hm(19, 26), real: 0, cam: [...TS_J1, ...TS_RU], g: [
      { line: TS_J1, b: 0, d: 0, c: 340, kn: 12, turns: [[hm(18, 18), 318], [hm(19, 10), 20]] },
      { line: TS_J2, b: 160, d: 16000, c: 340, kn: 15 },
      { line: TS_RU, b: 252, d: 6300, c: 340, kn: 11, turns: [[hm(18, 14), 315]] },
      { ships: ['suvorov'], b: 215, d: 9000, c: 45, kn: 0 },      // 漂う
    ] },
    { at: hm(21, 0), end: hm(21, 6), real: 8, cam: ['navarin', 'sissoi', 'nakhimov', 'ushakov'], g: [
      { ships: ['navarin'], b: 0, d: 0, c: 20, kn: 0 }, { ships: ['nakhimov'], b: 60, d: 1400, c: 20, kn: 8 }, { ships: ['sissoi'], b: 280, d: 1300, c: 20, kn: 9 }, { ships: ['ushakov'], b: 190, d: 1500, c: 20, kn: 6 },
      { line: ['nikolai', 'oryol', 'apraksin', 'senyavin'], b: 20, d: 30000, c: 20, kn: 11 },
    ] },
    { at: hm(21, 30), end: hm(21, 31), real: 7, g: [{ ships: ['nakhimov'], b: 0, d: 0, c: 250, kn: 6 }] },
    { at: hm28(2, 30), end: hm28(2, 31), real: 7, g: [{ ships: ['sissoi'], b: 0, d: 0, c: 200, kn: 6 }] },
    { at: hm28(7, 20), end: hm28(7, 21), real: 7, g: [{ ships: ['sissoi'], b: 0, d: 0, c: 200, kn: 0 }] },
    { at: hm28(10, 0), end: hm28(10, 6), real: 10, g: [{ ships: ['nakhimov'], b: 0, d: 0, c: 200, kn: 0 }, { ships: ['sissoi'], b: 70, d: 900, c: 200, kn: 0 }] },
    { at: hm28(10, 28), end: hm28(10, 56), real: 0, cam: [...TS_J1, ...TS_J2, 'nikolai', 'oryol', 'apraksin', 'senyavin'], g: [
      { line: ['nikolai', 'oryol', 'apraksin', 'senyavin'], b: 0, d: 0, c: 30, kn: 9 },      // 北東へ進むところを囲む（英語版）
      { line: TS_J1, b: 315, d: 6500, c: 30, kn: 9 },      // 距離は資料では 8,000〜9,000m。ゲームの主砲の射程（約7,300m）に合わせて近くした★
      { line: TS_J2, b: 115, d: 6500, c: 30, kn: 9 },
    ] },
    { at: hm28(17, 50), end: TS_END, real: 0, cam: ['ushakov', 'iwate', 'yakumo'], g: [
      { line: ['ushakov'], b: 0, d: 0, c: 20, kn: 9 },
      { line: ['iwate', 'yakumo'], b: 165, d: 6000, c: 355, kn: 15 },      // 磐手と八雲が追う（日本語版）
    ] },
  ];
  // 13:55 の位置: 三笠を原点に置く。スヴォーロフは、資料の 14:05「敵は南微東（168.75°）、距離8,000m」から、針路表どおりに 13:55 まで戻した位置に置く（13:55 の距離は約12,600m になる。資料は約13,000m）。
  // 13:39 の位置は、そこから13:55までの針路・速力で戻した（日本15ノット・ロシア11ノットとする★）。回頭にかかる時間は入れていない
  const tsLeg = (navy, t0, t1) => {      // 針路表どおりに t0〜t1 を進んだときの移動（x=東、z=南）
    const tb = TS_SCRIPT[navy]; let x = 0, z = 0;
    for (let i = 0; i < tb.length; i++) { const a = Math.max(t0, tb[i].t), b = Math.min(t1, i + 1 < tb.length ? tb[i + 1].t : 1e9); if (b > a) { const th = (tb[i].c - 90) * DEG, L = tb[i].kn * 0.514444 * (b - a); x += Math.cos(th) * L; z += Math.sin(th) * L; } }
    return [x, z];
  };
  const tsStart = (navy) => {
    const th = (TS_SCRIPT[navy][0].c - 90) * DEG, kn = TS_SCRIPT[navy][0].kn, L = kn * 0.514444 * 960;
    let p55 = [0, 0];
    if (navy === 'ru') { const b = 168.75 * DEG, j = tsLeg('jp', hm(13, 55), hm(14, 5)), r = tsLeg('ru', hm(13, 55), hm(14, 5)); p55 = [8000 * Math.sin(b) + j[0] - r[0], -8000 * Math.cos(b) + j[1] - r[1]]; }
    return { x: p55[0] - Math.cos(th) * L, z: p55[1] - Math.sin(th) * L, th };
  };
  SETUPS.fleetview = SETUPS[12].map((d, i, a) => ({ ...d, column: d.column || a.slice(0, i).some(q => q.navy === d.navy) }));
  // 相手の列との横の距離 6,000m は、海戦で撃ち始めた距離（日本側6,400m・ロシア側7,000m。NOTES.md「射程と装填」）に近く、霞（FogExp2 の濃さ0.000058）で見えなくならない距離として決めた見た目の値。
  // ロシアの先頭は、日本の先頭より 1,500m 前に置き、両方の列が横に並んで見えるようにした（これも見た目の値）。速さは両軍とも10ノット（眺めるモードの既定）
  const VIEW_FLEET = { gap: 6000, lead: 1500, kn: 10 };
  const NAVIES = {
    jp: {
      battleKn: 15,     // 第一戦隊はふだん15ノットで動いた（英語版 Wikipedia「Battle of Tsushima」）
      // 戦時の日本の艦は、水線より上の全部（船体・煙突・マスト）が濃い鼠色の一色で、煙突に黒帯は無い。
      //   出どころ: 明治37年1月9日の通達「連合艦隊の諸艦は水線以上の全面を濃い鼠色とする」（https://www.ne.jp/asahi/kamikoro/top/irogoto-umi.html。もとはモデルアート社「軍艦の塗装」）。
      //   指示書（艦の形と色の修正指示.md）は、アジア歴史資料センター C09050281400「濃鼠色（黒一・白三の比量配合）」を挙げている（この資料そのものは開いて確かめていない）。
      //   1904〜05年の三笠・敷島・春日・常磐・八雲の写真でも、船体・煙突・マストが一色で、煙突に黒帯が無い。
      //   通達に色の番号は無いので、下の値は写真からの目安（仮）。cap（煙突の上の帯）は、はじめ fun と同じ色にして黒帯を消してあった。boat は短艇のほかに巻いた釣床にも使っている（確かさ: 中）。
      //   bottom（水線の赤い帯）・deck・crest は変えていない（白黒写真では赤と濃い灰色を見分けられない）
      //   追加の直し9（井内さん「日本艦は煙突の最上部が少しだけ黒くなってある」）: 1905年の三笠（ref/photos/mikasa_1905.jpg）と春日（kasuga_1905.jpg）の写真で、煙突の先のすぐ下に外へ出た縁の輪があり、
      //   その上の約0.5mだけが暗い。形のほうで cap をその細い帯だけにして（ship_defs.py の "funnel_cap_h"）、色を黒に近くした。太い黒帯は今も無い。色の値は仮
      colors: { hull: 0x53575a, bottom: 0x7a2f28, deck: 0x7d705c, sup: 0x575b5e, barb: 0x53575a, fun: 0x575b5e, cap: 0x1d1e20, mast: 0x505457, gun: 0x3c4043, boat: 0x6a6e71, turret: 0x505457, crest: 0xd9a520, hole: 0x050506,
        rail: 0x666a6d, glass: 0x1a2228, vent: 0x575b5e, light: 0xdad8cf, anchor: 0x1c1c1e, rope: 0x2b2d2f, canvas: 0x6e7275 },      // canvas: 艦橋の手すりに張った布の囲いと日よけ（sup より少し明るい灰色。仮）      // 下の行は、詳細版の細部の色
    },
    ru: {
      battleKn: 11,     // 並んで撃ち合ったとき、ロシア艦隊は11ノットだった（同じ記事）
      // 対馬へ向かったバルト海の艦は、黒い船体に黄色い煙突（上が黒）、マストと帆桁は灰色。
      //   出どころ: 第3戦隊（ネボガトフ隊）の参加者の報告「合流してみると、煙突は黄色で先が黒、マストと帆桁（рангоут）は灰色（шаровый）に塗ってあり、こちらもすぐに同じ塗りに直した」
      //   （「Действия флота. Документы. Отдел IV. 2-я Тихоокеанская эскадра. Книга третья」の書き起こし、https://tsushima.su/forums/viewtopic.php?pid=287634）。
      //   黄色と灰色の色の値は資料に無いので、仮。上部構造の色は書かれていないので、船体と同じ黒にした
      // 黒は、真っ黒にすると舷側の凹みや砲門が全部つぶれて見えなくなるので、日なたの黒い塗装に見える濃い灰色にしてある（見やすさのための調整）
      colors: { hull: 0x2d2f32, bottom: 0x6e2a24, deck: 0x76694f, sup: 0x34363a, barb: 0x2d2f32, fun: 0xe0be6c, cap: 0x121213, mast: 0x868b8d, gun: 0x1c1c1e, boat: 0xe8e4d8, turret: 0x34363a, hole: 0x050506,
        rail: 0x4a4c4f, glass: 0x060708, vent: 0x34363a, light: 0xdad8cf, anchor: 0x0a0a0b, rope: 0x101012, canvas: 0x34363a },      // canvas: 艦橋の布の囲い（sup と同じ黒。1905年のシソイの写真に白い帯は見えない）
    },
  };
  // p0・r0 は命中率 p = p0·exp(-距離/r0) の係数で、dmg は与える損害。どちらもゲームの調整値で、史実の数字ではない。
  // 射程と装填の時間は、砲の種類ごとに艦の形のデータ（ships/*.js の weapons。もとは tools/ship_defs.py）が持つ。
  const GUN = {
    main: { dmg: [6, 10], p0: 0.20, r0: 2500, size: 1.0 },   // 主砲（30cm・25cm・20cm）
    sec: { dmg: [1, 2], p0: 0.16, r0: 2200, size: 0.55 },    // 副砲（15cm）
  };
  // ゲームの射程 = 砲弾が届く距離 × RANGE_K。日本の30cm砲（届く距離13,700m）が、三笠の測距儀で測れた7,300mになるように決めた割合。
  // 当日の最初の撃ち合いも、届く距離の半分ほど（ロシア側が約7,000m、日本側が6,400m）で始まっている。
  const RANGE_K = 7300 / 13700;
  const rangeOf = w => Math.round(w.reach * RANGE_K / 100) * 100;
  // 砲身の上下と反動。値はどれも資料から決めたものではなく、見た目で決めた仮の値（NOTES.md の「砲の上下と反動」）。
  //   最大の仰角: 主砲 15°（日本の30cm砲の資料値。ほかの艦の主砲にも仮に同じ値を使う）、副砲 20°（日本とロシアの15cm砲の資料値）。
  //   上下の速さ: 主砲 4°/秒、副砲 6°/秒（向きを回す速さ 4°/秒・8°/秒 に合わせた）。反動で下がる量: 主砲塔 砲身の長さの10%、砲郭の副砲 0.45m。
  //   反動は 0.1秒で下がり、1.6秒かけて戻る（実時間）。
  const ELEV = { main: 15 * DEG, sec: 20 * DEG }, ELEV_RATE = { main: 4 * DEG, sec: 6 * DEG }, RECOIL = { back: 0.1, ret: 1.6, gun: 0.45, turret: 0.1 };
  // 敵までの距離 r（ゲームの距離）に合わせた仰角。真空中の弾道で、届く距離 R（ゲームの射程）が最大仰角に当たるとして、sin(2θ) が距離に比例するように決める
  const elevFor = (maxEl, r, R) => 0.5 * Math.asin(clamp(r / R, 0, 1) * Math.sin(2 * maxEl));
  // 反動で砲身が後ろへ下がっている量（0〜1）。撃ってからの実時間 t で決まる
  const recoilK = t => { if (t < RECOIL.back) return t / RECOIL.back; const k = 1 - (t - RECOIL.back) / RECOIL.ret; return k <= 0 ? 0 : k * k * (3 - 2 * k); };
  const hitProb = (g, r) => g.p0 * Math.exp(-r / g.r0);
  // 乗員の練度・疲労と、船体の状態。0〜1 の3つの値から、戦いに効く係数を決める。
  //   skill（練度）: 1 が、よく訓練された乗員。 fatigue（疲労・士気の低下）: 0 が、疲れていない状態。 hull（船体）: 1 が、公試のときの速力が出る状態。
  // 資料（英語版 Wikipedia「Battle of Tsushima」「Borodino-class battleship」）にあるのは、次のような事実で、数字はない。係数の大きさはゲームの調整値。
  //   日本: 開戦から砲術の訓練を重ね、2度の艦隊戦を経験していた。斉射の号令の訓練も、ロシア艦隊を待つ数か月で行った。
  //   ロシア: 熱帯を通る長い航海で、まともな訓練はほとんどできなかった。船内の環境が悪くなって病気が出て、2か月ずつの足止めで士気が大きく落ちた。
  //           新しい照準器は使い方の訓練がされていなかった。船底はひどく汚れ、石炭を積みすぎていて、速力が大きく落ちていた。
  //   ただし、撃ち合いの最初のロシア側の射撃は「意外なほど良かった」（三笠は5分で15発を受けた）ともあるので、命中の係数は下げすぎていない。
  const CREWS = {
    jp: { skill: 1.0, fatigue: 0.0, hull: 1.0 },
    ru: { voyage: { skill: 0.6, fatigue: 0.6, hull: 0.88 }, fresh: { skill: 1.0, fatigue: 0.0, hull: 1.0 } },
  };
  // 「万全」のロシアの強さ（隻数ごと）。耐久と、与える損害の両方に掛ける。横腹を向けて撃つコツを知っていても、ときどき負けるように決めた難しさの調整値で、史実の差ではない
  const FRESH_MIGHT = { 1: 1, 5: 1.3, 12: 1.5 };
  // ロシア側を指揮するときの、相手の日本の強さ（ロシアの状態と隻数ごと）。上と同じ難しさの調整値
  const JP_MIGHT = { fresh: { 1: 0.65, 5: 0.7, 12: 0.55 }, voyage: { 1: 1, 5: 1, 12: 1 } };      // 「長旅のあと」は弱めない（史実どおり、ほとんど勝てない）
  const condOf = c => ({
    hit: (0.7 + 0.3 * c.skill) * (1 - 0.15 * c.fatigue),       // 命中率に掛ける
    spot: 0.5 + 0.5 * c.skill,                                 // 照準の上がり方に掛ける
    load: 1 + 0.3 * (1 - c.skill) + 0.25 * c.fatigue,          // 装填の時間に掛ける
    cmd: 1 + 0.5 * (1 - c.skill),                              // 指揮の引き継ぎの時間に掛ける
    speed: c.hull,                                             // 出せる速力に掛ける
  });
  // 縦に向いた艦への当たりやすさ: 弾は左右より前後（距離の方向）にずれやすいので、艦首や艦尾を敵に向けた艦は、列の長さの分だけ当たりやすい。
  // 真横を向いた艦で base 倍、真っすぐ縦を向いた艦で base+span 倍。丁字を描かれた側が不利になるようにする調整値で、史実の数字ではない。再現モードでは使わない
  const RAKE = { base: 0.75, span: 1.8, end: 45 * DEG };      // end: 敵の方位が艦首・艦尾からこの角度より近ければ「縦を向いて当たった」と数える（負けたときの理由に使う）
  const rakeK = c => (CFG.replay ? 1 : RAKE.base + RAKE.span * c * c);
  // 撃ち方と照準。照準の合い具合 sol（0〜1）は、弾着を見て直すたびに上がり、命中率に (base + span·sol) を掛ける。
  //   斉射（salvo）: 敵へ向けられる砲の装填がそろうのを待って、いっせいに撃つ。水柱がまとまって立つので、自分の弾着を見分けやすい。
  //   各砲ごと（free）: 砲ごとに、装填が終わりしだい撃つ。待たないぶん少し速く撃てるが、同じ敵を味方の何隻もが撃つと、どれが自分の水柱か見分けにくい。
  //   同じ敵を撃つ味方が n 隻のとき、照準の上がり方は、斉射では 1/√n、各砲ごとでは 1/n になる。
  // 斉射の号令を1か所から出す方法を日本側が海戦の前に取り入れたことは、英語版 Wikipedia「Battle of Tsushima」による。数字はどれもゲームの調整値。
  const SPOT = { base: 0.55, span: 0.9, salvoMain: 0.2, salvoSec: 0.12, single: 0.012, ownTurn: 0.004, targetTurn: 0.003 };
  // 艦隊行動の調整値（時間はゲームの秒）。史実の数字ではない。
  const CMD = {
    captainGap: 75,           // 艦長の代行が操艦指示を受け始めるまで（ゲーム秒）
    gap: 300,                 // 旗艦を失ってから、次の艦が指揮を引き継ぐまで
    jamP: 0.05,               // 主砲の弾が1発当たったときに、舵が壊れる割合
    jamT: [180, 300],         // 舵が壊れている時間
    jamFollow: 60,            // 舵が壊れた艦に、後ろの艦が付いて行ってしまう時間
    slowKn: 1.5, slowT: 20,   // 艦隊の速力よりこれだけ遅い状態がこの時間続くと、列を離れる
    haul: 90, haulDeg: 25,    // 列を離れた艦が、敵と反対の側へ針路をずらして走る時間と角度
  };
  // 砲が、艦首から測った向き phi（＋が右舷）へ撃てるか。どの砲がどこまで回るかは、艦の形のデータ（ships/*.js の weapons）が持つ。
  const turretBears = (tu, phi) => Math.abs(wrap(phi - tu.rest)) <= tu.arc + 1e-9;
  const CROSS = 3 * DEG;          // 艦首・艦尾方向を撃てる砲は、中心線を少しだけ越えて撃てる（真正面へ両舷の砲が撃てるように）
  function gunBears(g, phi) {
    const p = g.side * phi;       // その砲がある舷の側を＋にした角度
    return (p >= g.a0 && p <= g.a1) || (g.a0 === 0 && p < 0 && p > -CROSS) || (g.a1 >= Math.PI - 1e-6 && p < -Math.PI + CROSS);
  }
  const TRAIL_STEP = 25, TRAIL_MAX = 400;
  // 航跡の泡の形（1隻に1つのメッシュ）: 舷側の泡の帯（舷ごとに HR 行×3列）、艦尾から後ろの白い泡の帯（WR 行×5列。航跡の記録をたどるので回頭すると曲がる）、
  // 船首からのケルビン波（KR 行×9列。艦から左右19.5°の中）。行の間隔は、航跡の記録 WSTEP・KSTEP 点おき（TRAIL_STEP=25m）
  const HR = 16, HC = 5, WR = 56, WC = 7, KR = 40, KC = 9, WSTEP = 2, KSTEP = 4, KELVIN = 0.3536;
  // 艦首のV字の波頭: 片舷 BR 行 × BC 列の帯。BOW_TAN は、水線の幅から外へ開く角の正接（15°。水線の幅を足すと、艦首からの見かけの半角は全長1つ分の所で約19.5°、それより後ろでは小さくなる。仮の値）。BOW_LEN は波頭の長さ（全長の何倍か。仮の値）
  const BR = 36, BC = 4, BOW_TAN = 0.268, BOW_LEN = 2.4, BOW_H = 1.5;      // BOW_H: 15ノットで艦首の盛り上がりの高さ（m、舷側の所。仮の値）

  // ---------- 画面（three.js） ----------
  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  let pxRatio = Math.min(window.devicePixelRatio || 1, phone() ? 1.5 : 2);      // スマホは画面の画素が細かいので、1.5倍までにして軽くする（重いときは tuneQuality がさらに下げる）
  renderer.setPixelRatio(pxRatio);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;      // 縁をやわらかくする（影 #tune で入・切）
  // 仕上げの色: 海・空・艦の全部に、明暗を少し強く、彩度を少し控えめに（1905年の海の写真の落ち着いた色に寄せる。仮の値）
  THREE.ShaderChunk.colorspace_fragment += '\n{vec3 q=clamp(gl_FragColor.rgb,0.,1.);q=mix(q,q*q*(3.-2.*q),.45);float l=dot(q,vec3(.2126,.7152,.0722));gl_FragColor.rgb=mix(vec3(l),q,.88);}';
  const scene = new THREE.Scene();
  // ---------- 空と空気 ----------
  // 平安京（heiankyo-next/src/environment/ の sky.js・air.js・light.js、表は core/ledger.js の HOURS）の空の描き方を写した。
  // 写した所: 時刻の表 HOURS（天頂の色・霞の色・光の色・光の強さ・遠くの霞）を引いて色を決める考え方、空のドーム（地平の霞から天頂へ 1-exp(-6h) で変わる色・太陽の光輪と円盤・
  // 空の fbm の雲・曇りで青みが抜ける）の GLSL、霞の色を天頂の青みと混ぜて少し暗くする所、日の出・日の入りに合わせて表を引く刻をずらす solar()。
  // 作り直した所: 太陽の向きは、平安京は春分の京都の式（高さ 0.82cosH）だが、ここは対馬沖（北緯34.5°）の5月27日の太陽の高さと向きを球面三角の式で計算する。
  // 霞は平安京の air() が地表の靄と遠くの霞の2つに分けているが、海の上には地表の靄が無いので、遠くの霞だけを指数の減衰（three の FogExp2）にして、海の面・艦・空の地平を同じ式で霞ませる。雨・雪・星と月は使わない（星は夜用なので写したが、使わない）。
  const HOURS = [      // 時刻, 天頂, 霞, 光の色, 光の強さ, 空の明るさ, 遠くの霞（平安京 core/ledger.js の HOURS そのまま。地表の靄の列は使わない）
    [0, 0x0a1430, 0x1b2947, 0x9db8e8, 0.95, 0.34, 0.00008], [4.6, 0x101c3c, 0x2b3858, 0x9db8e8, 0.9, 0.36, 0.00009], [5.7, 0x2f4a78, 0xe09a74, 0xff8e4a, 1.5, 0.55, 0.00009],
    [6.8, 0x4a80bc, 0xf2c596, 0xffc288, 5.0, 1.05, 0.00006], [9, 0x2f70bb, 0xbfd6e8, 0xffe2b8, 4.4, 0.95, 0.000045], [13, 0x2a6cba, 0xb4d0e8, 0xfff2dc, 4.4, 1.0, 0.000035],
    [16, 0x3a72b2, 0xe6cda4, 0xffcd8c, 4.4, 0.85, 0.00005], [17.6, 0x40609c, 0xf5a266, 0xff9a58, 4.6, 1.0, 0.00007], [18.6, 0x1a2a56, 0x8a5566, 0xc87a70, 0.6, 0.46, 0.00009],
    [20, 0x0c1634, 0x1f2c4a, 0x9db8e8, 0.95, 0.34, 0.00008], [24, 0x0a1430, 0x1b2947, 0x9db8e8, 0.95, 0.34, 0.00008],
  ];
  // 日本海海戦の当日（1905年5月27日）の昼すぎ。日本標準時で13時42分ごろ。経度（対馬沖は東経129.5°、標準時の子午線は東経135°）で、太陽の時刻は約22分早い。
  // 雲 0.08・霞の増し 1.45 は「天気晴朗なれども波高し」「霧があった」に合わせた目分量の仮の値
  const ATM = { hour: +Q.get('hour') || 13.7, lat: 34.5 * DEG, decl: 21.2 * DEG, lonFix: -0.37, cloud: Q.has('cloud') ? +Q.get('cloud') : 0.08, hazeK: Q.has('haze') ? +Q.get('haze') : 1.45,
    sunI: 4.6, hemiI: 3.0, hemiWhite: 0.9, hemiGain: 1.0, groundK: 1.0, groundGrey: 0.8 };      // 光の強さと空からの光の調整（艦の色が灰色に見えるように決めた。NOTES.md「艦の色が暗い青に見えた件」）
  const AIRU = { uT: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunC: { value: new THREE.Color() }, uZen: { value: new THREE.Color() }, uHaze: { value: new THREE.Color() }, uNight: { value: 0 }, uCloud: { value: 0 }, uDens: { value: 0.00004 } };
  const SKY = 0xa9bdc8;
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.FogExp2(SKY, 0.00004);
  const camera = new THREE.PerspectiveCamera(35, 1, 10, 60000);
  const hemi = new THREE.HemisphereLight(0xe6eef4, 0x34505e, 1.7);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d8, 2.3);
  sun.position.set(-0.5, 1, 0.65);
  sun.castShadow = true;
  // 影の地図は1枚だけ。眺めている艦（view.focus）のまわり（全長の3倍角）だけを覆い、太陽の向きに合わせて毎フレーム艦の位置へ動かす（updateShadow）。
  // 艦の船体は細長い三角形が多く、既定の bias だと筋（シャドウアクネ）が出たので、bias・normalBias を見た目で決めた仮の値にしている
  sun.shadow.mapSize.set(phone() ? 1024 : 2048, phone() ? 1024 : 2048);
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 4000;
  sun.shadow.bias = -0.00018; sun.shadow.normalBias = 0.6;
  sun.target.position.set(0, 0, 0); scene.add(sun.target);
  scene.add(sun);
  let shadowOn = true;
  function setShadowOn(v) { shadowOn = !!v; renderer.shadowMap.enabled = shadowOn; sun.castShadow = shadowOn; shipMat.needsUpdate = true; }
  // 影の地図のカメラ（正射影）の範囲。眺めている艦の全長の3倍角を覆う正方形にする（艦と、艦が落とす影の届く範囲を収める）。
  // 12隻対12隻を広く引いて見ているとき（艦に寄らず、遠くまで見渡しているとき）は、どの艦にも影の地図が追い付けないので、重さのために影地図の更新そのものを止める（sun.castShadow）
  function updateShadow() {
    const farOut = CFG.n === 12 && !view.focus && view.dist > 6000;
    sun.castShadow = shadowOn && !farOut;
    if (!shadowOn || farOut) return;
    const fs = view.focus;
    const r = fs ? Math.max(fs.model.length * CFG.shipScale * 1.6, 220) : 260;
    const cam = sun.shadow.camera;
    if (cam.left !== -r) { cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.updateProjectionMatrix(); }
    const cx = fs ? fs.x : (view.tx || 0), cz = fs ? fs.z : (view.tz || 0);
    sun.target.position.set(cx, 0, cz);
    sun.position.set(cx + AIRU.uSun.value.x * 900, AIRU.uSun.value.y * 900, cz + AIRU.uSun.value.z * 900);
  }
  const solar = (h, rise, set) => (h < 12 ? 12 - ((12 - h) * 6) / (12 - rise) : 12 + ((h - 12) * 6) / (set - 12));      // 平安京 light.js の solar()
  function setSky(hour = ATM.hour, cloud = ATM.cloud) {
    ATM.hour = hour; ATM.cloud = cloud;
    const { lat, decl } = ATM, sd = Math.sin(decl), cd = Math.cos(decl), sl = Math.sin(lat), cl = Math.cos(lat);
    const h0 = Math.acos(clamp(-Math.tan(lat) * Math.tan(decl), -1, 1)) / DEG / 15, rise = 12 - h0, set = 12 + h0;      // 日の出・日の入り（太陽の時刻）
    const hs = hour + ATM.lonFix, Ha = (hs - 12) * 15 * DEG;
    const sa = sl * sd + cl * cd * Math.cos(Ha), alt = Math.asin(clamp(sa, -1, 1)), ca = Math.cos(alt);
    let az = Math.acos(clamp((sd - sa * sl) / (ca * cl || 1), -1, 1)); if (hs > 12) az = 2 * Math.PI - az;      // 北から時計回り
    const night = clamp((0.02 - sa) / 0.16, 0, 1);
    if (sa > -0.02) AIRU.uSun.value.set(ca * Math.sin(az), Math.max(sa, 0.02), -ca * Math.cos(az)).normalize(); else AIRU.uSun.value.set(-0.35, 0.62, 0.7).normalize();      // x=東・z=南
    let h = clamp(solar(hs, rise, set), 0, 23.999), i = 0; while (HOURS[i + 1][0] < h) i++;
    const a = HOURS[i], b = HOURS[i + 1], t = (h - a[0]) / (b[0] - a[0]), mix = (j, o) => o.set(a[j]).lerp(new THREE.Color(b[j]), t), num = j => a[j] + (b[j] - a[j]) * t;
    mix(1, AIRU.uZen.value); mix(2, AIRU.uHaze.value); mix(3, AIRU.uSunC.value);
    AIRU.uHaze.value.lerp(AIRU.uZen.value, 0.3 * clamp(sa / 0.45, 0, 1)).multiplyScalar(0.94 + 0.06 * night);      // 霞に空の青みを混ぜ、少し暗くする（地平の色だけだと真っ白になる）
    { const g = AIRU.uHaze.value, l = g.r * 0.3 + g.g * 0.59 + g.b * 0.11; g.lerp(new THREE.Color(0xffffff).multiplyScalar(l * 0.92), cloud * 0.7); }      // 曇りは霞が灰色へ
    AIRU.uCloud.value = cloud; AIRU.uNight.value = night;
    AIRU.uDens.value = num(6) * (0.6 + 0.4 * night) * (1 + 1.6 * cloud) * ATM.hazeK;
    scene.fog.color.copy(AIRU.uHaze.value); scene.fog.density = AIRU.uDens.value;
    scene.background.copy(AIRU.uHaze.value);
    sun.color.copy(AIRU.uSunC.value);      // sun.position は updateShadow() が、影の地図が艦を覆うように毎フレーム決める（向きは AIRU.uSun と同じ）
    sun.intensity = ATM.sunI * (night > 0.5 ? 0.15 : 1) * (0.5 + 0.5 * (1 - cloud * 0.8));
    hemi.color.copy(AIRU.uZen.value).lerp(AIRU.uHaze.value, 0.55).lerp(new THREE.Color(0xffffff), ATM.hemiWhite).multiplyScalar(ATM.hemiGain); hemi.groundColor.copy(AIRU.uHaze.value).multiply(new THREE.Color(0x607a86)).multiplyScalar(ATM.groundK); { const g = hemi.groundColor, l = g.r * 0.3 + g.g * 0.59 + g.b * 0.11; g.lerp(new THREE.Color(l, l, l), ATM.groundGrey); }      // 下からの光の青みを抜く割合 groundGrey（下を向いた面が濃い紺色に写っていた。下の件）
    hemi.intensity = ATM.hemiI * (night > 0.5 ? 0.5 : 1) * (1 + 0.2 * cloud);
  }
  // 空のドーム（平安京 sky.js のシェーダーを、three.js r160 の ShaderMaterial のまま写した。fbm・vn・h21 は air.js の AIR から）
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: AIRU,
    vertexShader: 'varying vec3 r;void main(){r=position;vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.);gl_Position=p.xyww;}',
    fragmentShader: `varying vec3 r; uniform float uT,uNight,uCloud; uniform vec3 uSun,uSunC,uZen,uHaze;
      float h21(vec2 p){p=mod(p,289.);vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
      float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
      float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+17.;a*=.5;}return s;}
      void main(){vec3 v=normalize(r);float h=max(v.y,0.);vec3 c=mix(uHaze,uZen,1.-exp(-h*6.));float s=max(dot(v,uSun),0.);
      c+=uSunC*(pow(s,6.)*.16+pow(s,40.)*.25+pow(s,400.)*.9)*(1.-uNight)*(1.-uCloud*.85);c+=uSunC*smoothstep(.99985,.99993,s)*30.*(1.-uNight)*(1.-uCloud);
      if(v.y>.012){vec2 p=v.xz/(v.y+.09);float f=fbm(p*vec2(.55,1.5)+vec2(uT*.004,0.)),k=smoothstep(.50-.42*uCloud,.86-.3*uCloud,f+.12*fbm(p*4.))*smoothstep(.0,.16,v.y);c=mix(c,mix(uHaze,vec3(1.),.35-.2*uCloud)*(.75+.35*(1.-uNight))*mix(1.,.08,uNight)*mix(1.,.72,uCloud)+uSunC*pow(s,3.)*.22*(1.-uCloud),k*mix(.62,.95,uCloud));}
      c=mix(c,vec3(dot(c,vec3(.3,.59,.11))),uCloud*.55);
      if(uNight>.05){vec3 q=v*190.;vec3 i=floor(q);float n=h21(i.xy+i.z*7.7);vec3 f=fract(q)-.5;c+=vec3(.85,.9,1.)*step(.9965,n)*smoothstep(.26,.0,length(f))*uNight*(.7+.3*sin(uT*2.+n*900.))*smoothstep(.02,.3,v.y)*1.5;}
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
      }`,
  }));
  skyDome.frustumCulled = false; skyDome.renderOrder = -1; scene.add(skyDome);
  setSky();

  // 大きなうねり（ゲルストナー波）。水の粒が円を描いて動く波で、山が尖り、谷が広くなる。海面・航跡・艦の影・艦の揺れが、どれもこの同じ式を使う。
  //   1行 = [進む向き x, z, 波数 k（1/m）, 速さ, 高さ（m）]。距離は艦の大きさの倍率 uS で割った m。SWELL_Q は山の尖り方（1で実際の水。見た目のため強めた仮の値）
  //   波の向きと長さは前からの値のまま。高さは「波高し」に合わせて約1.5倍にした（仮の値）
  const SWELL = [[1.0, 0.35, 0.050, 0.85, 1.35], [0.93, -0.61, 0.071, 1.05, 0.50], [0.55, 1.0, 0.105, 1.25, 0.72], [-0.45, 1.0, 0.23, 1.8, 0.32]].map(([x, z, k, w, a]) => { const l = Math.hypot(x, z); return [x / l, z / l, k, w, a]; });
  const SWELL_Q = 2.3, glf = v => { const t = String(+v.toFixed(5)); return /[.e]/.test(t) ? t : t + '.0'; };
  // swell(X, r): 静かな水面の点 X（uS で割った m）が、いまどれだけ動いているか（x, 高さ, z）。r はカメラからの距離（世界の長さ）。網の目より細かい波は、遠いほど平らにする
  const SWELL_GLSL = `
      float swH(vec2 p){ p = mod(p, 289.0); vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float swN(vec2 p){ p = mat2(0.8, 0.6, -0.6, 0.8) * p + 17.3; vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(mix(swH(i), swH(i + vec2(1.0, 0.0)), f.x), mix(swH(i + vec2(0.0, 1.0)), swH(i + vec2(1.0, 1.0)), f.x), f.y); }
      vec2 swWarp(vec2 X){ return X + 18.0 * (vec2(swN(X * 0.021), swN(X * 0.021 + vec2(31.4, 17.7))) - 0.5); }      // 山がまっすぐな縞にならないように、位相をゆるくずらす
      vec3 swell(vec2 X, float r){ vec2 q = swWarp(X); vec3 o = vec3(0.0); float ph, a;
        ${SWELL.map(([x, z, k, w, a]) => `ph = dot(q, vec2(${glf(x)}, ${glf(z)})) * ${glf(k)} + uT * ${glf(w)}; a = ${glf(a)} * uWave * (1.0 - smoothstep(0.35, 1.0, r * ${glf(k * 0.023)} / uS)); o += vec3(${glf(x * SWELL_Q)} * a * cos(ph), a * sin(ph), ${glf(z * SWELL_Q)} * a * cos(ph));`).join('\n        ')}
        return o; }
      float seaLift(vec2 w, float r){ vec2 X = w / uS; for (int i = 0; i < 3; i++) X = w / uS - swell(X, r).xz; return swell(X, r).y * uS; }      // 世界の点 w の真上の水面の高さ
`;
  // 同じ式の JavaScript 版。艦の揺れと、低い視点が水に潜らないようにするのに使う。返すのは世界の長さの高さ
  const swellAt = (() => {
    const fr = v => v - Math.floor(v), md = v => v - 289 * Math.floor(v / 289);
    const r = Math.fround, K = r(0.1031), O = r(33.33);      // GPU と同じ32ビットの桁で計算する（桁がちがうと、まれに乱数が別の値へ飛ぶ）
    const H = (x, y) => { let a = fr(r(md(x) * K)), b = fr(r(md(y) * K)), c = a; const d = r(r(r(a * r(b + O)) + r(b * r(c + O))) + r(c * r(a + O))); a = r(a + d); b = r(b + d); c = r(c + d); return fr(r(r(a + b) * c)); };
    const noise = (x, y) => { const u = 0.8 * x - 0.6 * y + 17.3, v = 0.6 * x + 0.8 * y + 17.3, i = Math.floor(u), j = Math.floor(v); let f = u - i, g = v - j; f = f * f * f * (f * (f * 6 - 15) + 10); g = g * g * g * (g * (g * 6 - 15) + 10);
      const a = H(i, j), b = H(i + 1, j), c = H(i, j + 1), d = H(i + 1, j + 1); return (a + (b - a) * f) * (1 - g) + (c + (d - c) * f) * g; };
    const out = [0, 0, 0];
    const move = (X, Z, S) => { const wx = X + 18 * (noise(X * 0.021, Z * 0.021) - 0.5), wz = Z + 18 * (noise(X * 0.021 + 31.4, Z * 0.021 + 17.7) - 0.5), t = seaMat.uniforms.uT.value, W = seaMat.uniforms.uWave.value; out[0] = out[1] = out[2] = 0;
      for (const [x, z, k, w, a] of SWELL) { const ph = (wx * x + wz * z) * k + t * w, c = Math.cos(ph) * a * W; out[0] += x * SWELL_Q * c; out[1] += Math.sin(ph) * a * W; out[2] += z * SWELL_Q * c; } };
    return (x, z) => { const S = CFG.shipScale; let X = x / S, Z = z / S; for (let i = 0; i < 3; i++) { move(X, Z, S); X = x / S - out[0]; Z = z / S - out[2]; } move(X, Z, S); return out[1] * S; };
  })();
  // 海面。大きなうねりは網の目を本当に上下させ（SWELL）、細かい波は傾きだけを計算して、空の映り込み・太陽のきらめき・白波を描く。
  // 真上から見ると少し透けて、水面下の船体（衝角や赤い船底）がうっすら見える。波の大きさは、艦の大きさの倍率に合わせる
  const seaMat = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { uT: { value: 0 }, uS: { value: 3 }, uSun: AIRU.uSun, uWave: { value: 1.1 }, uWind: { value: new THREE.Vector2(-0.643, 0.766) },
      uDeep: { value: new THREE.Color(0x0d3144) }, uBody: { value: new THREE.Color(0x2b6479) }, uSky: AIRU.uZen, uHor: AIRU.uHaze, uSunCol: AIRU.uSunC, uDens: AIRU.uDens, uCloud: AIRU.uCloud, uNight: AIRU.uNight },
    vertexShader: 'uniform float uT, uS, uWave; varying vec3 vW; varying vec2 vX;' + SWELL_GLSL + `void main(){
      vec2 c = position.xz + cameraPosition.xz;      // 網の目はカメラの真下を中心に、近くほど細かい
      vec3 o = swell(c / uS, length(vec3(position.x, cameraPosition.y, position.z))) * uS; vX = c / uS; vW = vec3(c.x + o.x, o.y, c.y + o.z);
      gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
    fragmentShader: `
      varying vec2 vX; uniform float uT, uS, uWave, uDens, uCloud, uNight; uniform vec2 uWind; uniform vec3 uSun, uDeep, uBody, uSky, uHor, uSunCol; varying vec3 vW;
      float hash(vec2 p){ p = mod(p, 289.0); vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }      // sin を使わない雑音（平安京 air.js の h21。大きな座標でも粗い格子にならない）
      // 雑音の格子が四角いタイルに見えないように、格子を回して（毎回同じ向きの格子にならないように）、なめらかさを5次の式にする
      float vnoise(vec2 p){ p = mat2(0.8, 0.6, -0.6, 0.8) * p + 17.3; vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
      // 値と傾きを同時に返す雑音（傾きが連続なので、さざ波の傾きが格子の境目で角張らない）
      vec3 nd(vec2 x){ vec2 i = floor(x), f = fract(x); vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
        float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
        return vec3(a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y, du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx)); }
      #define WAVE(dx, dz, k, sp, a) { vec2 d = normalize(vec2(dx, dz)); float ph = dot(pw, d) * k + uT * sp; float att = 1.0 - smoothstep(0.35, 1.3, foot * k); g += d * (a * k * cos(ph)) * att; h += a * sin(ph) * att; }
      SWNOISE
      void main(){
        vec2 p = vW.xz / uS;
        vec3 toCam = cameraPosition - vW; float dist = length(toCam); vec3 V = toCam / dist;
        float foot = max(length(dFdx(p)), length(dFdy(p)));          // 画面の1点が海面でどれだけの広さか（細かい波は、遠くでは消す）
        vec2 g = vec2(0.0); float h = 0.0;
        // 波の山を、ゆるい雑音で位相をずらして（最大 ±9 単位）まっすぐな縞にならないようにし、向きと波長のちがう波を9つ足し合わせる（干渉の縞が格子に見えないように）
        vec2 pw = p + 18.0 * (vec2(vnoise(p * 0.021), vnoise(p * 0.021 + vec2(31.4, 17.7))) - 0.5);
        // 大きなうねり。位置は、動かす前の点 vX で計る。J は水面の横の縮み（1で平ら、0に近いほど山が尖る）
        float J = 1.0; vec2 pX = swWarp(vX);
        #define SWELLW(dx, dz, k, sp, a) { vec2 d = vec2(dx, dz); float ph = dot(pX, d) * k + uT * sp; float att = 1.0 - smoothstep(0.35, 1.3, foot * k); g += d * (a * k * cos(ph)) * att; h += a * sin(ph) * att; J -= SWQ * uWave * a * k * sin(ph) * att; }
        ${SWELL.map(w => `SWELLW(${w.map(glf).join(', ')})`).join(' ')}
        WAVE(1.0, -0.7, 0.52, 2.6, 0.085)
        WAVE(-0.9, -0.3, 1.15, 3.7, 0.036)
        WAVE(0.2, 1.0, 2.4, 5.2, 0.015)
        WAVE(-0.78, 0.43, 0.37, 2.2, 0.11)
        WAVE(0.36, -0.93, 0.83, 3.1, 0.05)
        float nf = 1.0 - smoothstep(0.25, 1.0, foot * 0.9);
        vec2 q = p * 0.9 + uT * vec2(0.35, 0.2);
        g += (nd(q).yz * 0.22 + (nd(mat2(0.8, 0.6, -0.6, 0.8) * q * 2.3 + 7.0).yz * mat2(0.8, 0.6, -0.6, 0.8)) * 0.07) * nf;      // 細かいさざ波（傾きを雑音の微分から直接求める）
        float far = smoothstep(2500.0, 14000.0, dist); g *= 1.0 - 0.65 * far; h *= 1.0 - 0.65 * far;      // 遠くでは波の明暗を平均へ寄せる（引いて見ても、繰り返しの縞が目に付かないように）
        // 引いて見たとき（画面の1点が海面で広いとき）は、波の明暗と傾きを平均へ寄せる。真上から引くと、大きなうねりの明暗が縞のちらつきに見えていた（係数は仮の値）
        float wide = smoothstep(0.06, 0.5, foot), h0 = h * uWave; g *= 1.0 - 0.4 * wide; h *= 1.0 - 0.7 * wide;      // h0: 白波の出る所を決める高さは薄めない（引くと白波が消えていた）
        g *= uWave; h *= uWave;      // 「波高し」: 波を少し高くする（見た目で決めた仮の値）
        vec3 N = normalize(vec3(-g.x, mix(1.0, max(J, 0.35), 1.0 - far), -g.y));      // 山の上ほど面が立つ
        float F = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 R = reflect(-V, N); R.y = abs(R.y);
        // 映り込む空: 空のドームと同じ式（地平の霞から天頂へ 1-exp(-6y)、太陽の光輪、雲）
        float ry = clamp(R.y, 0.0, 1.0), sd = max(dot(R, uSun), 0.0);
        vec3 sky = mix(uHor, uSky, 1.0 - exp(-ry * 6.0));
        sky += uSunCol * (pow(sd, 6.0) * 0.16 + pow(sd, 40.0) * 0.25) * (1.0 - uNight) * (1.0 - uCloud * 0.85);
        if (ry > 0.012) { vec2 cp = R.xz / (ry + 0.09); float cf = vnoise(cp * vec2(0.55, 1.5) * 1.5 + uT * 0.004) * 0.7 + vnoise(cp * 1.2) * 0.3;
          float ck = smoothstep(0.50 - 0.42 * uCloud, 0.86 - 0.3 * uCloud, cf) * smoothstep(0.0, 0.16, ry);
          sky = mix(sky, mix(uHor, vec3(1.0), 0.35 - 0.2 * uCloud) * (0.75 + 0.35 * (1.0 - uNight)) * mix(1.0, 0.08, uNight), ck * 0.3); }
        vec3 col = mix(mix(uDeep, uBody, clamp(0.5 + h * 0.30, 0.0, 1.0)), sky, F);
        col += uSunCol * pow(max(dot(R, uSun), 0.0), 160.0) * 1.1 * (1.0 - 0.6 * smoothstep(0.05, 0.6, foot)) * (1.0 - 0.7 * wide);      // 傾きを薄めた所では、太陽が大きな丸い光の塊に映らないように、きらめきも弱める      // 太陽のきらめき（細かい波の傾きが画素ごとに飛ぶ遠くでは弱める）
        // 白波は、風（煙と旗と同じ風。uWind は風下の向き）に沿った筋にする。模様の座標を、風に沿う向きに伸ばし（風に沿って 1/3）、別の雑音で少しゆがめて、
        //   塊の輪郭が丸いまだらや四角い粒にならないようにする（伸ばす割合・ゆがみの強さは仮の値）
        vec2 wd = normalize(uWind), wq = vec2(dot(p, wd) * 0.22, dot(p, vec2(-wd.y, wd.x)));
        vec2 wq2 = wq + 1.6 * (vec2(vnoise(wq * 0.6 + 2.0), vnoise(wq * 0.6 + 9.0)) - 0.5);
        float gate = smoothstep(0.46, 0.68, vnoise(wq * 0.06 + 3.0 + uT * 0.01));      // 白波が出る所を、まばらに散らす（波の山に沿って一列に並ばないように）
        float crest = smoothstep(0.95, 1.5, h0 * 0.52 + 1.5 * max(1.0 - J, 0.0) + 0.55 * vnoise(wq2 * 0.3 + uT * 0.05)) * gate;
        // 白波の模様: 大きさのちがう3つの雑音を重ね、ゆがめた座標で描いて、角のない不揃いな筋にする
        float fm = 0.5 * vnoise(wq2 * 1.3 - vec2(uT * 0.25, 0.0)) + 0.3 * vnoise(wq2 * 3.1 + 5.0 + vec2(uT * 0.2, 0.0)) + 0.2 * mix(0.5, vnoise(wq2 * 7.7 + 11.0), 1.0 - smoothstep(0.1, 0.5, foot));
        float foam = crest * smoothstep(0.30, 0.80, fm) * (1.0 - smoothstep(0.3, 1.2, foot * 1.5));      // 白波
        col = mix(col, vec3(0.93, 0.96, 0.97), foam * 0.8);
        float haze = 1.0 - exp(-uDens * dist);      // 艦の霞（FogExp2）と同じ式
        col = mix(col, uHor, haze);
        gl_FragColor = vec4(col, max(mix(0.90, 1.0, max(F, haze)), foam));      // 水面下の船体が透けすぎると、舷側の横に縁のまっすぐな暗い扇形（喫水より下の船体）が見える。0.74→0.90
        #include <colorspace_fragment>
      }`.replace('SWNOISE', SWELL_GLSL).replace('SWQ', glf(SWELL_Q)),
  });
  // カメラの真下を中心にした円い網（近くは数m、遠くは数km間隔）。頂点のシェーダーがカメラに付いて動かす
  const sea = new THREE.Mesh((() => {
    const A = phone() ? 168 : 288, R = phone() ? 92 : 150, pos = new Float32Array((A * R + 1) * 3), ix = [], geo = new THREE.BufferGeometry();
    for (let r = 0; r < R; r++) { const d = 3 * Math.pow(62000 / 3, r / (R - 1)); for (let a = 0; a < A; a++) { const o = (r * A + a + 1) * 3, t = (a + (r & 1) * 0.5) / A * 2 * Math.PI; pos[o] = Math.cos(t) * d; pos[o + 2] = Math.sin(t) * d; } }
    for (let a = 0; a < A; a++) ix.push(0, 1 + (a + 1) % A, 1 + a);
    for (let r = 0; r < R - 1; r++) for (let a = 0; a < A; a++) { const b = (a + 1) % A, p = r * A + 1, q = p + A; if (r & 1) ix.push(p + a, p + b, q + b, p + a, q + b, q + a); else ix.push(p + a, p + b, q + a, p + b, q + b, q + a); }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(ix); return geo;
  })(), seaMat);
  sea.frustumCulled = false; sea.renderOrder = 0;
  // 艦が海面に落とす影。海は独自のシェーダー（seaMat）なので、影の地図はそのままでは読めない。
  // 選んだ方法: 太陽と反対側へ艦の形（楕円）だけ薄暗くする板（shadowBlob）を、海面のすぐ上に1枚ずつ重ねる。理由は NOTES.md「艦が海面に落とす影」に書いた。
  const blobGeo = new THREE.CircleGeometry(1, 28);
  blobGeo.rotateX(-Math.PI / 2);
  { const uv = blobGeo.attributes.uv; const soft = new Float32Array(uv.count); for (let i = 0; i < uv.count; i++) { const x = uv.getX(i) * 2 - 1, y = uv.getY(i) * 2 - 1; soft[i] = 1 - Math.min(1, Math.hypot(x, y)); } blobGeo.setAttribute('aSoft', new THREE.BufferAttribute(soft, 1)); }
  const blobMatSoft = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    uniforms: { uCol: { value: new THREE.Color(0x08222c) }, uOp: { value: 0.30 }, uT: seaMat.uniforms.uT, uS: seaMat.uniforms.uS, uWave: seaMat.uniforms.uWave },
    vertexShader: 'uniform float uT, uS, uWave; attribute float aSoft; varying float vSoft;' + SWELL_GLSL + 'void main(){ vSoft = aSoft; vec4 w = modelMatrix * vec4(position, 1.0); w.y += seaLift(w.xz, distance(cameraPosition, w.xyz)); vec4 e = viewMatrix * w; gl_Position = projectionMatrix * e; e.z += min(uS * 1.6, -e.z * 0.3); vec4 n = projectionMatrix * e; gl_Position.z = n.z / n.w * gl_Position.w; }',
    fragmentShader: 'uniform vec3 uCol; uniform float uOp; varying float vSoft; void main(){ float a = smoothstep(0.0, 0.55, vSoft) * uOp; gl_FragColor = vec4(uCol, a); }',
  });
  function animateSea(dt) { seaMat.uniforms.uT.value += dt; seaMat.uniforms.uS.value = CFG.shipScale; AIRU.uT.value += dt; }
  const deep = new THREE.Mesh(new THREE.PlaneGeometry(120000, 120000), new THREE.MeshBasicMaterial({ color: 0x1d4152 }));
  deep.rotation.x = -Math.PI / 2; deep.position.y = -90;
  scene.add(deep, sea);

  // 面の向きをなめらかにする。船体は CadKit が割った細長い三角形でできていて、三角形ごとの向き（computeVertexNormals）が少しずつ違うので、
  // 光を強くすると舷側に扇形の細かい筋が出る。同じ位置（2cm の格子）の頂点が持つ面のうち、向きが 50° 以内のものを面積で重みを付けて平均する。
  // 角（50°を超える折れ）は平均しないので、甲板の縁や箱の角は鋭いまま
  function smoothNormals(pos, maxDeg = 50) {
    const nT = pos.length / 9, fn = new Float32Array(nT * 3), area = new Float32Array(nT), map = new Map(), cosT = Math.cos(maxDeg * DEG), key = (x, y, z) => (Math.round(x * 50) + 8192) * 268435456 + (Math.round(y * 50) + 8192) * 16384 + (Math.round(z * 50) + 8192);
    for (let t = 0; t < nT; t++) {
      const o = t * 9, ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], az = pos[o + 5] - pos[o + 2], bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1], bz = pos[o + 8] - pos[o + 2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = Math.hypot(nx, ny, nz) || 1;
      area[t] = l; fn[t * 3] = nx / l; fn[t * 3 + 1] = ny / l; fn[t * 3 + 2] = nz / l;
      for (let k = 0; k < 3; k++) { const kk = key(pos[o + k * 3], pos[o + k * 3 + 1], pos[o + k * 3 + 2]); const a = map.get(kk); if (a) a.push(t); else map.set(kk, [t]); }
    }
    const out = new Float32Array(pos.length);
    for (let t = 0; t < nT; t++) {
      for (let k = 0; k < 3; k++) {
        const o = t * 9 + k * 3, list = map.get(key(pos[o], pos[o + 1], pos[o + 2]));
        let sx = 0, sy = 0, sz = 0;
        for (const u of list) { const d = fn[t * 3] * fn[u * 3] + fn[t * 3 + 1] * fn[u * 3 + 1] + fn[t * 3 + 2] * fn[u * 3 + 2]; if (d >= cosT) { sx += fn[u * 3] * area[u]; sy += fn[u * 3 + 1] * area[u]; sz += fn[u * 3 + 2] * area[u]; } }
        const l = Math.hypot(sx, sy, sz) || 1; out[o] = sx / l; out[o + 1] = sy / l; out[o + 2] = sz / l;
      }
    }
    return out;
  }
  // 艦の形（役割ごとの色を頂点に付ける）
  const geoCache = {};
  function shipGeos(navyId, modelId) {
    const ck = navyId + '/' + modelId;
    if (geoCache[ck]) return geoCache[ck];
    const navy = NAVIES[navyId], model = window.SHIP_MODELS[modelId], out = {}, c = new THREE.Color();
    // 色と甲板の目を付けた形を作る。dy は、全部の頂点を縦にずらす量（砲身を耳軸の高さが原点になるように下げる）
    const mk = (pos, role, dy = 0) => {
      if (!role.length) return null;
      pos = Float32Array.from(pos); const col = new Float32Array(pos.length);
      if (dy) for (let i = 1; i < pos.length; i += 3) pos[i] -= dy;
      for (let t = 0; t < role.length; t++) {
        c.setHex(navy.colors[model.roles[role[t]]] ?? 0x888888);
        for (let k = 0; k < 3; k++) { const o = (t * 3 + k) * 3; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      { const pl = plankAttr(model.roles, role); if (dy) for (let i = 0; i < pl.array.length; i++) if (!pl.array[i]) pl.array[i] = -1; geo.setAttribute('plank', pl); }      // -1 は砲身（耳軸の高さを原点にしてあるので、水線の汚れを出さない）
      geo.setAttribute('normal', new THREE.BufferAttribute(smoothNormals(pos), 3));
      return geo;
    };
    const tuOf = {}, gunOf = {};
    for (const w of model.weapons.turrets) tuOf[w.part] = w;
    for (const w of model.weapons.guns) gunOf[w.part] = w;
    for (const [key, part] of Object.entries(model.parts)) {
      const tw = tuOf[key], gw = gunOf[key];
      if (gw) { out[key + 'b'] = mk(part.pos, part.role, gw.y); continue; }       // 砲郭の副砲は、部品ぜんぶが砲身。耳軸の高さを原点にして、上下に回せるようにする
      if (tw) {
        // 砲塔の部品を、砲身と覆いに分ける。砲身 = 3頂点とも砲身の軸（高さ y・左右 ±gap）から0.5m以内で、前のほう（x が len の15%より前）にある三角形
        const axes = tw.barrels > 1 ? [-tw.gap, tw.gap] : [0], x0 = tw.len * 0.15, P = part.pos;
        const hp = [], hr = [], bp = [], br = [];
        for (let t = 0; t < part.role.length; t++) {
          let isBar = true;
          for (let k = 0; k < 3 && isBar; k++) { const o = (t * 3 + k) * 3; isBar = P[o] > x0 && Math.abs(P[o + 1] - tw.y) <= 0.5 && axes.some(a => Math.abs(P[o + 2] - a) <= 0.5); }
          const [dp, dr] = isBar ? [bp, br] : [hp, hr];
          for (let k = 0; k < 9; k++) dp.push(P[t * 9 + k]);
          dr.push(part.role[t]);
        }
        out[key] = mk(hp, hr); out[key + 'b'] = mk(bp, br, tw.y);
        continue;
      }
      out[key] = mk(part.pos, part.role);
    }
    return (geoCache[ck] = out);
  }
  const shipMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  // 甲板の板の目: 甲板の面（頂点の印 plank が1）にだけ、前後に走る幅18cmの板のすき間・継ぎ目・板ごとの色むらを描く。遠くでは消す
  shipMat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float plank; varying float vPlank; varying vec3 vObj, vObjN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlank = plank; vObj = position; vObjN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vPlank; varying vec3 vObj, vObjN;\nfloat wh(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}\nfloat wn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(wh(i),wh(i+vec2(1,0)),f.x),mix(wh(i+vec2(0,1)),wh(i+vec2(1,1)),f.x),f.y);}')
      .replace('#include <color_fragment>', `#include <color_fragment>
      if (vPlank > 0.5) {
        float pw = 0.18, zc = vObj.z / pw, row = floor(zc), fz = fract(zc);
        float px = max(fwidth(vObj.z), fwidth(vObj.x));
        float seam = 1.0 - smoothstep(0.0, 0.07 + px / pw, min(fz, 1.0 - fz));
        float xo = vObj.x / 5.5 + fract(sin(row * 12.9898) * 43758.5453);
        float fx = fract(xo), butt = 1.0 - smoothstep(0.0, 0.004 + px / 5.5, min(fx, 1.0 - fx));
        float tone = 0.93 + 0.14 * fract(sin((row + floor(xo) * 57.0) * 78.233) * 43758.5453);
        float fade = 1.0 - smoothstep(0.06, 0.22, px);
        diffuseColor.rgb *= mix(1.0, tone * (1.0 - 0.45 * max(seam, butt)), fade);
      diffuseColor.rgb *= 0.86 + 0.24 * wn(vObj.xz * vec2(0.22, 0.6)) * (0.7 + 0.6 * wn(vObj.xz * 1.7));      // 甲板の汚れ・濡れのむら
    } else {
      // 舷側と上部構造の塗装: 鋼板の継ぎ目・板ごとの色むら・縦に垂れた錆と汚れ・水線のあたりの濡れと塩。数字はどれも見た目で決めた仮の値
      float up = abs(vObjN.y), side = 1.0 - smoothstep(0.35, 0.7, up), along = abs(vObjN.z) > abs(vObjN.x) ? vObj.x : vObj.z, px = max(fwidth(along), fwidth(vObj.y));
      float ry = vObj.y / 2.1, row = floor(ry), xx = along / 6.0 + 0.5 * mod(row, 2.0), fy = fract(ry), fx = fract(xx), fade = side * (1.0 - smoothstep(0.08, 0.5, px));
      float line = max(1.0 - smoothstep(0.0, (0.04 + px) / 2.1, min(fy, 1.0 - fy)), 1.0 - smoothstep(0.0, (0.04 + px) / 6.0, min(fx, 1.0 - fx)));
      diffuseColor.rgb *= (1.0 - 0.22 * line * fade) * mix(1.0, 0.93 + 0.14 * wh(vec2(row, floor(xx))), fade);
      float hull = vPlank < -0.5 ? 0.0 : 1.0 - smoothstep(7.0, 9.5, vObj.y);      // 錆と水線の汚れは船体だけ（砲身や艦橋の器具には出さない）
      float big = wn(vec2(along * 0.16, vObj.y * 0.35) + 3.0), run = wn(vec2(along * 1.5, vObj.y * 0.12)) * 0.65 + wn(vec2(along * 4.7, vObj.y * 0.3) + 9.0) * 0.35;
      diffuseColor.rgb *= 0.84 + 0.32 * big;
      float rust = smoothstep(0.60, 0.84, run) * smoothstep(0.3, 0.7, big) * side;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.075, 0.035), rust * 0.34 * (1.0 - smoothstep(0.10, 0.22, dot(diffuseColor.rgb, vec3(0.333)))) * hull);      // 黄色い煙突や白い短艇のような明るい塗装には出さない
      float wl = vObj.y + 0.9 * wn(vec2(along * 0.35, 1.0));
      float wet = (1.0 - smoothstep(0.9, 2.3, wl)) * side * hull, salt = smoothstep(1.4, 2.4, wl) * (1.0 - smoothstep(2.4, 4.6, wl)) * side * hull * (0.35 + 0.65 * run);
      diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.45 * wet), vec3(0.42, 0.44, 0.45), salt * 0.22);
    }`)
      .replace('#include <opaque_fragment>', `{ // 塗装の鈍い照り返し: 太陽のつやと、浅い角度で映る空
      vec3 V = normalize(vViewPosition), L = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz), Hh = normalize(L + V);
      float vis = clamp(dot(reflectedLight.directDiffuse, vec3(1.2)), 0.0, 1.0), gl = vPlank > 0.5 ? 0.35 : 1.0;
      outgoingLight += uSunCol * pow(max(dot(normal, Hh), 0.0), 38.0) * 0.55 * vis * gl + uSkyCol * pow(1.0 - max(dot(normal, V), 0.0), 4.0) * 0.32 * gl;
    }
    #include <opaque_fragment>`);
    sh.uniforms.uSunDir = AIRU.uSun; sh.uniforms.uSunCol = AIRU.uSunC; sh.uniforms.uSkyCol = AIRU.uHaze;
    sh.fragmentShader = 'uniform vec3 uSunDir, uSunCol, uSkyCol;\n' + sh.fragmentShader;
  };
  const plankAttr = (roles, role) => { const a = new Float32Array(role.length * 3), d = roles.indexOf('deck'); for (let t = 0; t < role.length; t++) if (role[t] === d) a[t * 3] = a[t * 3 + 1] = a[t * 3 + 2] = 1; return new THREE.BufferAttribute(a, 1); };
  // 航跡の泡の材質。頂点ごとに aF=(種類, 横の位置 u, 艦からの距離 d, 強さ amp) と aG=(泡の帯の半幅 m, 速さ m/s) を持ち、泡の模様は世界の座標で描く（水に付いて動かない）。
  //   種類 0=艦尾から後ろの泡の帯、1=舷側の泡の帯（船首で盛り上がる）、3=ケルビン波（横波と散開波の山を、Lamb の式から求めた位相で描く。下の fragmentShader）
  const foamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: { uT: seaMat.uniforms.uT, uS: seaMat.uniforms.uS, uWave: seaMat.uniforms.uWave, uHor: AIRU.uHaze, uSunC: AIRU.uSunC, uSun: AIRU.uSun, uDens: AIRU.uDens },
    vertexShader: 'uniform float uT, uS, uWave; attribute vec4 aF; attribute vec2 aG; varying vec3 vW; varying vec4 vF; varying vec2 vG;' + SWELL_GLSL + 'void main(){ vF = aF; vG = aG; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;      // vW はうねりに乗せる前の点（艦首の盛り上がりの高さを計るため）\nw.y += seaLift(w.xz, distance(cameraPosition, w.xyz)); vec4 e = viewMatrix * w; gl_Position = projectionMatrix * e; e.z += min(uS * 1.6, -e.z * 0.3); vec4 n = projectionMatrix * e; gl_Position.z = n.z / n.w * gl_Position.w; }',
    fragmentShader: `
      uniform float uT, uS, uDens; uniform vec3 uHor, uSunC, uSun; varying vec3 vW; varying vec4 vF; varying vec2 vG;
      float hash(vec2 p){ p = mod(p, 289.0); vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }      // sin を使わない雑音（平安京 air.js の h21。大きな座標でも粗い格子にならない）
      // 雑音の格子が四角いタイルに見えないように、格子を回して（毎回同じ向きの格子にならないように）、なめらかさを5次の式にする
      float vnoise(vec2 p){ p = mat2(0.8, 0.6, -0.6, 0.8) * p + 17.3; vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
      void main(){
        float kind = vF.x, u = vF.y, d = vF.z, amp = vF.w, v = vG.y;
        vec2 p = vW.xz / uS;
        float foot = max(length(dFdx(p)), length(dFdy(p)));
        float nf = 1.0 - smoothstep(0.3, 1.2, foot);                    // 細かい泡の模様は、遠くでは消す
        float dist = length(cameraPosition - vW);
        vec3 col = vec3(0.93, 0.96, 0.97); float a = 0.0;
        if (kind < 0.5 || (kind > 1.5 && kind < 2.5)) {
          // 艦尾の帯（種類 0）と艦首のV字の波頭（種類 2）。帯の横の形 env は縁へなだらかに0へ落とす（縁で板のように切れない）。
          //   白い泡（aw）は、強い所（艦尾の近く・艦首のすぐ横）では一面の白、弱くなると帯に沿った筋（streak）とまだら（lace）に崩れる。
          //   その下に、かき回された水の薄い明るい色（at）を敷いて、泡が崩れた後ろでも帯の幅が分かるようにする。係数は見た目で決めた仮の値
          bool bw = kind > 1.5;
          float W = max(vG.x, 0.5), au = abs(u);
          // V字の波頭は、白い所を外側寄り（u=+0.25）に置き、内側（u<0、艦の側）には波が通った後の明るい水の色を広く残す。後ろ（d）ほど白い所が崩れやすい
          float uw = bw ? (u - 0.25) / 0.75 : u;
          float env = bw ? exp(-uw * uw * 2.6) * (1.0 - smoothstep(0.7, 1.0, abs(uw))) : (1.0 - smoothstep(0.1, 1.0, au)) * (1.0 - smoothstep(0.1, 1.0, au));
          float I = amp * env * (bw ? 1.0 / (1.0 + d / (uS * 220.0)) : 1.0);
          float lace = 0.5 * vnoise(p * 0.7 + vec2(uT * 0.05, 0.0)) + 0.3 * vnoise(p * 1.9 + 5.0) + 0.2 * mix(0.5, vnoise(p * 5.1 + 9.0 - uT * 0.1), nf);
          float streak = vnoise(vec2(u * (bw ? 3.0 : 7.0) + 4.0, d / uS * (bw ? 0.06 : 0.025)));      // 帯の向きに長い筋（横の位置 u と艦からの距離 d で描く）
          float mix2 = mix(lace, 0.55 * streak + 0.45 * lace, smoothstep(0.9, 0.3, I));
          float soft = 0.1 + 0.25 * smoothstep(0.5, 1.0, au);      // 縁ほど、泡の切れ目をぼかす（縁がぎざぎざに切れないように）
          float aw = smoothstep(0.55 - soft, 0.55 + soft, mix2 + I * 0.6 - 0.3) * clamp(I * 1.8, 0.0, 1.0);
          float envT = bw ? (1.0 - smoothstep(0.6, 1.0, au)) * (0.35 + 0.65 * smoothstep(0.3, -0.6, u)) : env;
          float at = (bw ? 0.16 : 0.22) * clamp(amp, 0.0, 1.0) * envT * (0.6 + 0.4 * streak);
          a = aw + at * (1.0 - aw);
          vec3 tint = vec3(0.50, 0.70, 0.70);
          col = a > 0.001 ? (col * (0.86 + 0.14 * lace) * aw + tint * at * (1.0 - aw)) / a : col;
        } else if (kind < 2.0) {
          // 舷側の泡（種類 1）: 強さ I に応じて、レースのように穴が増えて薄れる。強い所は一面の白
          float prof = 1.0 - smoothstep(0.0, 1.0, u);
          float I = amp * prof;
          float lace = 0.5 * vnoise(p * 0.7 + vec2(uT * 0.05, 0.0)) + 0.3 * vnoise(p * 1.9 + 5.0) + 0.2 * mix(0.5, vnoise(p * 5.1 + 9.0 - uT * 0.1), nf);
          float aw = smoothstep(0.38, 0.62, lace + I * 0.62 - 0.24) * clamp(I * 1.6, 0.0, 1.0);
          // 艦首の盛り上がり（頂点の高さ）: 持ち上がった所は、泡の穴からも海が透けないように、明るい緑がかった水の色で埋める。面の向き（画面の微分から求めた法線）で陰を付けて、盛り上がりの形を見せる。色は仮の値
          float hg = (vW.y - 0.6) / uS, hw2 = smoothstep(0.03, 0.35, hg);
          // 盛り上がりの上の縁（高さが舷側の所の高さ d に近い所）は、泡の切れ目で崩す。縁がまっすぐな塗り分けに見えないように（係数は仮の値）
          float rel = d > 0.05 ? clamp(hg / d, 0.0, 1.0) : 0.0, crest = smoothstep(0.55, 0.95, rel);
          float brk = 0.6 * vnoise(p * 2.3 + vec2(0.0, uT * 0.6)) + 0.4 * vnoise(p * 6.1 - uT * 0.9);
          float keep = 1.0 - crest * (1.0 - smoothstep(0.35, 0.65, brk + 0.25 * (1.0 - crest)));
          aw *= keep; hw2 *= mix(1.0, 0.4 + 0.6 * keep, crest);
          vec3 nrm = normalize(cross(dFdx(vW), dFdy(vW))); if (nrm.y < 0.0) nrm = -nrm;
          float lit = 0.55 + 0.45 * clamp(dot(nrm, normalize(uSun)), 0.0, 1.0);
          vec3 wc = vec3(0.16, 0.36, 0.40) * lit + vec3(0.10) * smoothstep(0.3, 1.2, hg);
          a = aw + hw2 * 0.92 * (1.0 - aw);
          col = a > 0.001 ? (col * (0.86 + 0.14 * lace) * (0.8 + 0.2 * lit) * aw + wc * hw2 * 0.92 * (1.0 - aw)) / a : col;
        } else {
          // ケルビン波。艦の進行方向から測った角 θ の波は、波数 k=g/(v²cos²θ) で、艦から見た位置 (x 後ろ, z 横) の比 ρ=z/x=tanθ/(1+2tan²θ) の線の上に載る。
          // t=tanθ について解くと 横波 t=2ρ/(1+√(1-8ρ²))、散開波 t=(1+√(1-8ρ²))/(4ρ)。位相は g x (1+t²)^1.5 / (v²(1+2t²))。ρ の上限は 1/√8=0.3536（19.47°）
          float rho = abs(u) * 0.396, D = 1.0 - 8.0 * rho * rho, sq = sqrt(max(D, 0.0));
          float t1 = 2.0 * rho / (1.0 + sq), t2 = (1.0 + sq) / (4.0 * max(rho, 0.02));
          float G = 9.81 / (v * v + 0.5), x = d / uS;                  // 艦の大きさの倍率 uS を波長に掛ける（艦だけ大きく見せているので）
          float ph1 = G * x * pow(1.0 + t1 * t1, 1.5) / (1.0 + 2.0 * t1 * t1), ph2 = G * x * pow(1.0 + t2 * t2, 1.5) / (1.0 + 2.0 * t2 * t2);
          float f1 = 1.0 - smoothstep(1.0, 3.0, fwidth(ph1)), f2 = 1.0 - smoothstep(1.0, 3.0, fwidth(ph2));
          float w1 = 1.0 - 0.5 * smoothstep(0.25, 0.35, rho), w2 = smoothstep(0.15, 0.30, rho);
          float pat = (0.5 * cos(ph1)) * w1 * f1 + (0.5 * cos(ph2)) * w2 * f2;
          float arm = exp(-pow((rho - KELVIN) / 0.05, 2.0)) * (0.15 + 0.85 * vnoise(p * 0.5 + 3.0));          // 散開波の先（外側の筋）は白く崩れる
          float inside = smoothstep(-0.14, 0.03, D) * (1.0 - smoothstep(0.88, 1.0, abs(u))) * (0.45 + 0.9 * vnoise(p * 0.3 + 11.0));
          // 波の模様は、扇の縁（ρ が 0.3536 に近づく所）へ向かって、なめらかに消す。縁がまっすぐな板に見えないように、縁の外の白い筋（arm）だけを残す
          float edgeFade = 1.0 - smoothstep(0.10, 0.34, rho);
          float la = amp * inside * (clamp(pat * 2.0, 0.0, 1.0) * 0.20 * edgeFade + arm * 0.32), da = amp * inside * clamp(-pat * 2.0, 0.0, 1.0) * 0.03 * edgeFade;      // 谷の暗さはごくわずかにする（強いと、引いて見たとき、縞が平均されて、縁のまっすぐな暗い扇形に見えた）
          a = la + da * (1.0 - la);
          col = a > 0.001 ? (vec3(0.93, 0.96, 0.97) * la + vec3(0.04, 0.14, 0.2) * da * (1.0 - la)) / a : col;
        }
        col *= 0.78 + 0.22 * clamp(uSun.y, 0.0, 1.0);
        col = mix(col, uHor, 1.0 - exp(-uDens * dist));
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`.replace('KELVIN', '0.3536'),
  });

  // 煙・水柱・砲火・砲弾（点の粒をまとめて1回で描く）
  const PMAX = 14000;
  let firstShellPoint = 0;
  const P = {
    n: 0, x: new Float32Array(PMAX * 3), v: new Float32Array(PMAX * 3), life: new Float32Array(PMAX), max: new Float32Array(PMAX),
    firstDt: new Float32Array(PMAX), s0: new Float32Array(PMAX), s1: new Float32Array(PMAX), c: new Float32Array(PMAX * 4), g: new Float32Array(PMAX),
    c2: new Float32Array(PMAX * 3), c2has: new Float32Array(PMAX),
    dr: new Float32Array(PMAX), ra: new Float32Array(PMAX), h: new Float32Array(PMAX), sd: new Float32Array(PMAX), wr: new Float32Array(PMAX), wa: new Float32Array(PMAX),      // wr: 1なら薄れるにつれて掠れる粒（砲煙）、wa: 今の掠れ具合（0〜1）      // h: 1なら縁のはっきりした粒（水しぶきの滴。煙のようにぼやけない）
      // ra: 出てから濃さが上がり切るまでの秒（実時間）。0なら寿命の1/8（今までどおり）      // 空気の抵抗の強さ（1/秒、実時間）。速さが毎秒この割合で減る（指数的な減衰）。0なら今までどおり減らない（煙だけが使う）      // 終了時の色（煙: 根元の濃い黒→先の薄い灰色。c2has=0なら今までどおり色は変わらない）
  };
  const pGeo = new THREE.BufferGeometry();
  const pPos = new THREE.BufferAttribute(new Float32Array(PMAX * 3), 3), pSize = new THREE.BufferAttribute(new Float32Array(PMAX), 1), pCol = new THREE.BufferAttribute(new Float32Array(PMAX * 4), 4), pSeed = new THREE.BufferAttribute(P.sd, 1), pWear = new THREE.BufferAttribute(P.wa, 1);
  for (const a of [pPos, pSize, pCol, pSeed, pWear]) a.setUsage(THREE.DynamicDrawUsage);
  pGeo.setAttribute('position', pPos); pGeo.setAttribute('size', pSize); pGeo.setAttribute('pcolor', pCol); pGeo.setAttribute('seed', pSeed); pGeo.setAttribute('wear', pWear);
  const pMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { scale: { value: 1 }, uSun: AIRU.uSun, uSunC: AIRU.uSunC },
    // 粒は、どの画素も粒の中心と同じ深さで描かれる。海面すれすれの大きな粒（艦首のしぶきなど）は、中心より手前の海面に下の方を切られ、縁のまっすぐな横縞の板に見えていた。
    // 海面からの高さが粒の半径より低い粒だけ、深さを（画面の位置と大きさは変えずに）半径の分までカメラ側へ寄せて、海面に切られないようにする。高い所の粒（煙など）は今までどおり
    vertexShader: 'attribute float size,seed,wear;attribute vec4 pcolor;varying vec4 vC;varying float vH,vS,vW;varying vec3 vL;uniform float scale;uniform vec3 uSun;void main(){vC=pcolor;vS=seed;vW=wear;vL=normalize((viewMatrix*vec4(uSun,0.)).xyz);vH=step(size,0.0);float sz=abs(size);vec4 mv=modelViewMatrix*vec4(position,1.0);gl_PointSize=max(sz*scale/-mv.z,mix(0.0,1.5,vH));gl_Position=projectionMatrix*mv;'
      + 'float r=0.5*sz, pull=r*(1.0-smoothstep(0.0,r,position.y));vec4 md=mv;md.z=min(mv.z+pull,-1.0);vec4 cd=projectionMatrix*md;gl_Position.z=cd.z/cd.w*gl_Position.w;}',
    // 煙の粒は、粒ごとに向きと模様のちがう雑音で縁を崩し、太陽の側を明るく、反対側を暗くして、もくもくした塊に見せる（火の粒は色が濃いので、明暗をつけない）
    fragmentShader: `varying vec4 vC;varying float vH,vS,vW;varying vec3 vL;uniform vec3 uSunC;
      float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
      float b(vec2 p){return ${phone() ? 'n(p)' : 'n(p)*.62+n(p*2.3+7.)*.38'};}
      void main(){vec2 q=gl_PointCoord-.5;float d=length(q);
        if(vH>.5){gl_FragColor=vec4(vC.rgb,vC.a*smoothstep(.5,.36,d));return;}
        if(d>.5)discard;
        float t=vS*6.283,c=cos(t),s=sin(t);float w=step(.0001,vW);if(w>.5){t=(vS-.5)*.7;c=cos(t);s=sin(t);}      // 掠れる煙は、模様を横に長くして、筋になって切れるようにする
        vec2 u=mat2(c,s,-s,c)*q*mix(vec2(5.),vec2(3.6,5.2),w)+vS*vec2(97.,53.);
        float f=b(u),e=d+(.5-f)*(.42+w*(.3+.35*vW)),a=smoothstep(.46,.16,e)*smoothstep(.5,.42,d)*mix(1.,smoothstep(vW*.7-.2,vW*.7+.15,f),w);
        vec2 g=vec2(b(u+vec2(.35,0.))-f,b(u+vec2(0.,.35))-f)*mat2(c,s,-s,c);
        vec3 N=normalize(vec3(q.x*2.-g.x*3.2,-q.y*2.+g.y*3.2,.75));
        float l=dot(N,vL)*.5+.5,mx=max(vC.r,max(vC.g,vC.b)),mn=min(vC.r,min(vC.g,vC.b)),grey=1.-smoothstep(.12,.4,(mx-mn)/max(mx,.01));
        vec3 col=vC.rgb*mix(1.,.5+.85*l,grey)+uSunC*.05*l*l*grey;
        gl_FragColor=vec4(col,vC.a*min(1.,a*1.25));}`,
  });
  let particlesHide = false;
  const points = new THREE.Points(pGeo, pMat);
  points.frustumCulled = false; points.renderOrder = 5;
  scene.add(points);

  // c2（終了時の色 [r,g,b]）を渡すと、粒の色が寿命のあいだに r,g,b から c2 へ変わる（煙: 根元の濃い黒→先の薄い灰色）。省略時は今までどおり色は変わらない
  function emit(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, grav = 0, c2 = null, dr = 0, ra = 0, hard = 0, wear = 0, firstDt = -1) {
    if (P.n >= PMAX - 600) return;
    const i = P.n++;
    P.x[i * 3] = x; P.x[i * 3 + 1] = y; P.x[i * 3 + 2] = z;
    P.v[i * 3] = vx; P.v[i * 3 + 1] = vy; P.v[i * 3 + 2] = vz;
    P.firstDt[i] = firstDt; P.life[i] = P.max[i] = life; P.s0[i] = s0; P.s1[i] = s1; P.g[i] = grav; P.dr[i] = dr; P.ra[i] = ra; P.h[i] = hard; P.sd[i] = Math.random(); P.wr[i] = wear;
    P.c[i * 4] = r; P.c[i * 4 + 1] = g; P.c[i * 4 + 2] = b; P.c[i * 4 + 3] = a;
    if (c2) { P.c2[i * 3] = c2[0]; P.c2[i * 3 + 1] = c2[1]; P.c2[i * 3 + 2] = c2[2]; P.c2has[i] = 1; } else P.c2has[i] = 0;
  }
  // 煙の勢いが空気に負けて消えるまでの時定数（秒、ゲームの時間）。見た目で決めた仮の値
  // 海の上の風（場面ごとに1つ。全艦の煙が同じ風で流れる）。WIND_FROM: 風が吹いてくる方角（北から時計回り、度）、WIND_V: 強さ（m/秒）。どちらも仮の値。
  //   煙の粒は、艦に対する勢い（P.v）が空気の抵抗で消えた後、空気（風）と一緒に流れる。風は位置の動きに足すだけにして、勢いの減り方（帯の形）は変えない。
  //   WIND_SWAY: 風と直角の向きのゆっくりしたゆらぎ（m/秒、場所と時刻でゆっくり変わる。仮の値）
  const WIND_FROM = Q.get('windfrom') !== null ? +Q.get('windfrom') : 40, WIND_V = Q.get('wind') !== null ? +Q.get('wind') : 3, WIND_SWAY = 0.7;
  const WIND = (() => { const a = WIND_FROM * DEG, ux = -Math.sin(a), uz = Math.cos(a); return { ux, uz }; })();      // x=東・z=南。北から吹く風（0°）は南（+z）へ流す
  let windT = 0;
  seaMat.uniforms.uWind.value.set(WIND.ux, WIND.uz);      // 海面の白波の筋も同じ風にそろえる
  const SMOKE_STAT = { puff: 0, drop: 0, band: 0, bandLost: 0 };      // 確認用: 根元の柱を出した回数と、追いつかずに捨てた回数（__fleet.smokeCol）
  const SMOKE_TAU = 6, SMOKE_COL = 2.6, SMOKE_COL_DT = 0.05;      // SMOKE_COL: 根元の柱の粒の寿命（時定数の何倍か）。SMOKE_COL_DT: 柱の粒を出す間隔（同じく時定数の何倍か）。どれも仮の値
  // 形のファイルのいちばん高い点（マストの頭、m）。艦の形ごとに1回だけ求める。煙が上がる高さの目安にする
  const MAST = new Map();
  function mastTop(model) { let h = MAST.get(model); if (h === undefined) { const P = model.parts.static.pos; h = 0; for (let i = 1; i < P.length; i += 3) if (P[i] > h) h = P[i]; MAST.set(model, h); } return h; }
  // 砲煙・着弾の煙・火災と損傷の煙の寿命（ゲームの時間で決めた値）を実時間に直す。時間を速めると、撃つ・燃える回数が実時間あたり速さの倍に増えるので、
  //   寿命を実時間のままにすると、画面の煙の量が速さの倍に増え、20倍の戦闘では海の上がもやのようになっていた。
  //   寿命を 1/速さ にし、速さは同じ倍だけ上げて、ゲームの時間で見た形（上がる高さ・広がり）をそろえる。ただし実時間で0.2秒より短くはしない（一瞬で消えて見えないので。仮の値）
  const smokeTs = l => { const lt = Math.max(0.2, l / Math.max(1, CFG.timeScale)); return [lt, l / lt]; };
  // 戦闘・鑑賞に共通の画面演出。発光、密な噴き出し、風にほどける煙の順。数値は見た目用。
  function gunSmoke(x, y, z, angle, elevation, size) {
    const dx = Math.cos(angle), dz = Math.sin(angle), lift = Math.sin(elevation);
    const scale = CFG.shipScale, width = scale * Math.pow(size, 1.2);
    emit(x, y, z, dx * 11 * width, lift * 11 * width, dz * 11 * width,
      0.12, 6 * width, 15 * width, 1, 0.84, 0.52, 0.95);
    const [coreLife, coreSpeed] = smokeTs(2.0 + size);
    const jet = 20 * width * coreSpeed;
    emit(x, y, z, dx * jet, (lift + 0.08) * jet, dz * jet, coreLife,
      3 * width, 18 * width, 0.73, 0.72, 0.69, 0.73, 0, [0.58, 0.60, 0.62], 1.3 * coreSpeed, 0.025, 0, 1);
    const count = size > 0.6 ? (phone() ? 4 : 7) : (phone() ? 1 : 2);
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count, spread = rand(-0.16, 0.16) * u;
      const [life, speed] = smokeTs((14 + 38 * size) * rand(0.72, 1.24));
      const forward = (8 + 19 * u) * width * speed;
      emit(x, y, z, (dx - dz * spread) * forward, lift * forward + (2 + 3 * u) * width * speed,
        (dz + dx * spread) * forward, life, (3 + 4 * u) * width, (19 + 16 * u) * width,
        0.69, 0.68, 0.65, rand(0.25, 0.4), 0, [0.72, 0.75, 0.77], speed / 1.15, 0.06 / speed, 0, 1);
    }
  }
  function updateParticles(frameDt) {
    const wTs = Math.max(0, CFG.timeScale); windT += frameDt * wTs;
    let i = 0;
    while (i < P.n) {
      // このコマの途中で煙突を出た粒は、そのときからの経過時間だけ進める。
      const dt = P.firstDt[i] >= 0 ? P.firstDt[i] : frameDt;
      P.firstDt[i] = -1;
      P.life[i] -= dt;
      if (P.life[i] <= 0) {            // 最後の粒を詰める
        const j = --P.n;
        if (i !== j) {
          for (let k = 0; k < 3; k++) { P.x[i * 3 + k] = P.x[j * 3 + k]; P.v[i * 3 + k] = P.v[j * 3 + k]; P.c2[i * 3 + k] = P.c2[j * 3 + k]; }
          for (let k = 0; k < 4; k++) P.c[i * 4 + k] = P.c[j * 4 + k];
          P.firstDt[i] = P.firstDt[j]; P.life[i] = P.life[j]; P.max[i] = P.max[j]; P.s0[i] = P.s0[j]; P.s1[i] = P.s1[j]; P.g[i] = P.g[j]; P.c2has[i] = P.c2has[j]; P.dr[i] = P.dr[j]; P.ra[i] = P.ra[j]; P.h[i] = P.h[j]; P.sd[i] = P.sd[j]; P.wr[i] = P.wr[j];
        }
        continue;
      }
      P.v[i * 3 + 1] -= P.g[i] * dt;
      if (P.dr[i] > 0) { const f = Math.exp(-P.dr[i] * dt); P.v[i * 3] *= f; P.v[i * 3 + 1] *= f; P.v[i * 3 + 2] *= f; }
      for (let k = 0; k < 3; k++) P.x[i * 3 + k] += P.v[i * 3 + k] * dt;
      if (P.dr[i] > 0) {      // 煙は風で流れる（ゲームの時間で WIND_V m/秒。ゆらぎは風と直角に、風に沿った位置と時刻でゆっくり変わる）
        const along = (P.x[i * 3] * WIND.ux + P.x[i * 3 + 2] * WIND.uz), g = WIND_SWAY * (Math.sin(along / 260 + windT / 25) + 0.6 * Math.sin(along / 110 - windT / 17 + 1.7));
        const age = P.max[i] - P.life[i], calm = P.ra[i] > 0 ? Math.min(1, age * Math.max(1, wTs) / SMOKE_TAU / 0.8) : 1;      // 煙突を出てすぐは勢いがあるので風に流されにくい（仮の値）
        const k = wTs * dt * calm * (P.wr[i] ? 0.5 + 1.1 * P.sd[i] : 1);      // 残る砲煙は、塊ごとに流される速さを変えて、風の向きに引き伸ばす      // 艦の位置と同じく実寸（m）で動かす（艦の大きさの倍率は掛けない）
        P.x[i * 3] += (WIND.ux * WIND_V - WIND.uz * g) * k; P.x[i * 3 + 2] += (WIND.uz * WIND_V + WIND.ux * g) * k;
      }
      if (P.x[i * 3 + 1] < 0 && P.g[i] > 0) P.x[i * 3 + 1] = 0;
      i++;
    }
    const pa = pPos.array, sa = pSize.array, ca = pCol.array;
    for (i = 0; i < P.n; i++) {
      const t = 1 - P.life[i] / P.max[i];
      pa[i * 3] = P.x[i * 3]; pa[i * 3 + 1] = P.x[i * 3 + 1]; pa[i * 3 + 2] = P.x[i * 3 + 2];
      P.wa[i] = P.wr[i] ? P.wr[i] * (0.001 + 0.999 * t) : 0;
      sa[i] = (P.s0[i] + (P.s1[i] - P.s0[i]) * (P.wr[i] ? 1 - Math.pow(1 - t, 2.5) : t)) * (P.h[i] ? -1 : 1);      // 縁のはっきりした粒は、大きさを負の数にして材質へ知らせる      // 大きさは寿命に比例して太る（煙の帯は、折れ目では煙突の太さの2〜3倍で、後ろへ行くほどゆっくり太る）
      // 色の変化は t の前半で素早く進める（tc）。煙は出てすぐ薄れ始め、寿命の後半はほぼ終了色のまま、長く薄い帯として残るように
      if (P.c2has[i]) { const tc = Math.min(1, t * 2.4); ca[i * 4] = P.c[i * 4] + (P.c2[i * 3] - P.c[i * 4]) * tc; ca[i * 4 + 1] = P.c[i * 4 + 1] + (P.c2[i * 3 + 1] - P.c[i * 4 + 1]) * tc; ca[i * 4 + 2] = P.c[i * 4 + 2] + (P.c2[i * 3 + 2] - P.c[i * 4 + 2]) * tc; }
      else { ca[i * 4] = P.c[i * 4]; ca[i * 4 + 1] = P.c[i * 4 + 1]; ca[i * 4 + 2] = P.c[i * 4 + 2]; }
      // 濃さは出てから寿命の1/8で0から上げる。ra を持つ粒（煙）は、出てから ra 秒（実時間）で上げる
      ca[i * 4 + 3] = P.c[i * 4 + 3] * (1 - t) * Math.min(1, P.ra[i] > 0 ? (P.max[i] - P.life[i]) / P.ra[i] : t * 8);
    }
    // 開口から最初の浮遊粒までの短い煙は艦に追随させる。低速・高速再生でも口元に空白ができない。
    let n = P.n;
    for (const fleet of divs || []) for (const ship of fleet.ships) {
      if (!ship.alive || !ship.group.visible) continue;
      for (const fn of ship.model.funnels) {
        const m = mouthAt(ship, fn), width = mouthW(ship.model, fn) * CFG.shipScale;
        for (let j = 0; j < 3 && n < PMAX; j++, n++) {
          pa[3*n] = m.x; pa[3*n+1] = m.y + width * (0.04 + j * 0.20); pa[3*n+2] = m.z;
          sa[n] = width * (0.72 + j * 0.04);
          P.sd[n] = (Math.abs(fn.x) * 0.17 + j * 0.31 + ship.phase) % 1; P.wa[n] = 0;
          ca[4*n] = ca[4*n+1] = 0.05; ca[4*n+2] = 0.06; ca[4*n+3] = 0.82 - j * 0.16;
        }
      }
    }
    firstShellPoint = n;
    for (const sh of shells) {          // 飛んでいる砲弾
      if (sh.t < 0 || n >= PMAX) continue;
      // 弾の光: 口径の倍率 vs（30cm=1、20cm=0.67、15cm=0.5）を q = 0（15cm）〜1（30cm）に直して、大きさ・色・尾を連続に変える。
      //   主砲の弾は大きい橙色の光に、進む向きの後ろへ薄れていく尾（後ろの点。30cm で4つ）を付ける。副砲の弾は小さく白っぽく淡く、尾は無し（値は見た目で決めた仮の値）
      const u = sh.t / sh.T, e = shellEnd(sh), q = clamp(((sh.vs || sh.g.size) - 0.5) / 0.5, 0, 1), nt = Math.round(2 + 5 * q), S3 = CFG.shipScale;
      for (let j = 0; j <= nt && n < PMAX; j++) {
        const uj = Math.max(0, u - j * 0.012);
        pa[n * 3] = sh.x0 + (e.x - sh.x0) * uj;
        pa[n * 3 + 1] = sh.y0 + (e.y - sh.y0) * uj + 4 * sh.h * uj * (1 - uj);
        pa[n * 3 + 2] = sh.z0 + (e.z - sh.z0) * uj;
        const f = j / (nt + 1);
        sa[n] = 9 * S3 * (0.36 + 1.0 * q) * (1 - 0.55 * f);
        // カメラの近くを通る弾の光は、画面で大きな円盤にならないよう、画面の高さの 0.025（1080px で約27px）より大きくしない。遠くの弾（距離4,000 で画面の高さの約0.015）は変わらない。近いほど薄くする（値は仮）
        let nearA = 1;
        if (CFG.shellCap) { const me = camera.matrixWorldInverse.elements, dd = Math.max(1, -(me[2] * pa[n * 3] + me[6] * pa[n * 3 + 1] + me[10] * pa[n * 3 + 2] + me[14])), mx = 0.025 * 2 * Math.tan(camera.fov * DEG / 2) * dd;      // dd は画面の奥行き（シェーダーが大きさを割る値と同じ）
        if (sa[n] > mx) sa[n] = mx; nearA = clamp(dd / (60 * S3), 0.3, 1); }
        P.wa[n] = 0; ca[n * 4] = 1; ca[n * 4 + 1] = 0.97 - 0.2 * q - 0.15 * f; ca[n * 4 + 2] = 0.88 - 0.38 * q - 0.2 * f; ca[n * 4 + 3] = (0.7 + 0.3 * q) * (1 - 0.8 * f) * nearA;
        n++;
      }
    }
    pPos.needsUpdate = pSize.needsUpdate = pCol.needsUpdate = pSeed.needsUpdate = pWear.needsUpdate = true;
    pGeo.setDrawRange(0, particlesHide ? 0 : n);
  }

  // 指示した針路の線と、押した場所の印
  const orderLine = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)),
    new THREE.LineBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.75, depthTest: false }));
  orderLine.frustumCulled = false; orderLine.renderOrder = 4; orderLine.visible = false;
  scene.add(orderLine);
  const marker = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, depthTest: false, side: THREE.DoubleSide }));
  marker.rotation.x = -Math.PI / 2; marker.visible = false; marker.renderOrder = 4;
  scene.add(marker);
  let markerT = 9;

  // ---------- 戦いの状態 ----------
  // ME=井内さんが指揮する国、FOE=相手の国（出撃の画面で選ぶ。CFG.side）。再現モードと眺めるモードでは、いつも ME は日本
  let ME = 'jp', FOE = 'ru';
  // divs=全部の隊。fleets[ME]=井内さんが指示する隊、fleets[FOE]=表示の基準にする敵の隊。byNavy=国ごとの全艦
  let divs = null, fleets = null, byNavy = null, shells = [], running = false, ended = false, clock = 0;
  const view = { az: 0, el: 40 * DEG, dist: 5600, zoom: 1, tx: 0, tz: 0, mode: 'orbit', by: 0, bp: 0, fov: 62, px: 1.0, pz: 0, bino: false };
  const walk = {};   // dist は両艦隊が収まるよう自動で決まり、zoom はそこからの倍率

  // 航跡の泡のメッシュ（頂点の並びは、舷側×2・艦尾の後ろの帯・ケルビン波の順。ケルビン波は、艦が少ないときか注目している艦だけ描く）
  const FOAM_V = { hull: 2 * HR * HC, wake: WR * WC, bow: 2 * BR * BC, kel: KR * KC };
  // 水線の形: 船体（hull・bottom の面）を水面の高さ y=0 で切った線から、水面での艦首と艦尾の前後の位置（形のファイルの座標 m）と、
  // 前後の各位置での水線の半幅を求める。衝角は水面より下にあるので、水線での艦首は全長の端より後ろになる（三笠で約9.5m）。艦の形ごとに1回だけ計算する
  const WL = new Map(), WL_N = 96;
  function waterline(model) {
    let w = WL.get(model); if (w) return w;
    const P = model.parts.static.pos, R = model.parts.static.role, use = [model.roles.indexOf('hull'), model.roles.indexOf('bottom')], segs = [];
    let bow = -Infinity, stern = Infinity;
    for (let t = 0; t < R.length; t++) {
      if (!use.includes(R[t])) continue;
      const cut = [];
      for (let k = 0; k < 3; k++) {
        const i = (t * 3 + k) * 3, j = (t * 3 + (k + 1) % 3) * 3, ya = P[i + 1], yb = P[j + 1];
        if ((ya <= 0) !== (yb <= 0)) { const f = ya / (ya - yb); cut.push([P[i] + f * (P[j] - P[i]), Math.abs(P[i + 2] + f * (P[j + 2] - P[i + 2]))]); }
      }
      if (cut.length < 2) continue;
      segs.push(cut[0], cut[1]);
      for (const c of cut) { bow = Math.max(bow, c[0]); stern = Math.min(stern, c[0]); }
    }
    // 半幅: 前後を WL_N 等分した各位置で、そこを通る切り口の線の |z| のいちばん大きい値
    const hb = new Float32Array(WL_N), dx = (bow - stern) / (WL_N - 1);
    for (let k = 0; k < segs.length; k += 2) {
      const [a, b] = segs[k][0] <= segs[k + 1][0] ? [segs[k], segs[k + 1]] : [segs[k + 1], segs[k]];
      for (let i = Math.ceil((a[0] - stern) / dx), i1 = Math.floor((b[0] - stern) / dx); i <= i1; i++) {
        if (i < 0 || i >= WL_N) continue;
        const x = stern + i * dx, f = b[0] > a[0] ? (x - a[0]) / (b[0] - a[0]) : 0;
        hb[i] = Math.max(hb[i], a[1] + f * (b[1] - a[1]));
      }
    }
    hb[0] = hb[WL_N - 1] = 0;
    // x（形のファイルの座標）での水線の半幅
    const half = x => { const q = clamp((x - stern) / dx, 0, WL_N - 1), i = Math.min(WL_N - 2, Math.floor(q)); return hb[i] + (q - i) * (hb[i + 1] - hb[i]); };
    w = { bow, stern, half }; WL.set(model, w);
    return w;
  }

  function makeFoam() {
    const nV = FOAM_V.hull + FOAM_V.wake + FOAM_V.bow + FOAM_V.kel, g = new THREE.BufferGeometry(), ix = [];
    const grid = (base, rows, cols) => { for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) { const a = base + r * cols + c, b = a + 1, d = a + cols, e = d + 1; ix.push(a, b, d, b, e, d); } };
    grid(0, HR, HC); grid(HR * HC, HR, HC); const nHull = ix.length;
    grid(FOAM_V.hull, WR, WC); grid(FOAM_V.hull + FOAM_V.wake, BR, BC); grid(FOAM_V.hull + FOAM_V.wake + BR * BC, BR, BC); const nWake = ix.length;      // nWake までに、艦尾の帯と艦首のV字の波頭（全艦に出す）を含める
    grid(FOAM_V.hull + FOAM_V.wake + FOAM_V.bow, KR, KC);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nV * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aF', new THREE.BufferAttribute(new Float32Array(nV * 4), 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aG', new THREE.BufferAttribute(new Float32Array(nV * 2), 2).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(ix); g.userData = { nHull, nWake, nAll: ix.length };
    const m = new THREE.Mesh(g, foamMat); m.frustumCulled = false; m.renderOrder = 1;
    return m;
  }

  function makeShip(navyId, key, idx, x, z, th, fleet) {
    const navy = NAVIES[navyId], [name, modelId, kn] = SHIP[key], model = window.SHIP_MODELS[modelId], geos = shipGeos(navyId, modelId), stats = SHIP_STATS[key] || SHIP_STATS_DEFAULT, maxHp = stats.maxHp * (fleet.might || 1);
    const group = new THREE.Group(), tilt = new THREE.Group(), root = new THREE.Group();
    group.add(tilt); tilt.add(root);
    root.add(new THREE.Mesh(geos.static, shipMat));
    const part = (key, px, pz) => { const m = new THREE.Mesh(geos[key], shipMat); m.position.set(px, 0, pz); root.add(m); return m; };
    // 砲身は、耳軸（高さ y）を原点にした別の部品にして、覆いの子にする。pivot を回すと上下し、bar を前後へ動かすと反動になる
    const barrel = (key, parent, y) => {
      const pivot = new THREE.Group(); pivot.position.y = y; parent.add(pivot);
      const bar = geos[key + 'b'] ? new THREE.Mesh(geos[key + 'b'], shipMat) : new THREE.Group(); pivot.add(bar);
      return { pivot, bar };
    };
    // 砲塔: rest は射界の真ん中の向き、a は rest から測った今の向き、stow は撃たないときの a。砲郭の副砲: aim は艦首から測った今の向き（撃たないときは真横）
    const turrets = model.weapons.turrets.map(w => {
      const pose = model.mountPoses?.[w.part];
      const mesh = part(w.part, ...(pose?.pivot ?? [w.x, w.z])), rest = w.rest * DEG, stow = wrap(w.stow * DEG - rest);
      return { visualHalf: (pose?.yaw[1] ?? w.arc) * DEG, px: w.x, pz: w.z, y: w.y, len: w.len, gap: w.gap, barrels: w.barrels, main: w.cls === 'main', pow: w.pow, load: w.reload, range: rangeOf(w), rounds: w.ready ?? Infinity, rest, arc: w.arc * DEG, stow, a: stow, reload: rand(5, 40), lastFire: -1, alive: true, mesh, ...barrel(w.part, mesh, w.y),
        el: 0, maxEl: w.cls === 'main' ? ELEV.main : ELEV.sec, elRate: w.cls === 'main' ? ELEV_RATE.main : ELEV_RATE.sec, recT: 9, recAmp: RECOIL.turret * w.len };
    });
    // 砲郭の副砲: 向きを回す台（mesh。回す順番は 向き→上下）に、耳軸の高さで砲身（bar）を付ける
    const gunMount = w => {
      const pose = model.mountPoses?.[w.part];
      const [x, z] = pose?.pivot ?? [w.x, w.z], [lo, hi] = pose?.yaw ?? w.arc;
      const mesh = new THREE.Group(); mesh.position.set(x, w.y, z); mesh.rotation.order = 'YZX'; root.add(mesh);
      const bar = new THREE.Mesh(geos[w.part + 'b'], shipMat); mesh.add(bar);
      return { mesh, pivot: mesh, bar, visualMin: lo * DEG, visualMax: hi * DEG };
    };
    // stow: 撃たないときの向き。真横ではなく、艦の前半分の砲は射界の艦首側の端、後ろ半分の砲は艦尾側の端へ向けておく（井内さん「通常時、舷側の副砲は前方か後方に向けておきたいね」）
    // 2026-12-26 井内さん「砲塔の旋回できるところまでで止めないとおかしいよ」: 射界の端そのままではなく、砲身が船体・砲郭の壁・上部構造に当たらない向きまでで止める。
    // 射界の端から真横へ5°ずつ戻し、砲身（付け根から 2.2〜5.4m の所。付け根のまわりは砲郭の丸い壁の中）が、動かない部品のどの面も通らない最初の向きを使う。形ごとに1回だけ計算する
    const gunStow = w => {
      const memo = model._stow || (model._stow = {}); if (w.part in memo) return memo[w.part];
      const P = model.parts.static.pos, near = [];
      for (let t = 0; t < P.length; t += 9) {
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let k = 0; k < 9; k++) { lo[k % 3] = Math.min(lo[k % 3], P[t + k]); hi[k % 3] = Math.max(hi[k % 3], P[t + k]); }
        if (hi[0] > w.x - 5.6 && lo[0] < w.x + 5.6 && hi[2] > w.z - 5.6 && lo[2] < w.z + 5.6 && hi[1] > w.y - 0.25 && lo[1] < w.y + 0.25) near.push(t);
      }
      const hits = (ox, oy, oz, dx, dz) => {      // 線分（o から d だけ進む）が、近くの三角形のどれかを通るか
        for (const t of near) {
          const ax = P[t], ay = P[t + 1], az = P[t + 2], e1x = P[t + 3] - ax, e1y = P[t + 4] - ay, e1z = P[t + 5] - az, e2x = P[t + 6] - ax, e2y = P[t + 7] - ay, e2z = P[t + 8] - az;
          const px = -dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y, det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-9) continue;
          const tx = ox - ax, ty = oy - ay, tz = oz - az, u = (tx * px + ty * py + tz * pz) / det; if (u < 0 || u > 1) continue;
          const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dz * qz) / det; if (v < 0 || u + v > 1) continue;
          const k = (e2x * qx + e2y * qy + e2z * qz) / det; if (k >= 0 && k <= 1) return true;
        }
        return false;
      };
      const fwd = w.x >= 0; let best = w.side * Math.PI / 2;
      for (let d = fwd ? w.arc[0] : w.arc[1]; fwd ? d < 90 : d > 90; d += fwd ? 5 : -5) {
        const a = w.side * d * DEG, cx = Math.cos(a), cz = Math.sin(a);
        if (![-0.2, 0, 0.2].some(dy => hits(w.x + cx * 2.2, w.y + dy, w.z + cz * 2.2, cx * 3.2, cz * 3.2))) { best = a; break; }
      }
      return memo[w.part] = best;
    };
    const guns = model.weapons.guns.map(w => ({ x: w.x, z: w.z, y: w.y, side: w.side, a0: w.arc[0] * DEG, a1: w.arc[1] * DEG, stow: gunStow(w), aim: gunStow(w), load: w.reload, range: rangeOf(w), reload: rand(1, w.reload), alive: true, ...gunMount(w), el: 0, maxEl: ELEV.sec, elRate: ELEV_RATE.sec, recT: 9, recAmp: RECOIL.gun }));
    const wake = makeFoam();
    const shadowBlob = new THREE.Mesh(blobGeo, blobMatSoft);
    shadowBlob.renderOrder = 1; shadowBlob.frustumCulled = false; shadowBlob.visible = false;
    scene.add(group, wake, shadowBlob);
    const s = {
      navy: navyId, fleet, idx, name, model, x, z, th, v: 0, vmaxBase: kn * KN * fleet.k.speed,
      hp: maxHp, maxHp, armor: stats.armor, alive: true, sink: 0, turning: false, fire: 0, target: null, bearMain: 0, bearSec: 0,
      turrets, guns, beta: 0, inRange: { main: 0, sec: 0 }, lastSalvo: { main: null, sec: null },
      helmInput: 0, captain: null, admiral: null, casualtyStage: 0,
      sol: 0, aimAt: null, lastSpot: 0,                                                  // 照準の合い具合と、いま狙っている敵
      out: false, outT: 0, outSide: 1, outTh: 0, slowT: 0, jam: null, jamClock: 0,     // 列を離れているか・舵が壊れているか
      key, detail: [], flagMeshes: [],
      trail: [], group, tilt, root, wake, shadowBlob, heel: 0, heave: 0, pitchW: 0, rollW: 0, bowT: 0, puffD: 0, phase: rand(0, 6), lx: x, lz: z, rose: null,
    };
    // 射界の図の目盛り: その艦の主砲の総数と、1つの向きへ撃てる副砲のいちばん多い数
    s.maxMain = turrets.reduce((n, t) => n + (t.main ? t.barrels : 0), 0);
    s.maxSec = 1;
    // 射程の線に使う、その艦でいちばん遠くまで撃てる主砲と副砲の射程
    s.rangeMain = Math.max(0, ...turrets.filter(t => t.main).map(t => t.range));
    s.rangeSec = Math.max(0, ...turrets.filter(t => !t.main).map(t => t.range), ...guns.map(q => q.range));
    for (let i = 0; i < 120; i++) s.maxSec = Math.max(s.maxSec, bearing(s, -Math.PI + i / 120 * 2 * Math.PI + 1e-4).sec);
    for (let k = 60; k >= 0; k--) s.trail.push({ x: x - Math.cos(th) * k * TRAIL_STEP, z: z - Math.sin(th) * k * TRAIL_STEP, th });
    root.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });      // 煙突・マスト・砲塔・上部構造・艦橋・手すりが互いと甲板・船体へ影を落とす
    return s;
  }

  const spacing = () => Math.max(450, 1.5 * 133 * CFG.shipScale);

  function startBattle(n) {
    if (divs) for (const f of divs) for (const s of f.ships) {
      scene.remove(s.group, s.wake, s.shadowBlob); s.wake.geometry.dispose();
      for (const o of s.detail) o.traverse(m => { if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose(); });      // 細部と人の形を片付ける（材質は使い回すので残す）
      if (s.rose) { s.rose.mesh.geometry.dispose(); s.rose.line.geometry.dispose(); for (const rg of s.rose.rings) { rg.line.geometry.dispose(); rg.line.material.dispose(); } }
    }
    P.n = 0; shells = []; clock = 0; ended = false;
    CFG.n = n; ME = n === 'tsushima' || n === 'fleetview' ? 'jp' : CFG.side; FOE = ME === 'jp' ? 'ru' : 'jp'; document.body.classList.toggle('asru', ME === 'ru');
    $('ownName').textContent = ME === 'jp' ? '日本艦隊' : 'ロシア艦隊'; $('foeName').textContent = ME === 'jp' ? 'ロシア艦隊' : '日本艦隊';
    // 隊: line=列に並んでいる艦（先頭から順） flag=旗艦 cmdGap=指揮が途切れている残り時間 mode=column(単縦陣で前の艦に続く)/together(一斉回頭のあと、各艦が同じ針路を取る)
    //     ai=自分の判断で動く隊 ahead=1本の列で後ろに続く相手の隊（ロシアの第二・第三戦艦隊）。ロシア側の撃ち方は資料がなく、各砲ごととした
    const sp = spacing(), count = { jp: 0, ru: 0 }, last = { jp: null, ru: null }, fv = n === 'fleetview';
    // 始めの配置（井内さん「戦闘開始時は実際の遭遇時の配置に」）: 日本海海戦の 14:05、三笠が敵の前で左へ回頭を始める直前。資料（research/tsushima_timeline.json）の
    // 14:05「敵は南微東（168.75°）、距離8,000m」と、針路表（TS_SCRIPT）の 14:02〜14:05 の針路（三笠 213.75°、スヴォーロフ 33.75°）を使う。三笠を原点に置き、どちらの列も旗艦の後ろへまっすぐ並べる
    // （実際のロシアの列は、2列から1列へ並び直す途中で乱れていた。それは入れていない）。速力は今までと同じ（NAVIES の battleKn）
    // 2026-12-26 井内さん「海戦を遊ぶとき、その日本海海戦の再現の最初の部分の配置から始めてください。今は向かい合って始まるけど、史実はそうではないですよね」:
    // 再現モードの始め（13:39。三笠は北西微北 326.25°、スヴォーロフは北東微北 33.75°、距離 約15,300m。tsStart）と同じ位置と針路から始める。速力は今までと同じ（NAVIES の battleKn）
    const enc = { jp: tsStart('jp'), ru: tsStart('ru') };
    divs = []; byNavy = { jp: [], ru: [] };
    for (const d of SETUPS[n]) {
      const jp = d.navy === 'jp', ruSt = fv || n === 'tsushima' ? 'voyage' : CFG.ru, crew = jp ? CREWS.jp : CREWS.ru[ruSt];      // 再現モードと眺めるモードは、選んだ状態によらず「長旅のあと」
      const f = { id: d.navy + (divs.filter(q => q.navy === d.navy).length + 1), navy: d.navy, name: d.name, crew, k: condOf(crew), might: d.navy !== ME && !fv && n !== 'tsushima' ? (jp ? JP_MIGHT[CFG.ru][n] : ruSt === 'fresh' ? FRESH_MIGHT[n] : 1) || 1 : 1, ships: [], line: [], flag: null, cmdGap: 0,
        fireMode: d.navy === ME ? CFG.fire : jp || ruSt === 'fresh' ? 'salvo' : 'free', mode: 'column', orderTh: fv ? 0 : enc[d.navy].th, orderV: (fv ? VIEW_FLEET.kn : d.navy === ME && n !== 'tsushima' ? 15 : NAVIES[d.navy].battleKn) * KN, think: 0,
        ai: fv ? false : d.navy !== ME || !!last[ME], ahead: d.column ? last[d.navy] : null };
      if (last[d.navy]) count[d.navy]++;                     // 隊と隊のあいだは、1隻ぶん空ける
      d.ships.forEach((key, i) => {
        const k = count[d.navy]++;
        const s = fv ? makeShip(d.navy, key, i, (jp ? 0 : VIEW_FLEET.lead) - k * sp, jp ? 0 : -VIEW_FLEET.gap, 0, f)
          : makeShip(d.navy, key, i, enc[d.navy].x - Math.cos(enc[d.navy].th) * k * sp, enc[d.navy].z - Math.sin(enc[d.navy].th) * k * sp, enc[d.navy].th, f);
        s.kIdx = k;      // 列の中の順番（隊のあいだの空きも数える）
        s.v = f.orderV; f.ships.push(s); byNavy[d.navy].push(s);
      });
      f.line = f.ships.slice(); f.flag = f.ships[0];
      divs.push(f); last[d.navy] = f;
    }
    fleets = { jp: divs.find(f => f.navy === 'jp'), ru: divs.find(f => f.navy === 'ru') };
    CFG.replay = n === 'tsushima' ? { done: { jp: -1, ru: -1 }, ev: {}, scene: 0, real: 0, fate: 0, lines: [], log: [], cam: null } : null; document.body.classList.toggle('replay', !!CFG.replay); $('resultText').hidden = false; tsDrawLines();
    if (!CFG.replay && CFG.timeScale === 80) { CFG.timeScale = 40; for (const b of $('timeSeg').children) b.classList.toggle('on', +b.dataset.v === 40); }      // 80倍は再現モードだけ
    { const el = document.getElementById('tsClock'); if (el) el.hidden = !CFG.replay; }
    if (CFG.replay) {      // 旗艦を 13:39 の位置・針路に置き、後ろの艦は同じ列を後ろへ並べ直す。旗艦だけが表どおりに動く（指揮と考える動きは止める）
      for (const f of divs) {
        const st = tsStart(f.navy), c = TS_SCRIPT[f.navy][0];
        for (const s of f.ships) {
          const k = s.kIdx;
          s.x = st.x - Math.cos(st.th) * k * sp; s.z = st.z - Math.sin(st.th) * k * sp; s.th = st.th; s.v = c.kn * KN; s.lx = s.x; s.lz = s.z;
          s.trail = []; for (let j = 60; j >= 0; j--) s.trail.push({ x: s.x - Math.cos(st.th) * j * TRAIL_STEP, z: s.z - Math.sin(st.th) * j * TRAIL_STEP, th: st.th });
        }
        f.orderTh = st.th; f.orderV = c.kn * KN; f.mode = 'column';
        if (f === fleets.jp || f === fleets.ru) { f.ai = false; f.flag.turnK = 1.5; }      // 旗艦の回頭の速さ ×1.5★（三笠の2分で146°に合わせる）
      }
    }
    applyScale();
    view.tx = 3000; view.tz = -1500;
    view.az = 0;
    // ふつうの戦いは、両軍の旗艦の真ん中を、三笠の側（北東）からスヴォーロフのほう（南西）へ向いて見る。敵が奥（上）に来る
    if (!fv && !CFG.replay) { view.tx = (enc.jp.x + enc.ru.x) / 2; view.tz = (enc.jp.z + enc.ru.z) / 2; view.az = Math.atan2(enc[ME].x - enc[FOE].x, enc[ME].z - enc[FOE].z); } view.el = 40 * DEG; view.zoom = 1; view.dist = !fv && !CFG.replay ? Math.max(9000, 1.45 * Math.hypot(enc.jp.x - enc.ru.x, enc.jp.z - enc.ru.z)) : 9000; /* 両軍の旗艦が画面の上下に収まる距離（始めは約15km離れている） */ view.focus = null; view.mode = 'orbit'; document.body.classList.remove('onbridge', 'focusing', 'bino');
    taken = { bow: 0, stern: 0, side: 0 };
    buildHud(); setSpeedButtons(15);
    orderLine.visible = true;
    running = true;
  }
  function applyScale() {
    if (!divs) return;
    for (const f of divs) for (const s of f.ships) s.root.scale.setScalar(CFG.shipScale);
  }
  // 列の先頭の艦（列に誰もいなければ、生きている最初の艦）
  const leaderOf = f => f.line.find(s => s.alive) || f.ships.find(s => s.alive) || null;
  // 艦隊の全速: 列を保てるのは、列にいる艦のうち、いちばん遅い艦の最高の速力まで
  const fleetMax = f => f.line.reduce((m, s) => Math.min(m, s.vmaxBase), Infinity);
  // いま出せる速力。損傷が進むと落ちる（耐久が最大の75%までは落ちない。調整値）
  const capOf = s => CFG.replay ? s.vmaxBase : s.vmaxBase * Math.min(1, 0.4 + 0.8 * s.hp / s.maxHp);      // 再現モードでは、被害で遅くならない（列が資料の動きから外れるため）
  const aliveCount = f => f.ships.filter(s => s.alive).length;
  const navyAlive = n => byNavy[n].reduce((c, s) => c + (s.alive ? 1 : 0), 0);
  const other = n => (n === 'jp' ? 'ru' : 'jp');
  // その場所からいちばん近い、敵の隊の先頭艦
  function enemyLead(navy, x, z) {
    let best = null, bd = Infinity;
    for (const f of divs) { if (f.navy === navy) continue; const e = leaderOf(f); if (!e) continue; const d = hypot(e.x - x, e.z - z); if (d < bd) { bd = d; best = e; } }
    return best;
  }

  // ---------- 動き ----------
  function steer(s, wantTh, wantV, dt) {
    if (s.captain && s.captain.left > 0) { wantTh = s.captain.course; wantV = s.captain.speed; }
    wantV = Math.min(wantV, capOf(s));
    const acc = wantV > s.v ? 0.05 : 0.09;
    s.v += clamp(wantV - s.v, -acc * dt, acc * dt);
    const rate = 1.3 * DEG * (s.turnK || 1) * clamp(s.v / (10 * KN), 0, 1);      // 回り切ったときの速さ。舵の効きは速いほど良い
    const d = wrap(wantTh - s.th);
    // 舵を切っても、すぐには回り始めない。舵が効いて回る速さが上がり切るまで約25秒かかり、止まるときも同じだけかかる（25秒は目安で、資料の値ではない）。
    // 行き過ぎないように、残りの角度で止まれる速さまでしか回さない
    const yaw = rate / 25;
    const demand = rate > 0 ? Math.sign(d) * Math.min(1, Math.sqrt(2 * yaw * Math.abs(d)) / rate) : 0;
    s.helmInput = s.jam ? s.jam.dir : demand;
    const wt = rate * s.helmInput;
    s.w = (s.w || 0) + clamp(wt - (s.w || 0), -yaw * dt, yaw * dt);
    if (Math.abs(s.w) > rate) s.w = Math.sign(s.w) * rate;
    if (!s.jam && Math.abs(d) < 0.05 * DEG && Math.abs(s.w) < 2 * yaw * dt) { s.w = 0; s.th = wantTh; } else s.th = wrap(s.th + s.w * dt);
    s.turning = s.jam ? Math.abs(s.w) > 0.05 * DEG : Math.abs(d) > 3 * DEG;
    s.x += Math.cos(s.th) * s.v * dt; s.z += Math.sin(s.th) * s.v * dt;
    const t = s.trail, q = t[t.length - 1];
    if (hypot(s.x - q.x, s.z - q.z) > TRAIL_STEP) { t.push({ x: s.x, z: s.z, th: s.th }); if (t.length > TRAIL_MAX) t.shift(); }
  }
  // 後ろの艦は、前の艦が通った跡をたどる（先頭が曲がった場所で順に曲がる）
  function follow(s, p, dt) {
    const sp = spacing(), dS = hypot(p.x - s.x, p.z - s.z), back = Math.max(0, dS - sp * 0.5);
    let acc = 0, px = p.x, pz = p.z, aim = p;
    for (let i = p.trail.length - 1; i >= 0; i--) {
      const q = p.trail[i]; acc += hypot(px - q.x, pz - q.z); px = q.x; pz = q.z; aim = q;
      if (acc >= back) break;
    }
    steer(s, Math.atan2(aim.z - s.z, aim.x - s.x), clamp(p.v + (dS - sp) * 0.02, 0, 30), dt);
  }
  // 敵の先頭艦の考え: 相手を真横に見る向きへ走り、遠ければ寄せ、近すぎれば離す。遠ければ（CHASE）、速力を上げて寄せる
  const CHASE = { r: 8000, lean: 80 * DEG, kn: 18, slow: 6500 };      // r より遠いとほぼまっすぐ寄せ、slow より近づくまで速力を落とさない（主砲の射程7,300〜7,800mに確実に入るように）。ゲームの調整値
  function think(f) {
    const me = leaderOf(f), you = me && enemyLead(f.navy, me.x, me.z);
    if (!me || !you) return;
    const b = Math.atan2(you.z - me.z, you.x - me.x), r = hypot(you.x - me.x, you.z - me.z);
    const side = Math.abs(wrap(b + Math.PI / 2 - me.th)) < Math.abs(wrap(b - Math.PI / 2 - me.th)) ? 1 : -1;
    const far = r > CHASE.r, lean = far ? CHASE.lean : r > 4500 ? 35 * DEG : r < 2500 ? -25 * DEG : 0;
    if (f.navy === FOE) f.orderV = (r > CHASE.slow ? CHASE.kn : NAVIES[FOE].battleKn) * KN;
    f.orderTh = wrap(b + side * (Math.PI / 2 - lean));
  }

  // ---------- 砲撃 ----------
  function pickTarget(s) {
    let best = null, bs = Infinity;
    for (const e of byNavy[other(s.navy)]) {
      if (!e.alive || e.st === '拿捕') continue;      // st は再現モードだけで付く
      const sc = hypot(e.x - s.x, e.z - s.z) - (e === s.aimAt ? 400 : 0);     // いま狙っている敵は、少し遠くなっても狙い続ける
      if (sc < bs) { bs = sc; best = e; }
    }
    return best;
  }
  function gunnery(s, dt) {
    const t = (s.target = CFG.peace || (CFG.replay && !tsCanFire(s)) ? null : pickTarget(s));
    let nMain = 0, nSec = 0, beta = 0, r = Infinity;
    s.inRange.main = s.inRange.sec = 0;
    if (t) { beta = wrap(Math.atan2(t.z - s.z, t.x - s.x) - s.th); r = hypot(t.x - s.x, t.z - s.z); }
    s.beta = beta;
    // 照準: 狙う敵が変わると最初からやり直し。自分か敵が回頭しているあいだは少しずつ狂う
    if (t !== s.aimAt) { s.aimAt = t; s.sol = 0; }
    if (s.turning) s.sol = Math.max(0, s.sol - SPOT.ownTurn * dt);
    if (t && t.turning) s.sol = Math.max(0, s.sol - SPOT.targetTurn * dt);
    const ready = { main: [], sec: [] }, wait = { main: 0, sec: 0 };      // いま撃てる砲と、敵へ向けられるがまだ撃てない砲（向きを合わせ中・装填中）
    // 砲塔（主砲と、砲塔に入った副砲）: 敵が旋回範囲に入っている砲塔だけが向きを合わせる。入っていなければ元の向きへ戻る
    for (const tu of s.turrets) {
      if (!tu.alive) continue;
      // 砲塔の中の弾を撃ち尽くした砲塔（富士）は、前後を向いた位置でしか装填できない。装填が終わるまでそこへ向け直す
      const dry = tu.rounds <= 0, reloading = dry && tu.reload > 0;
      const bears = !!t && turretBears(tu, beta), want = bears && !reloading ? wrap(beta - tu.rest) : tu.stow, key = tu.main ? 'main' : 'sec';
      tu.a += clamp(want - tu.a, -4 * DEG * dt, 4 * DEG * dt);
      const wantEl = bears && !reloading ? elevFor(tu.maxEl, r, tu.range) : 0;      // 狙う敵までの距離に合わせて砲身を上下させる。撃たないときは水平
      tu.el += clamp(wantEl - tu.el, -tu.elRate * dt, tu.elRate * dt);
      if (!dry || Math.abs(tu.a - tu.stow) < 3 * DEG) tu.reload -= dt;
      if (bears) {
        if (tu.main) nMain += tu.barrels; else nSec += tu.barrels;
        if (r <= tu.range) {
          s.inRange[key] += tu.barrels;
          if (Math.abs(want - tu.a) < 3 * DEG && Math.abs(wantEl - tu.el) < DEG && tu.reload <= 0) ready[key].push(tu); else wait[key]++;
        }
      }
    }
    // 砲郭の副砲: 1門ずつ、自分の射界に敵がいるときだけ向きを合わせる。いなければ、撃たないときの向き（艦首か艦尾の側。stow）へ戻る
    for (const g of s.guns) {
      if (!g.alive) continue;
      const bears = !!t && gunBears(g, beta), want = bears ? beta : g.stow;
      g.aim = wrap(g.aim + clamp(wrap(want - g.aim), -8 * DEG * dt, 8 * DEG * dt));
      const wantEl = bears ? elevFor(g.maxEl, r, g.range) : 0;
      g.el += clamp(wantEl - g.el, -g.elRate * dt, g.elRate * dt);
      g.reload -= dt;
      if (bears) {
        nSec++;
        if (r <= g.range) {
          s.inRange.sec++;
          if (Math.abs(wrap(want - g.aim)) < 4 * DEG && Math.abs(wantEl - g.el) < DEG && g.reload <= 0) ready.sec.push(g); else wait.sec++;
        }
      }
    }
    // 撃つ。斉射では、主砲・副砲それぞれ、敵へ向けられる砲が全部そろうまで待つ
    const salvo = s.fleet.fireMode === 'salvo';
    for (const key of ['main', 'sec']) {
      if (!ready[key].length || (salvo && wait[key] > 0)) continue;
      const id = salvo ? ++salvoSeq : 0;
      if (salvo) s.lastSalvo[key] = ready[key].reduce((count, mount) => count + (mount.barrels || 1), 0);
      for (const w of ready[key]) {
        if (w.barrels) { fire(s, t, GUN[key], w.barrels, r, w, null, id); w.rounds = Math.max(0, w.rounds - w.barrels); }
        else fire(s, t, GUN.sec, 1, r, null, w, id);
        w.reload = w.load * s.fleet.k.load * rand(0.9, 1.15);
        w.lastFire = clock;
      }
    }
    s.bearMain = nMain; s.bearSec = nSec;
  }
  let salvoSeq = 0;
  // 横揺れ・縦揺れ・回頭の傾き（s.tilt の回転）を、艦の中の点 m に掛ける。回頭で艦が傾くと、砲口は傾いた位置にあるので、砲火と弾もそこから出す
  function tilted(s, m) {
    const rx = s.tilt.rotation.x, rz = s.tilt.rotation.z, cz = Math.cos(rz), sz = Math.sin(rz), cx = Math.cos(rx), sx = Math.sin(rx);
    const x1 = m.x * cz - m.y * sz, y1 = m.x * sz + m.y * cz;
    return { x: x1, y: y1 * cx - m.z * sx + s.heave / CFG.shipScale, z: y1 * sx + m.z * cx };
  }
  // 描画モデルの開口で止まる姿勢。通常画面・鑑賞画面・砲口の演出で共通に使う。
  function mountYaw(w, isGun) {
    if (!isGun) return w.rest + clamp(w.a, -w.visualHalf, w.visualHalf);
    // 左舷の艦尾向きでは -π が +π に折り返すため、真横を中心に同じ側へ展開する。
    const sideYaw = Math.PI / 2 + wrap(w.side * w.aim - Math.PI / 2);
    return w.side * clamp(sideYaw, w.visualMin, w.visualMax);
  }
  // 砲口の位置（艦の中の m、艦首が＋x）。砲身を上げていれば、水平に伸びる長さが縮み、砲口が上がる。撃つ瞬間の反動は、撃ったあとに始めるので含めない。k は連装の何本目か
  function muzzle(w, isGun, k = 0) {
    const ph = mountYaw(w, isGun), len = isGun ? 5 : w.len, o = !isGun && w.barrels > 1 ? (k ? w.gap : -w.gap) : 0, h = Math.cos(w.el) * len;
    const px = w.mesh.position.x, pz = w.mesh.position.z;
    return { x: px + Math.cos(ph) * h - Math.sin(ph) * o, z: pz + Math.sin(ph) * h + Math.cos(ph) * o, y: w.y + Math.sin(w.el) * len };
  }
  // 砲弾の飛び方。v: 射程を飛ぶ平均の速さ（m/秒、ゲームの時間）。似た英国の30cm40口径砲は 4,570m を 6.66秒（navweaps の Mark IX。平均約686m/秒）で、三笠の砲は初速がそれより低いので 640 とした。
  //   minT: 実時間でこれより短くはしない（一瞬で見えなくなるので。前は 0.7秒で、20倍速では 4,400m を実際の約2倍の時間かけて飛んでいた）
  //   arc: 山なりの高さ（真空での gT²/8 の何倍か）。艦を大きく見せている分だけ少し高くする。minT と arc は仮の値（前は射程の5% = 4,400m で 220m と高すぎて、ふわりと見えた）
  const SHELL = { v: 640, minT: 0.25, arc: 1.5 };
  // tu は撃つ砲塔、gun は撃つ砲郭の副砲（どちらか一方を渡す）。salvoId は斉射の番号（各砲ごとの撃ち方では 0）
  function fire(s, t, g, n, r, tu, gun, salvoId = 0) {
    const S = CFG.shipScale, L = t.model.length, ct = Math.cos(s.th), st = Math.sin(s.th), pow = tu ? tu.pow : 1, big = tu && tu.main;
    // 口径（cm）: 主砲は形のファイルの pow から（1.0=30cm、0.6=25cm 前後、0.3=20cm）、副砲は15cm。弾・砲火・砲煙・水柱の大きさと音を、口径に比例させる（30cm を1とする）
    const cal = big ? 20 + (pow - 0.3) / 0.7 * 10 : 15, vs = cal / 30;
    const toward = Math.cos(Math.atan2(s.z - t.z, s.x - t.x) - t.th);      // 撃たれる艦から見た敵の向き（1=艦首の正面、-1=艦尾、0=真横）
    const p = hitProb(g, r) * rakeK(toward) * (s.turning ? 0.6 : 1) * (t.turning ? 0.8 : 1) * (0.5 + 0.5 * s.hp / s.maxHp) * (SPOT.base + SPOT.span * s.sol) * s.fleet.k.hit;
    const shooter = tu || gun; shooter.recT = 0;      // 砲身が反動で下がり始める（戻りは dress で進める）
    for (let k = 0; k < n; k++) {
      const m = tilted(s, muzzle(tu || gun, !tu, k)), x0 = s.x + S * (m.x * ct - m.z * st), z0 = s.z + S * (m.x * st + m.z * ct), y0 = m.y * S;
      const hit = Math.random() < p;
      const off = hit ? { a: rand(-0.38, 0.38) * L * S, l: rand(-0.05, 0.05) * L * S, y: rand(5, 10) * S }
        : { a: rand(-0.7, 0.7) * L * S, l: (Math.random() < 0.5 ? -1 : 1) * rand(0.14, 0.9) * L * S, y: 0 };
      shells.push({ x0, y0, z0, fx: s.x, fz: s.z, fth: s.th, vs, cal, salvo: salvoId, t: -k * 0.06 - rand(0, 0.02), T: Math.max(SHELL.minT, r / SHELL.v / CFG.timeScale), h: SHELL.arc * 9.81 * (r / SHELL.v) ** 2 / 8, g, pow, hit, target: t, off, from: s, toward });
      gunSmoke(x0, y0, z0, mountYaw(shooter, !!gun) + s.th, shooter.el, vs);
    }
    sfx(big ? 'main' : 'sec', s.x, s.z, big ? 0.7 + 0.3 * pow : 0.6, cal);
  }
  // 場所のある音。画面の中心から遠いほど小さく、こもった音にし、画面の左右に合わせて振り分ける
  let simQuiet = false;
  const sndV = new THREE.Vector3();
  function sfx(type, x, z, amp = 1, cal) {
    if (simQuiet) return;
    const rel = Math.max(0.6, hypot(camera.position.x - x, camera.position.y, camera.position.z - z) / view.dist);
    sndV.set(x, 0, z).project(camera);
    FleetSound.play(type, clamp(sndV.x, -1, 1) * 0.8, amp * clamp(1 / (rel * rel), 0.12, 1.2) * clamp(Math.sqrt(4500 / view.dist), 0.55, 1.25), 1 / rel, cal);
  }
  function shellEnd(sh) {
    const t = sh.target, ct = Math.cos(t.th), st = Math.sin(t.th);
    return { x: t.x + sh.off.a * ct - sh.off.l * st, y: sh.off.y, z: t.z + sh.off.a * st + sh.off.l * ct };
  }
  // 外れの水柱。k は口径の倍率（30cm=1、15cm=0.5）
  function waterColumn(x, z, k) {
    const S = CFG.shipScale, e = { x, z };
    // 水柱の高さは k^1.5 に比例させる（上がる速さ k^1.1、重力 k^0.7。30cm で最高約40m、20cm で約22m、15cm で約14m。太さは k^1.3、残る長さは 0.55+0.6k 倍。どれも仮の値）
    const n = k > 0.8 ? 9 : 5, kv = Math.pow(k, 1.1), kg = Math.pow(k, 0.7), kw = Math.pow(k, 1.3), kl = 0.55 + 0.6 * k;
    for (let j = 0; j < n; j++) { const [lt, vk] = smokeTs(rand(1.1, 1.9) * kl); emit(e.x + rand(-3, 3) * S * kw, 0, e.z + rand(-3, 3) * S * kw, rand(-2, 2) * S * vk, rand(22, 58) * kv * S * vk, rand(-2, 2) * S * vk, lt, 9 * kw * S, 22 * kw * S, 0.95, 0.97, 1, 0.85, 42 * kg * S * vk * vk); }      // 水柱も、寿命と速さと重力をゲームの時間に合わせる（時間20倍で水柱が画面に20倍たまり、白い塊だらけになっていた）
  }
  // 命中の爆煙: 塊が立ち上がり、残る砲煙と同じく風に流れて千切れる。寿命はゲームの時間
  function burstSmoke(x, y, z, k, n, a, light) {
    const S = CFG.shipScale, ts = Math.max(1, CFG.timeScale), kw = Math.pow(k, 1.2);
    for (let j = 0; j < n; j++) {
      const lt = Math.max(0.6, (30 + 60 * kw) * rand(0.6, 1.15) / ts * (light ? 0.5 : 1)), an = rand(0, 2 * Math.PI), v = rand(2, 9) * kw * S * ts, c = light ? rand(0.5, 0.6) : rand(0.07, 0.13);
      emit(x, y, z, Math.cos(an) * v, rand(3, 17) * kw * S * ts, Math.sin(an) * v, lt, 12 * kw * S, rand(36, 66) * kw * S, c * 1.06, c, c * 0.92, a * rand(0.7, 1), 0, light ? [0.66, 0.66, 0.65] : [0.33, 0.32, 0.31], ts / 2.2, 0.08, 0, 1);
    }
  }
  // 命中の瞬間。k は口径の倍率（30cm=1）、jp は日本の弾か。
  //   日本の弾（伊集院信管・下瀬火薬）は触れた所で破裂し、強い炎・黒い煙・無数の破片になる。ロシアの弾は中へ入ってから破裂し、煙はほとんど出ない（セミョーノフ『ツシマ海戦』）。
  //   閃光 → 橙の火の玉（すぐ黒ずむ） → 破片 → 残る煙 の順。閃光・火の玉・破片は、時間を速めても見えるように実時間で出す。大きさ・長さは仮の値
  function hitBurst(x, y, z, k, jp) {
    const S = CFG.shipScale, kw = Math.pow(k, 1.2), few = phone() ? 0.5 : 1, big = jp ? 1 : 0.6;
    emit(x, y, z, 0, 0, 0, 0.13, 34 * kw * S * big, 62 * kw * S * big, 1, 0.92, 0.52, 1);
    for (let j = 0, n = Math.ceil((jp ? 9 : 4) * few); j < n; j++) emit(x, y, z, rand(-36, 36) * kw * S * big, rand(4, 58) * kw * S * big, rand(-36, 36) * kw * S * big, rand(0.45, 0.95) * (0.6 + 0.4 * k), 16 * kw * S * big, rand(30, 48) * kw * S * big, 1, rand(0.5, 0.72), 0.16, 0.95, 0, [0.16, 0.11, 0.08], 3, 0.02);
    for (let j = 0, n = Math.round((jp ? 26 : 10) * kw * few); j < n; j++) { const an = rand(0, 2 * Math.PI), v = rand(25, 95) * S * (0.5 + 0.5 * k), hot = Math.random() < 0.45; emit(x, y, z, Math.cos(an) * v, rand(15, 70) * S * (0.5 + 0.5 * k), Math.sin(an) * v, rand(0.35, 0.8), rand(0.35, 0.95) * S, 0.3 * S, hot ? 1 : 0.1, hot ? 0.62 : 0.09, hot ? 0.2 : 0.08, 1, 95 * S, null, 0, 0.01, 1); }
    burstSmoke(x, y, z, k, Math.ceil((jp ? (k > 0.6 ? 6 : 3) : 2) * few), jp ? 0.8 : 0.3, !jp);
  }
  function updateShells(dt) {
    const S = CFG.shipScale;
    for (let i = shells.length - 1; i >= 0; i--) {
      const sh = shells[i];
      sh.t += dt;
      if (sh.t < sh.T) continue;
      const e = shellEnd(sh), k = sh.vs || sh.g.size;      // 爆発・水柱の大きさも口径に比例
      spot(sh);
      if (sh.hit && sh.target.hp > 0) {
        hitBurst(e.x, e.y, e.z, k, sh.from.navy === 'jp');
        if (sh.target.fleet === fleets[ME]) { const c = Math.cos(RAKE.end), d = (sh.g.dmg[0] + sh.g.dmg[1]) / 2 * sh.pow / Math.max(0.1, sh.target.armor); taken[sh.toward > c ? 'bow' : sh.toward < -c ? 'stern' : 'side'] += d; }
        applyHit(sh.target, sh.g, sh.pow, sh.from.fleet.might);
        sfx('hit', e.x, e.z, 0.1 + 0.9 * k, k * 30);
      } else {                         // 外れ: 水柱
        sfx('splash', e.x, e.z, 0.2 + 0.8 * k, k * 30);
        waterColumn(e.x, e.z, k);
        if (sh.from.navy === 'jp' && k > 0.6) burstSmoke(e.x, 8 * S * k, e.z, k * 0.7, 2, 0.4);      // 日本の弾は水に触れても破裂し、水柱に黒い煙が混じる
      }
      shells.splice(i, 1);
    }
  }
  // 弾着を見て照準を直す。斉射は1回の斉射で1度だけ数える
  function spot(sh) {
    const s = sh.from;
    if (!s.alive || s.aimAt !== sh.target) return;
    const n = Math.max(1, byNavy[s.navy].reduce((c, q) => c + (q.alive && q.aimAt === sh.target ? 1 : 0), 0));
    const k = s.fleet.k.spot;
    if (!sh.salvo) s.sol = Math.min(1, s.sol + k * SPOT.single / n);
    else if (s.lastSpot !== sh.salvo) { s.lastSpot = sh.salvo; s.sol = Math.min(1, s.sol + k * (sh.g === GUN.main ? SPOT.salvoMain : SPOT.salvoSec) / Math.sqrt(n)); }
  }
  const hpPct = s => s.hp / s.maxHp * 100, hpFloor = s => s.maxHp * TS_HP_FLOOR / 100;
  function applyHit(t, g, pow = 1, might = 1) {
    if (t.hp <= 0) return;
    const main = g === GUN.main;
    t.hp -= rand(g.dmg[0], g.dmg[1]) * pow * might / Math.max(0.1, t.armor);
    if (Math.random() < (main ? 0.35 : 0.06)) t.fire = Math.min(240, t.fire + 120);       // 火災（ゲームの秒）
    if (Math.random() < (main ? 0.12 : 0.01)) { const c = t.turrets.filter(u => u.alive); if (c.length) c[(Math.random() * c.length) | 0].alive = false; }
    if (Math.random() < (main ? 0.4 : 0.15)) { const c = t.guns.filter(u => u.alive); if (c.length) c[(Math.random() * c.length) | 0].alive = false; }
    if (main && pow >= 0.6 && !t.jam && !CFG.replay && Math.random() < CMD.jamP) jamRudder(t, rand(CMD.jamT[0], CMD.jamT[1]));      // 再現モードでは、舵の故障を偶然では起こさない（旗艦が資料の時刻より前に列を離れてしまうため）
    if (CFG.replay) { t.hp = Math.max(t.hp, hpFloor(t)); return; }      // 再現モードでは、資料に沈没の時刻がある艦（replayStep）以外は沈まない
    if (t.hp <= 0) { t.hp = 0; t.alive = false; sfx('sink', t.x, t.z); }
  }
  function jamRudder(t, T, dir = t.helmInput) {
    t.jam = { T, dir: clamp(dir, -1, 1) };
    t.jamClock = 0;
  }
  // 通常対戦の架空の出来事。損傷段階ごとに一度だけ判定し、死傷の別にかかわらず代行者へ引き継ぐ。
  function updateOfficers(s, dt) {
    if (CFG.replay || CFG.view || CFG.peace) return;
    if (s.captain) s.captain.left = Math.max(0, s.captain.left - dt);
    const hp = hpPct(s), stage = hp <= 30 ? 2 : hp <= 65 ? 1 : 0;
    while (s.casualtyStage < stage) {
      s.casualtyStage++;
      const f = s.fleet;
      if (s === f.flag && !f.admiralLost && Math.random() < 0.3) {
        s.admiral = Math.random() < 0.25 ? '戦死' : '負傷';
        f.admiralLost = true; f.cmdGap = CMD.gap * f.k.cmd;
      }
      if (!s.captain && Math.random() < 0.35) {
        s.captain = { status: Math.random() < 0.25 ? '戦死' : '負傷', left: CMD.captainGap, course: s.th, speed: s.v };
      }
    }
  }

  // ---------- 艦隊行動 ----------
  // 列を離れる: 敵と反対の側へ針路をずらして列の外へ出る。後ろの艦は、その艦を飛ばして前の艦に続く
  function leaveLine(f, s) {
    f.line.splice(f.line.indexOf(s), 1);
    const e = enemyLead(f.navy, s.x, s.z);
    s.out = true; s.outT = 0; s.slowT = 0; s.outTh = s.th;
    s.outSide = e && wrap(Math.atan2(e.z - s.z, e.x - s.x) - s.th) > 0 ? -1 : 1;
  }
  function command(f, dt) {
    f.line = f.line.filter(s => s.alive);
    const V = Math.min(f.orderV, fleetMax(f));
    for (const s of f.ships) {
      if (!s.alive) continue;
      if (s.jam) { s.jam.T -= dt; s.jamClock += dt; if (s.jam.T <= 0) s.jam = null; }
      updateOfficers(s, dt);
    }
    for (const s of f.line.slice()) {
      s.slowT = capOf(s) < V - CMD.slowKn * KN ? s.slowT + dt : 0;
      // 舵が壊れた艦には、しばらく後ろの艦が付いて行ってしまう。遅れた艦は、少し様子を見てから列を離れる
      if (f.line.length > 1 && ((s.jam && s.jamClock > CMD.jamFollow) || (s.slowT > CMD.slowT && !CFG.replay))) leaveLine(f, s);
    }
    const tail = f.line[f.line.length - 1];
    for (const s of f.ships) {
      if (!s.alive || !s.out || s.hold) continue;      // hold: 再現モードで、列と関係なく動かす艦
      s.outT += dt;
      if (s.jam) continue;
      // 列の後ろに追いつけて、艦隊の速力について行けるなら、最後尾に戻る
      const back = s.outT > CMD.haul && tail && capOf(s) >= V - 0.5 * KN && hypot(tail.x - s.x, tail.z - s.z) < 2.5 * spacing();
      if (back || !f.line.length) { s.out = false; s.slowT = 0; f.line.push(s); }
    }
    // 指揮: 旗艦が沈むか、舵が壊れるか、列を離れると、次の艦が引き継ぐまで指示を出せない
    if (f.cmdGap > 0) {
      f.cmdGap -= dt;
      if (f.cmdGap <= 0) { const c = f.line.find(s => !s.jam); if (c) { f.flag = c; f.cmdGap = 0; } else f.cmdGap = 1; }
    } else if (!f.flag || !f.flag.alive || f.flag.out || f.flag.jam) {
      f.flag = null; f.cmdGap = CMD.gap * f.k.cmd;
      const g = f.line.find(s => !s.jam);
      if (g && f.mode === 'column' && !CFG.replay) f.orderTh = g.th;      // 再現モードでは、旗艦が沈んでも、針路表の針路を保つ（先頭艦の今の向きにしない）
           // 指示がないあいだ、先頭の艦は今の向きのまま進む
    }
  }
  // 針路の指示。together=true は一斉回頭（全艦がその場で同時に向きを変える）、false は逐次回頭（先頭が曲がった場所で順に曲がる）
  function setCourse(f, th, together) {
    const ahead = d => (a, b) => (b.x * Math.cos(d) + b.z * Math.sin(d)) - (a.x * Math.cos(d) + a.z * Math.sin(d));
    if (together) { f.mode = 'together'; f.orderTh = wrap(th); f.line.sort(ahead(f.orderTh)); }      // 新しい針路で前にいる艦から順に並べ直す
    else { if (f.mode === 'together') { f.line.sort(ahead(f.orderTh)); f.mode = 'column'; } f.orderTh = wrap(th); }
  }

  // 再現モードの道具
  const tsShips = () => divs.flatMap(f => f.ships);
  const tsName = s => TS_SHORT[s.key] || s.name;
  const tsStamp = t => { const sec = Math.floor(TS_T0 + t); return Math.floor(sec / 86400) + 27 + '日 ' + String(Math.floor(sec / 3600) % 24).padStart(2, '0') + ':' + String(Math.floor(sec / 60) % 60).padStart(2, '0'); };
  // 艦を、列と関係なく、決めた針路と速力で動かす（落伍した艦・漂う艦・場面に1隻だけの艦）
  function tsHold(s, th, v) {
    const f = s.fleet, i = f.line.indexOf(s); if (i >= 0) f.line.splice(i, 1);
    for (const g of divs) if (g !== f) { const j = g.line.indexOf(s); if (j >= 0) g.line.splice(j, 1); }
    s.out = true; s.jam = null; s.hold = { th, v };
  }
  // 画面の上の1行。新しいものを下に足し、3行まで。実時間で約8秒で消える
  function tsSay(t, text) {
    const R = CFG.replay; R.lines.push({ text: tsStamp(t) + '　' + text, left: 8 });
    if (R.lines.length > 3) R.lines.shift();
    tsDrawLines();
  }
  function tsDrawLines() {
    const el = $('tsEvent'), L = CFG.replay ? CFG.replay.lines : [];
    el.textContent = L.map(l => l.text).join('\n'); el.hidden = !L.length;
  }
  function tsFate(e) {
    const R = CFG.replay, list = (e.k || []).map(k => tsShips().find(s => s.key === k)).filter(s => s && s.alive);
    if (e.k && !list.length) return;
    for (const s of list) {
      if (e.st === undefined) continue;
      s.st = e.st;
      if (e.st === '沈没') { s.hp = 0; s.alive = false; s.jam = null; sfx('sink', s.x, s.z); }
      else if (e.st === '拿捕') tsHold(s, s.th, 0);      // 機関を止める（10:53）
      else if (e.st === '航行不能') tsHold(s, s.th, 0);
      else if (e.st === '落伍' && e.t >= hm(19, 0)) tsHold(s, Math.PI / 2, 5 * KN);      // 19時に列を出た艦は南へ（日本語版）。★速力は仮
      else if (e.st === '降伏' && e.k.length === 1) tsHold(s, s.th, 0);
    }
    R.log.push({ t: e.t, at: clock, k: list.map(s => s.key), st: e.st === undefined ? null : e.st, say: e.say || '' });
    tsSay(e.t, (list.length ? list.map(tsName).join('・') + '　' : '') + (e.say || e.st));
  }
  // 時刻を飛ばして、次の場面の位置に艦を置き直す
  function tsJump(i) {
    const R = CFG.replay, sc = TS_SCENES[i], sp = spacing(), all = tsShips(), placed = new Set();
    R.scene = i; R.real = 0; clock = sc.at; shells = []; P.n = 0; R.snap = true;
    for (const f of divs) { f.line = []; f.ahead = null; f.ai = false; f.mode = 'column'; f.flag = null; f.cmdGap = 1e9; f.turns = null; }
    for (const s of all) { s.out = false; s.outT = 0; s.slowT = 0; s.jam = null; s.hold = null; s.aimAt = null; s.sol = 0; s.turnK = 1; }
    const put = (s, x, z, th, v) => {
      s.x = x; s.z = z; s.lx = x; s.lz = z; s.th = th; s.v = v; s.w = 0; s.heel = 0;
      s.trail = []; for (let j = 60; j >= 0; j--) s.trail.push({ x: x - Math.cos(th) * j * TRAIL_STEP, z: z - Math.sin(th) * j * TRAIL_STEP, th });
    };
    for (const g of sc.g) {
      const list = (g.line || g.ships).map(k => all.find(s => s.key === k)).filter(s => s && s.alive);
      if (!list.length) continue;
      const th = (g.c - 90) * DEG, v = g.kn * KN, x = g.d * Math.sin(g.b * DEG), z = -g.d * Math.cos(g.b * DEG);
      list.forEach((s, k) => { put(s, x - Math.cos(th) * k * sp, z - Math.sin(th) * k * sp, th, v); placed.add(s); });
      if (g.line) {
        const f = list[0].fleet; f.line = list; f.orderTh = th; f.orderV = v; f.turns = (g.turns || []).slice();
        f.flag = ['mikasa', 'izumo', 'nikolai'].includes(list[0].key) ? list[0] : null; if (f.flag) f.cmdGap = 0;
      } else for (const s of list) { tsHold(s, th, v); s.turns = (g.turns || []).slice(); }
    }
    let n = 0;
    for (const s of all) if (s.alive && !placed.has(s)) {      // 日本の艦は北へ、ロシアの艦は西へ離して置く（撃ち合わない距離）
      const jp = s.navy === 'jp', k = n++;
      put(s, jp ? k * sp * 2 : -60000, jp ? -60000 : k * sp * 2, -Math.PI / 2, 9 * KN); tsHold(s, -Math.PI / 2, 9 * KN);
    }
    R.cam = sc.cam || sc.g.flatMap(g => g.line || g.ships);
    const lead = f => f.line[0] || f.ships.find(q => q.alive);
    for (const id of ['jp', 'ru']) { const f = divs.find(q => q.navy === id && q.line.length && lead(q)) || divs.find(q => q.navy === id && aliveCount(q)); if (f) fleets[id] = f; }
    const stay = view.mode === 'bridge' && view.focus ? view.focus.key : R.back;
    if (view.focus && (!view.focus.alive || !R.cam.includes(view.focus.key))) {
      const nm = tsName(view.focus), was = view.mode === 'bridge'; focusShip(null); R.back = was ? stay : null;
      if (was) { R.lines.push({ text: nm + 'のいない場面なので、上から見ます', left: 6 }); tsDrawLines(); }
    }      // 近くで見ていた艦が次の場面にいないときは、全体へ戻る（艦橋に立っていれば降り、その艦がまた出てくる場面で、艦橋へ戻す）
    else if (!view.focus && R.back && R.cam.includes(R.back)) { const q = all.find(o => o.key === R.back && o.alive); R.back = null; if (q) { focusShip(q); setViewMode('bridge'); } }
  }
  // 再現の終わり: 時間を止め、結果の欄に、両軍の沈没・拿捕・残った艦の数を出す。勝敗の文は出さない
  function tsOver() {
    const R = CFG.replay; R.over = true; running = false;
    const count = id => { const L = byNavy[id], sunk = L.filter(s => !s.alive).length, cap = L.filter(s => s.alive && s.st === '拿捕').length; return { all: L.length, sunk, cap, left: L.length - sunk - cap }; };
    R.result = { jp: count('jp'), ru: count('ru') };
    const line = (name, c) => `${name} ${c.all}隻　沈没 ${c.sunk}・拿捕 ${c.cap}・残り ${c.left}`;
    $('resultTitle').textContent = '日本海海戦（再現）';
    $('resultText').textContent = tsStamp(TS_END) + '\n' + line('日本', R.result.jp) + '\n' + line('ロシア', R.result.ru); $('resultText').hidden = false;
    R.lines = []; tsDrawLines(); $('result').hidden = false;
  }
  // 再現モード: 旗艦の針路・速力を表の時刻に切り替え、主力艦に起きたことを時刻どおりに起こし、何も起きない時間は飛ばす。画面の上の時刻も更新する
  function replayStep(dt) {
    const R = CFG.replay, real = dt / CFG.timeScale;
    R.real += real;
    if (R.lines.length) { for (const l of R.lines) l.left -= real; const n = R.lines.length; R.lines = R.lines.filter(l => l.left > 0); if (R.lines.length !== n) tsDrawLines(); }
    if (R.scene === 0) {
      for (const f of [fleets.jp, fleets.ru]) {
        const tb = TS_SCRIPT[f.navy]; let k = -1; for (let i = 0; i < tb.length; i++) if (clock >= tb[i].t) k = i;
        if (k > R.done[f.navy]) { R.done[f.navy] = k; setCourse(f, (tb[k].c - 90) * DEG, false); f.orderV = tb[k].kn * KN; }
      }
      // 14:50 にスヴォーロフが舵の故障で右へ回り続けて列を離れる（日本語版）。故障は右回り（+1）。列の指揮は、次の艦（アレクサンドル3世）が先頭になって引き継ぐ
      if (!R.jammed && clock >= hm(14, 50)) { R.jammed = true; const sv = byNavy.ru[0]; if (sv && sv.alive) jamRudder(sv, 900, 1); }      // スヴォーロフが先に沈んでいたら、故障は起こさない（別の艦に起こすと、別の艦が離脱してしまう）
      TS_EVENTS.forEach((e, i) => {
        if (R.ev[i] || clock < e.t) return; R.ev[i] = true;
        const f = divs.filter(q => q.navy === e.navy)[e.div]; if (!f) return;
        if (e.detach) { f.ahead = null; f.ai = false; f.mode = 'column'; f.orderV = TS_SCRIPT[e.navy][0].kn * KN; }
        setCourse(f, (e.c - 90) * DEG, !!e.tg);
      });
      // 資料の時刻に起こす舵の故障: 14:27 浅間が列を離れる（日本語版・英語版。修理 6分は英語版、復帰は列の後ろへ追いついたとき）、14:50 オスリャービャが右へ大きく回頭して離脱（日本語版）
      const byKey = k => tsShips().find(q => q.key === k);
      if (!R.asama && clock >= hm(14, 27)) { R.asama = true; const q = byKey('asama'); if (q && q.alive) jamRudder(q, 360, 1); }
      if (!R.osl && clock >= hm(14, 50)) { R.osl = true; const q = byKey('oslyabya'); if (q && q.alive) jamRudder(q, 900, 1); }
      // スヴォーロフは列へ戻らず、単独で北東へ向かう（日本語版）。★15:15 からの針路と速力は仮
      if (!R.svAlone && clock >= hm(15, 15)) { R.svAlone = true; const q = byKey('suvorov'); if (q && q.alive) tsHold(q, -45 * DEG, 8 * KN); }
    } else {
      for (const f of divs) while (f.turns && f.turns.length && clock >= f.turns[0][0]) { const [, c, tg] = f.turns.shift(); setCourse(f, (c - 90) * DEG, !!tg); }
      for (const s of tsShips()) while (s.hold && s.turns && s.turns.length && clock >= s.turns[0][0]) s.hold.th = (s.turns.shift()[1] - 90) * DEG;
    }
    while (R.fate < TS_FATE.length && clock >= TS_FATE[R.fate].t) tsFate(TS_FATE[R.fate++]);
    // 漂うスヴォーロフは、列から大きく後ろに残って画面の外にいる。沈没（19:20）の少し前に、画面に入る所へ置き直す（★位置は仮）
    if (R.scene === 2 && !R.svNear && clock >= hm(19, 17)) {
      R.svNear = true;
      const q = tsShips().find(s => s.key === 'suvorov'), by = tsShips().find(s => s.key === 'oryol');
      if (q && q.alive && by) { q.x = by.x + 500; q.z = by.z + 2800; q.lx = q.x; q.lz = q.z; q.trail = [{ x: q.x, z: q.z, th: q.th }]; R.cam = [...R.cam, 'suvorov']; }
    }
    if (R.scene === 7 && !R.halt && clock >= hm28(10, 53)) { R.halt = true; for (const f of divs) if (f.navy === 'jp') f.orderV = 0; }      // 10:53 砲撃中止。日本側も行き足を止める★
    // 次の場面へ。沈んでいく艦がある間（12秒）は待つ
    const sc = TS_SCENES[R.scene], sinking = tsShips().some(s => !s.alive && s.sink < 12);
    if (!R.over && clock >= sc.end && R.real >= sc.real && !sinking) { if (R.scene + 1 < TS_SCENES.length) tsJump(R.scene + 1); else tsOver(); }
    const el = document.getElementById('tsClock');
    if (el) { const t = tsStamp(Math.min(clock, TS_END)); if (el.textContent !== window.arcadeText(t)) el.textContent = window.arcadeText(t); el.hidden = false; }
  }
  // ---------- 1コマぶん進める ----------
  function sim(dt) {                    // dt はゲームの秒
    clock += dt;
    if (CFG.replay && !CFG.replay.over) replayStep(dt);
    for (const f of divs) command(f, dt);
    // 井内さんの隊が全部沈んだら、残っている味方の隊を引き継ぐ。表示の基準にする敵の隊も、残っている隊へ移す
    if (!aliveCount(fleets[ME])) { const nx = divs.find(f => f.navy === ME && aliveCount(f)); if (nx) { fleets[ME] = nx; nx.ai = false; nx.ahead = null; setSpeedButtons(Math.round(nx.orderV / KN)); } }
    if (!aliveCount(fleets[FOE])) { const nx = divs.find(f => f.navy === FOE && aliveCount(f)); if (nx) fleets[FOE] = nx; }
    for (const f of divs) {
      if (!f.ai) continue;
      f.think -= dt;
      if (f.think <= 0) { f.think = 4; if (f.cmdGap <= 0 && !(f.ahead && f.ahead.line.length)) think(f); }
    }
    for (const f of divs) {
      const lastOf = f.ahead && f.ahead.line.length ? f.ahead.line[f.ahead.line.length - 1] : null, head = f.line[0];
      if (f.apart && lastOf && head) {      // 前の隊の最後尾が、また自分より前にいれば、列に戻って後ろへ続く。まだなら、速力を落として待つ
        const fore = (lastOf.x - head.x) * Math.cos(lastOf.th) + (lastOf.z - head.z) * Math.sin(lastOf.th), col = f.ahead.mode === 'column' && !f.ahead.apart;
        if (col && fore > 0) f.apart = false; else f.orderV = col ? Math.min(f.ahead.orderV, 7 * KN) : f.ahead.orderV;
      }
      const V = Math.min(f.orderV, fleetMax(f));
      // 前の隊の後ろに1本の列で続く隊は、その最後尾の艦の跡をたどる
      const ahead = f.ahead && !f.apart && f.cmdGap <= 0 && f.ahead.line.length ? f.ahead.line[f.ahead.line.length - 1] : null;
      let prev = null;
      for (const s of f.line) {
        if (s.jam) steer(s, s.th, V, dt);                         // 固着時は、固定した舵で進む
        else if (!prev && ahead) { follow(s, ahead, dt); f.orderTh = s.th; }
        else if (f.mode === 'together' || !prev) steer(s, f.orderTh, V, dt);
        else follow(s, prev, dt);
        prev = s;
      }
      const tail = f.line[f.line.length - 1];
      for (const s of f.ships) {
        if (!s.alive) continue;
        if (s.out) {                                                          // 列を離れた艦
          if (s.hold) steer(s, s.hold.th, s.hold.v, dt);
          else if (s.jam) steer(s, s.th, V, dt);
          else if (s.outT < CMD.haul || !tail) steer(s, s.outTh + s.outSide * CMD.haulDeg * DEG, capOf(s), dt);
          else follow(s, tail, dt);
        }
        if (s.fire > 0) { s.fire -= dt; s.hp -= 0.02 * dt; if (CFG.replay) s.hp = Math.max(s.hp, hpFloor(s)); if (s.hp <= 0) { s.hp = 0; s.alive = false; sfx('sink', s.x, s.z); continue; } }
        gunnery(s, dt);
      }
    }
    if (CFG.view) {                                     // 眺めるモード: 遠くへ行きすぎたら、元の海域へ向きを変える
      for (const f of divs) { const s = leaderOf(f); if (s && hypot(s.x, s.z) > 30000 && Math.cos(Math.atan2(-s.z, -s.x) - f.orderTh) < 0.5) setCourse(f, Math.atan2(-s.z, -s.x), false); }
    } else if (!ended && !CFG.replay && (!navyAlive('jp') || !navyAlive('ru'))) finish(navyAlive(ME) > 0);
  }
  function step(dtReal) {
    if (running) {
      const total = dtReal * CFG.timeScale, n = Math.ceil(total / 1);
      for (let i = 0; i < n && running; i++) sim(total / n);
    }
    updateShells(dtReal);
    if (divs) for (const f of divs) for (const s of f.ships) dress(s, dtReal);
    updateParticles(dtReal);
  }

  // ---------- 射界の図 ----------
  // 艦のまわりに、その向きへ撃てる砲の数を帯の太さで描く。内側の濃い帯が主砲、外側の薄い帯が副砲（その艦のいちばん多い数を帯の幅いっぱいとする）。
  // 壊れた砲は数えない。細い線は、いま狙っている敵の方向。
  const ROSE_N = 120;
  const roseMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  function makeRose(s) {
    const hex = s.navy === 'jp' ? 0xffffff : 0xf2c14a, c = new THREE.Color(hex);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((ROSE_N + 1) * 12), 3).setUsage(THREE.DynamicDrawUsage));
    const col = new Float32Array((ROSE_N + 1) * 16);
    for (let i = 0; i <= ROSE_N; i++) for (let k = 0; k < 4; k++) { const o = (i * 4 + k) * 4; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; col[o + 3] = k < 2 ? 0.26 : 0.12; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
    const ix = [];
    for (let i = 0; i < ROSE_N; i++) for (const b of [0, 2]) { const a = i * 4 + b, n = a + 4; ix.push(a, a + 1, n, a + 1, n + 1, n); }
    geo.setIndex(ix);
    const mesh = new THREE.Mesh(geo, roseMat);
    mesh.frustumCulled = false; mesh.renderOrder = 2;
    const line = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)),
      new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.6 }));
    line.frustumCulled = false; line.renderOrder = 3;
    s.group.add(mesh, line);
    // 射程の線（先頭艦だけに出す）。実線の円が主砲、破線の円が副砲。距離は実寸で、艦の大きさの倍率は掛けない
    const rings = [[s.rangeMain, '主砲', false], [s.rangeSec, '副砲', true]].map(([R, label, dashed]) => {
      const pts = new Float32Array(181 * 3);
      for (let i = 0; i <= 180; i++) { const a = i / 180 * 2 * Math.PI; pts[i * 3] = Math.cos(a) * R; pts[i * 3 + 1] = 1.5; pts[i * 3 + 2] = Math.sin(a) * R; }
      const opt = { color: hex, transparent: true, opacity: 0.42, depthTest: false };
      const ln = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pts, 3)),
        dashed ? new THREE.LineDashedMaterial({ ...opt, dashSize: 150, gapSize: 110 }) : new THREE.LineBasicMaterial(opt));
      if (dashed) ln.computeLineDistances();
      ln.frustumCulled = false; ln.renderOrder = 3; ln.visible = false;
      s.group.add(ln);
      const el = document.createElement('div');
      el.className = 'tag ring ' + s.navy; el.textContent = `${label} ${R.toLocaleString('en-US')} m`; el.style.display = 'none';
      $('tags').appendChild(el);
      return { line: ln, el, R };
    });
    return { mesh, line, rings, t: 9, ls: 0 };
  }
  // 艦首から測った向き phi へ、いま撃てる砲の数
  function bearing(s, phi) {
    let main = 0, sec = 0;
    for (const tu of s.turrets) if (tu.alive && turretBears(tu, phi)) { if (tu.main) main += tu.barrels; else sec += tu.barrels; }
    for (const g of s.guns) if (g.alive && gunBears(g, phi)) sec++;
    return { main, sec };
  }
  function drawRose(s, dt) {
    const show = running && !CFG.view && !view.focus && s.alive && (CFG.arcs === 'all' || (CFG.arcs === 'lead' && s === leaderOf(s.fleet)));
    if (!show) { if (s.rose) { s.rose.mesh.visible = s.rose.line.visible = false; for (const rg of s.rose.rings) rg.line.visible = false; } return; }
    const r = s.rose || (s.rose = makeRose(s));
    const lead = s === leaderOf(s.fleet);
    for (const rg of r.rings) rg.line.visible = lead && (s.fleet === fleets.jp || s.fleet === fleets.ru);
    const LS = s.model.length * CFG.shipScale, R0 = 0.6 * LS, W1 = 0.3 * LS, W2 = 0.45 * LS;
    r.mesh.visible = true; r.t += dt;
    if (r.t > 0.4 || r.ls !== LS) {         // 砲が壊れたときや、艦の大きさを変えたときに描き直す
      r.t = 0; r.ls = LS;
      const p = r.mesh.geometry.attributes.position.array;
      for (let i = 0; i <= ROSE_N; i++) {
        const phi = -Math.PI + (i / ROSE_N) * 2 * Math.PI + 1e-4, c = Math.cos(phi), sn = Math.sin(phi), n = bearing(s, phi);
        const R1 = R0 + (n.main / s.maxMain) * W1, R2 = R1 + (n.sec / s.maxSec) * W2, rs = [R0, R1, R1, R2];
        for (let k = 0; k < 4; k++) { const o = (i * 4 + k) * 3; p[o] = c * rs[k]; p[o + 1] = 1.2; p[o + 2] = sn * rs[k]; }
      }
      r.mesh.geometry.attributes.position.needsUpdate = true;
    }
    r.line.visible = !!s.target;
    if (s.target) {
      const lp = r.line.geometry.attributes.position.array, c = Math.cos(s.beta), sn = Math.sin(s.beta), Ra = 0.9 * R0, Rb = R0 + W1 + W2 + 0.06 * LS;
      lp[0] = c * Ra; lp[1] = 1.5; lp[2] = sn * Ra; lp[3] = c * Rb; lp[4] = 1.5; lp[5] = sn * Rb;
      r.line.geometry.attributes.position.needsUpdate = true;
    }
  }

  // ---------- 見た目の更新 ----------
  // 航跡の泡のメッシュの頂点を、いまの艦の位置と航跡の記録から埋める。
  //   sf（速さの効き）: 14ノットで1、速いほど強く、遅いと弱い（0.5乗でなく1.5乗。波の高さは速さの二乗に近く増えるため。係数は見た目で決めた仮の値）
  //   tau（回頭の度合い -1〜1。＋が右への回頭）: 回頭の外側（右へ回るなら左舷）の泡を強く広く、内側を弱くする。艦尾は、航跡の記録に艦の向きも入れてあるので、回頭中は艦尾の外れた軌跡から泡が出る。
  function fillFoam(s, rich, tau) {
    const g = s.wake.geometry, P = g.attributes.position.array, F = g.attributes.aF.array, G = g.attributes.aG.array, S = CFG.shipScale;
    const Lv = s.model.length * S, hw = s.model.beam * S * 0.5, ct = Math.cos(s.th), st = Math.sin(s.th), v = s.v, Y = 0.6;
    const sf = clamp(Math.pow(v / (14 * KN), 1.5), 0, 1.4);
    const sB = clamp(v / (14 * KN), 0, 1.3);      // 艦首の波頭と艦尾の帯の強さの効き（速さに比例。10ノットで0.71。sf だと10ノットで0.6になり、波頭がほとんど見えなかった。仮の値）
    const hK = smooth(6 * KN, 15 * KN, v) * clamp(v / (15 * KN), 1, 1.25);      // 艦首の盛り上がりの速さの効き（10ノットで0.42、15ノットで1）
    let vi = 0;
    const put = (x, z, kind, u, d, amp, W, y = Y) => { P[vi * 3] = x; P[vi * 3 + 1] = y; P[vi * 3 + 2] = z; F[vi * 4] = kind; F[vi * 4 + 1] = u; F[vi * 4 + 2] = d; F[vi * 4 + 3] = amp; G[vi * 2] = W; G[vi * 2 + 1] = v; vi++; };
    if (sf < 0.02) { g.setDrawRange(0, 0); return; }
    // 舷側の帯: 水線での艦首（船体が水を切る点）から艦尾まで。艦首では左右の帯が1点に集まり、そこから舷側に沿ってV字に開く。
    // 帯の内側の縁は、その位置の水線の半幅（船体の水面での外板）に置く。艦首のすぐ後ろでいちばん盛り上がり、後ろへ弱くなる。艦首の点では幅も強さも0（四角く切れない）
    // 前は、全長の端より前（全長の56%前）から始めていて、水線での艦首より前の海面に、左右2本の白い帯が突き出ていた
    const wl = waterline(s.model);
    for (const side of [-1, 1]) {
      const outer = -side * tau;                                // 回頭の外側なら＋
      for (let r = 0; r < HR; r++) {
        // 行は艦首の近くに詰めて並べる（艦首の点から、0.6m、2.3m、5m…と開く。三笠の場合）
        const q = r / (HR - 1), xm = wl.bow - (wl.bow - wl.stern) * q * q, fa = xm / s.model.length, dB = (wl.bow - xm) / s.model.length;     // dB: 水線での艦首から後ろへの距離（全長を1として）
        const wf = wl.half(xm) * S;
        const bowK = Math.exp(-(((dB - 0.05) / 0.07) ** 2)), open = Math.min(1, dB / 0.03), rise = smooth(0, 0.025, dB);
        const ext = hw * sf * (0.12 + 0.75 * bowK) * (1 + 0.9 * outer) * open, amp = sf * (0.3 + 0.7 * Math.exp(-dB * 4)) * (1 + 0.8 * outer) * rise;
        const cx = s.x + ct * fa * Lv, cz = s.z + st * fa * Lv, nx = -st, nz = ct;
        // 艦首の盛り上がり（艦首波の始まり）: 舷側側の頂点を持ち上げ、外へ低くする。艦首のすぐ後ろ（全長の約3%）で最も高く、全長の約0.17倍後ろで海面に戻る。
        //   高さは15ノットで舷側の所で1.5m、10ノットで約0.6m、6ノット以下で0。回頭の外側は高く、内側は低い（高さ・効きは見た目で決めた仮の値）
        const tW = performance.now() / 1000, jit = 1 + 0.22 * Math.sin(xm * 0.9 + tW * 2.3 + side) + 0.12 * Math.sin(xm * 2.3 - tW * 3.7);      // 縁の高さのゆらぎ（行ごとに、場所と時刻でゆっくり変わる。仮の値）
        const hB = BOW_H * S * hK * (1 + 0.6 * outer) * smooth(0, 0.012, dB) * (1 - smooth(0.03, 0.17, dB)) * jit;
        for (let c = 0; c < HC; c++) { const u = c / (HC - 1), o = side * (wf + u * ext); put(cx + nx * o, cz + nz * o, 1, u, hB / S, Math.min(1.3, amp), 0, Y + hB * Math.pow(1 - u, 1.6)); }
      }
    }
    // 艦尾から後ろ: 航跡の記録（艦尾の通った跡）をたどる。後ろへ行くほど広がって薄れる
    const tr = s.trail, n = tr.length, Lh = Lv * 0.46, pts = [[s.x - ct * Lh, s.z - st * Lh, s.th]];
    for (let j = 0; j < Math.max(WR, KR * KSTEP / WSTEP) + 1; j++) { const q = tr[Math.max(0, n - 1 - j * WSTEP)]; pts.push([q.x - Math.cos(q.th) * Lh, q.z - Math.sin(q.th) * Lh, q.th]); }
    const ds = [0]; for (let j = 1; j < pts.length; j++) ds.push(ds[j - 1] + hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
    const dir = j => { const a = pts[Math.max(0, j - 1)], b = pts[Math.min(pts.length - 1, j + 1)], dx = a[0] - b[0], dz = a[1] - b[1], l = hypot(dx, dz) || 1; return [dx / l, dz / l]; };
    for (let r = 0; r < WR; r++) {
      // 帯の半幅 W: 艦尾で艦の半幅の1.25倍、全長1つ分後ろで約2.9倍、最大4倍（すぐ後ろから広がる。仮の値）。速さに依らない（遅くても幅が分かるように）。強さは速さにほぼ比例し、速いほど長く残る
      // 前は、半幅が全長1つ分後ろで1.5倍にしか広がらず（最大3倍）、強さは sf（10ノットで0.6）に比例して、帯が細く一定の幅の板に見えた
      const d = ds[r], [hx, hz] = dir(r), nx = -hz, nz = hx, W = Math.min(4 * hw, hw * (1.25 + 1.3 * Math.sqrt(d / Lv) + 0.3 * d / Lv)) * (1 + 0.5 * Math.abs(tau) * Math.exp(-d / Lv));
      const amp = Math.min(1.3, 1.3 * sB * Math.exp(-d / ((0.6 + 0.8 * sB) * Lv)) * (1 - smooth(0.85, 1, r / (WR - 1))));
      for (let c = 0; c < WC; c++) { const u = -1 + (2 * c) / (WC - 1), outer = -Math.sign(u) * tau, k = 1 + 0.5 * outer * Math.exp(-d / (1.5 * Lv)); put(pts[r][0] + nx * u * W * (u * outer > 0 ? 1 : 1), pts[r][1] + nz * u * W, 0, u, d, amp * k, W); }
    }
    // 艦首のV字の波頭（種類 2）: 水線での艦首の1点から、左右の斜め後ろへ開いて、艦の後ろまで尾を引く白い筋。全艦に出す（ケルビン波の模様は近くの艦だけ）。
    //   筋の中心の横の位置 = その位置までの水線の半幅の最大値 + BOW_TAN × 艦首からの距離 d。艦首より前には出さない（d≥0 の行だけ）。艦首のすぐ後ろで最も白く、後ろへ行くほど幅が広がって薄れる。
    //   艦尾より後ろは、航跡の記録（pts）をたどる。回頭の外側は強く広く開き、内側は弱い
    {
      const dShip = wl.bow * S + Lh, Lb = BOW_LEN * Lv;
      for (const side of [-1, 1]) {
        const outer = -side * tau;
        let wmax = 0, j = 1;
        for (let r = 0; r < BR; r++) {
          const q = r / (BR - 1), d = Lb * Math.pow(q, 1.6);
          let x, z, hx = ct, hz = st;
          if (d <= dShip) { x = s.x + ct * (wl.bow * S - d); z = s.z + st * (wl.bow * S - d); const xm = wl.bow - d / S; if (xm >= wl.stern) wmax = Math.max(wmax, wl.half(xm) * S); }
          else {
            const dd = d - dShip; while (j < pts.length - 1 && ds[j] < dd) j++;
            const t = clamp((dd - ds[j - 1]) / Math.max(1e-6, ds[j] - ds[j - 1]), 0, 1), a = pts[j - 1], b = pts[j];
            x = a[0] + (b[0] - a[0]) * t; z = a[1] + (b[1] - a[1]) * t; const dv = dir(j), w = smooth(dShip, dShip + 0.8 * Lv, d), ex = ct + (dv[0] - ct) * w, ez = st + (dv[1] - st) * w, el = hypot(ex, ez) || 1; hx = ex / el; hz = ez / el;      // 艦の進む向き。艦尾の点を過ぎてから全長の0.8倍かけて、艦の向きから航跡の記録の向きへなめらかに移す（すぐ切り替えると、回頭中に波頭が折れ曲がった）
          }
          const nx = -hz * side, nz = hx * side, o = wmax + BOW_TAN * d * (1 + 0.35 * outer), bw = Math.min(1.6 * hw, hw * (0.28 + 0.55 * Math.sqrt(d / Lv)));      // 波頭の半幅: 艦首の近くで半幅の0.3倍、全長1つ分後ろで約1倍、最大1.6倍（前は0.1倍から0.4倍で、幅が一定の細い線に見えた。仮の値）
          const amp = Math.min(1.3, 1.35 * sB * (1 + 0.5 * outer)) * smooth(0, 0.03 * Lv, d) * Math.exp(-d / (1.1 * Lv)) * (1 - smooth(0.75, 1, q));
          for (let c = 0; c < BC; c++) { const u = -1 + (2 * c) / (BC - 1), w = o + u * bw; put(x + nx * w, z + nz * w, 2, u, d, amp, bw); }
        }
      }
    }
    let nDraw = g.userData.nWake;
    if (rich && sf > 0.15) {
      // ケルビン波: 船首を原点に、航跡の記録の上に広がる扇形。端の列は、艦からの距離 d の 0.396 倍（ρ=0.3536 の1.12倍）だけ横に出る
      for (let r = 0; r < KR; r++) {
        let x, z, d, hx, hz;
        // 扇の原点は、水線での艦首（舷側の帯と同じ点）。原点では d=0 なので、扇の幅も0（先が点になる）。後ろの行の d は、艦首から艦尾の点（Lh）までの距離を足して測る
        if (r === 0) { x = s.x + ct * wl.bow * S; z = s.z + st * wl.bow * S; d = 0; hx = ct; hz = st; } else { const j = Math.round(((r - 1) * KSTEP) / WSTEP) + 1; x = pts[j][0]; z = pts[j][1]; d = ds[j] + wl.bow * S + Lh; [hx, hz] = dir(j); }
        const amp = Math.min(1.2, sf * 1.1 / Math.sqrt(1 + d / Lv)) * (1 - smooth(0.7, 1, r / (KR - 1))), nx = -hz, nz = hx;
        // 回頭で航跡が曲がっているとき、内側へ出る扇の幅が旋回の半径を超えると折り返すので、半径の0.8倍までに抑える（半径は、隣の行との向きの違いと距離から）
        const j0 = r === 0 ? 0 : Math.round(((r - 1) * KSTEP) / WSTEP) + 1, j1 = Math.min(pts.length - 1, j0 + 2), dth = Math.abs(wrap(pts[j1][2] - pts[j0][2])), Rt = dth > 1e-4 ? (ds[j1] - ds[j0]) / dth : Infinity;
        const sgn = wrap(pts[j0][2] - pts[j1][2]) > 0 ? 1 : -1;      // 右へ曲がっている記録なら、内側は＋の側
        for (let c = 0; c < KC; c++) { const u = -1 + (2 * c) / (KC - 1); let o = u * 0.396 * d; const outer = -Math.sign(u) * tau; if (o * sgn > 0 && Math.abs(o) > 0.8 * Rt) o = sgn * 0.8 * Rt; put(x + nx * o, z + nz * o, 3, u, d, amp * (1 + 0.5 * outer), 0, 0.5); }
      }
      nDraw = g.userData.nAll;
    } else vi += FOAM_V.kel;
    g.setDrawRange(0, nDraw);
    g.attributes.position.needsUpdate = g.attributes.aF.needsUpdate = g.attributes.aG.needsUpdate = true;
  }
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  // 艦を眺めるモードの「砲を動かす」: 敵がいないので、見本の動きをさせる。主砲塔は射界の中を左右に回り、仰角を最小から最大まで上下させ、数秒おきに撃つ（撃つ瞬間は反動と砲火だけで、弾は出ない）。
  // 砲郭の副砲は、自分の射界の中で左右に振る。砲ごとに位相をずらして、揃って動かないようにする。時間は実時間（秒）で、周期は見た目で決めた仮の値
  function demoGuns(s, dt) {
    const previous = s.demoT || 0;
    s.demoT = previous + dt;
    const beat = (period, offset) => Math.floor((previous + offset) / period) !== Math.floor((s.demoT + offset) / period);
    const together = CFG.demoFire === 'salvo';
    const T = s.demoT, S = CFG.shipScale, ct = Math.cos(s.th), st = Math.sin(s.th);
    const shot = (w, isGun, n, big) => {
      w.recT = 0;
      for (let k = 0; k < n; k++) {
        const m = tilted(s, muzzle(w, isGun, k)), x0 = s.x + S * (m.x * ct - m.z * st), z0 = s.z + S * (m.x * st + m.z * ct), y0 = m.y * S, ph = mountYaw(w, isGun) + s.th, sz = big ? (20 + ((w.pow ?? 1) - 0.3) / 0.7 * 10) / 30 : 0.5;      // 本体の fire と同じ口径の倍率（30cm=1、15cm=0.5）
        gunSmoke(x0, y0, z0, ph, w.el, sz);
      }
      sfx(big ? 'main' : 'sec', s.x, s.z, big ? 0.9 : 0.6, (big ? (20 + ((w.pow ?? 1) - 0.3) / 0.7 * 10) : 15));
    };
    s.turrets.forEach((tu, i) => {
      if (!tu.alive) return;
      const ph = T * 0.5 + i * 1.7, u = 0.5 - 0.5 * Math.cos(T * 0.35 + i * 1.1);                 // u: 0〜1 を行き来する（近い敵から遠い敵まで）
      tu.a = Math.sin(ph) * tu.arc * 0.7; tu.el = elevFor(tu.maxEl, u * tu.range, tu.range);
      if (beat(tu.main ? 6 : 3.5, together ? 0 : i * 1.3)) shot(tu, false, tu.barrels, tu.main);
    });
    s.guns.forEach((g, i) => {
      if (!g.alive) return;
      const mid = (g.a0 + g.a1) / 2, half = (g.a1 - g.a0) / 2, u = 0.5 - 0.5 * Math.cos(T * 0.5 + i * 0.9);
      g.aim = g.side * (mid + Math.sin(T * 0.45 + i * 1.3) * half * 0.75); g.el = elevFor(g.maxEl, u * g.range, g.range);
      if (beat(together ? 3.5 : 2.5, together ? 0 : i * 0.7)) shot(g, true, 1, false);
    });
  }
  // 艦が海面に落とす影（簡単な方法）: 艦の全長×幅の楕円を、太陽と反対側へ、太陽の高さが低いほど遠くへずらして置く（影は太陽が低いほど長く伸びる）。
  // 縁をやわらかくした板（blobMatSoft）を海面のすぐ上に重ねるだけで、海のシェーダー（seaMat）そのものは触らない。shadowOn が切のときは出さない
  function placeShadowBlob(s, S, sinkK) {
    const b = s.shadowBlob;
    if (!shadowOn || sinkK > 0.5) { b.visible = false; return; }
    const sv = AIRU.uSun.value, sunEl = Math.max(sv.y, 0.04);
    const L = s.model.length * S, W = s.model.beam * S;
    const stretch = clamp(0.6 / sunEl, 1, 3.2);      // 太陽が低いほど影を長く
    const ox = -sv.x / sunEl * L * 0.18 * stretch, oz = -sv.z / sunEl * L * 0.18 * stretch;      // 太陽と反対側へ押し出す量
    b.position.set(s.x + ox, 0.06, s.z + oz);
    b.rotation.y = -s.th;
    b.scale.set(L * 0.56 * stretch, W * 0.62, 1);      // blobGeo は X=艦の前後、Y(回転後はZ)=艦の幅
    b.material.uniforms.uOp.value = 0.30 * (1 - sinkK * 2);
    b.visible = true;
  }
  // 煙突頂部の暗い円板に内接する粒の幅。頂点は三角形の扇の中心、縁、縁の順。
  const mouthWidths = new WeakMap(), mouthV = new THREE.Vector3();
  function mouthW(model, fn) {
    if (mouthWidths.has(fn)) return mouthWidths.get(fn);
    const { pos, role } = model.parts.static, hole = model.roles.indexOf('hole');
    let rx = 0, rz = 0;
    for (let t = 0; t < role.length; t++) {
      const i = t * 9;
      if (role[t] !== hole || Math.abs(pos[i] - fn.x) > 0.02 || Math.abs(pos[i + 2] - fn.z) > 0.02 || Math.abs(pos[i + 1] - fn.y) > 0.1) continue;
      rx = Math.max(rx, Math.abs(pos[i + 3] - fn.x), Math.abs(pos[i + 6] - fn.x));
      rz = Math.max(rz, Math.abs(pos[i + 5] - fn.z), Math.abs(pos[i + 8] - fn.z));
    }
    const width = 2 * Math.min(rx, rz) || model.beam * 0.12;
    mouthWidths.set(fn, width);
    return width;
  }
  const mouthAt = (s, fn) => s.root.localToWorld(mouthV.set(fn.x, fn.y + 0.03, fn.z));
  function dress(s, dt) {
    const S = CFG.shipScale;
    if (!s.alive) {
      s.sink += dt;
      if (s.sink > 18) { s.group.visible = false; s.wake.visible = false; s.shadowBlob.visible = false; return; }
      if (Math.random() < 0.5) emit(s.x + rand(-30, 30) * S, 6 * S, s.z + rand(-30, 30) * S, rand(-3, 3) * S, rand(5, 12) * S, rand(-3, 3) * S, rand(2, 4), 20 * S, 80 * S, 0.14, 0.13, 0.13, 0.65);
    }
    const k = Math.min(1, s.sink / 12);
    // うねりに乗る: 艦首・艦尾・両舷の4点の水面の高さから、上下と縦揺れ・横揺れを決める。艦は重いので、水面の動きの一部だけが約0.5秒遅れて伝わる（割合と遅れは仮の値）
    const Lw = s.model.length * S * 0.36, Bw = s.model.beam * S * 0.5, cw = Math.cos(s.th), sw = Math.sin(s.th);
    const hf = swellAt(s.x + cw * Lw, s.z + sw * Lw), ha = swellAt(s.x - cw * Lw, s.z - sw * Lw), hs = swellAt(s.x - sw * Bw, s.z + cw * Bw), hp = swellAt(s.x + sw * Bw, s.z - cw * Bw), ease = 1 - Math.exp(-dt * 2.2);
    s.heave += (((hf + ha) * 0.16 + (hs + hp) * 0.34) * 0.85 - s.heave) * ease; s.pitchW += (Math.atan2(hf - ha, 2 * Lw) * 0.62 - s.pitchW) * ease; s.rollW += (Math.atan2(hs - hp, 2 * Bw) * 0.3 - s.rollW) * ease;
    s.group.position.set(s.x, s.heave * (1 - k) - k * k * 16 * S, s.z);
    s.group.rotation.y = -s.th;
    placeShadowBlob(s, S, k);
    // 回頭の度合い tau（-1〜1、＋が右への回頭）。回頭すると、艦は旋回の外側へ傾く。傾き = 5 × v·ω/g（v·ω/g は遠心力と重力の比で、18ノット・毎秒1.3°で約1.2°。5倍は、
    // 戦艦が舵いっぱいで傾く数度の見た目に合わせた仮の値）。向きの変わる速さに遅れて、約0.7秒（実時間）で追いつく
    const tau = clamp((s.w || 0) / (1.3 * DEG), -1, 1);
    s.heel += (-5 * (s.v * (s.w || 0)) / 9.81 - s.heel) * (1 - Math.exp(-dt * 1.5));
    s.tilt.rotation.x = Math.sin(performance.now() / 900 + s.phase) * 0.006 + k * 65 * DEG + s.heel - s.rollW;      // 横揺れ（と回頭の傾き）
    s.tilt.rotation.z = Math.sin(performance.now() / 1300 + s.phase * 1.7) * 0.002 + s.pitchW * (1 - k);                // 縦揺れ
    if (CFG.demoGuns && CFG.view && s === view.focus && s.alive) demoGuns(s, dt);
    for (const tu of s.turrets) { tu.mesh.rotation.y = -mountYaw(tu, false); tu.pivot.rotation.z = tu.el; tu.recT += dt; tu.bar.position.x = -tu.recAmp * recoilK(tu.recT); }
    for (const g of s.guns) { g.mesh.rotation.y = -mountYaw(g, true); g.mesh.rotation.z = g.el; g.recT += dt; g.bar.position.x = -g.recAmp * recoilK(g.recT); }
    // 旗は、艦の上で感じる風（風 − 艦の進む速さ。煙が流れる向きと同じ）の向きへなびき、少しはためく。止まっている艦では風下へなびく。
    //   旗の板は艦の後ろ（-x）へ伸びる形なので、艦から見た風の向き rel に向けるには、回す角を π − rel にする
    if (s.flagMeshes.length) {
      const ax = WIND.ux * WIND_V - Math.cos(s.th) * s.v, az = WIND.uz * WIND_V - Math.sin(s.th) * s.v, rel = Math.atan2(az, ax) - s.th, base = Math.PI - rel;
      for (let i = 0; i < s.flagMeshes.length; i++) s.flagMeshes[i].rotation.y = base + Math.sin(performance.now() / 420 + i * 2) * 0.16;
    }
    drawRose(s, dt);

    // 煙突の煙（進んだ距離に応じて出す）。石炭を焚く艦なので、資料の写真（ref/photos/asahi.jpg）に合わせて、速いほど濃く・多く・後ろへ長く残るようにした。
    // 速さの効き kSm（0〜1、18ノットで1）: 粒の数・大きさ・濃さ・寿命をこれで上げる。艦が進んだ跡（航跡と同じしくみ）に置くので、自然に艦の後ろへ長い帯になる。
    // 根元は濃い黒、先へ行くほど薄い灰色に広がる（c2＝終了色）。寿命は、艦の全長の3〜5倍（実寸、速いほど長い側）を帯として残す距離 ÷ 艦の速さから決めた（仮の値。粒の数が増えすぎないよう、発生間隔も緩めた）
    const moved = hypot(s.x - s.lx, s.z - s.lz); s.lx = s.x; s.lz = s.z;
    const kSm = clamp(s.v / (18 * KN), 0.25, 1.4);
    const smokeLife = (s.model.length * (3 + 2 * clamp((kSm - 0.25) / 1.15, 0, 1))) / Math.max(s.v, 2 * KN);
    s.puffD += moved + dt * 30 * Math.max(1, CFG.timeScale);      // 止まっていても出す分も、ゲームの時間で数える
    // 根元の柱: 煙突の口から、口の太さで濃い煙を短い間隔で出す（帯の粒は間をあけて出すので、それだけでは口から上がる所が途切れて見えた）。
    // 帯の粒と同じ動き（艦の速さを持って真上へ上がり、勢いが割合で減る）で、上がるにつれて太く薄くなり、勢いが消えるころ（SMOKE_COL / k1 秒）に消えて、帯へ引き継ぐ。
    // 出す間隔も k1 に合わせるので、1本の煙突の柱の粒の数は時間の速さによらず約 SMOKE_COL / SMOKE_COL_DT 個。太さ（全幅の0.2倍）と間隔は見た目で決めた仮の値
    if (s.alive) {
      const ts = CFG.timeScale, k1 = Math.max(1, ts) / SMOKE_TAU, iv = SMOKE_COL_DT / k1;
      s.colT = (s.colT || 0) + dt;
      // 1コマが長いとき（重いとき・時間の速さが大きいとき）は、たまった分を1コマで何粒か出す。出たはずの時刻からの遅れ（age）の分だけ上へずらして置き、柱が玉の列のように途切れないようにする（多くても8粒）
      if (s.colT >= 9 * iv) {
        const skipped = Math.floor(s.colT / iv) - 8;
        SMOKE_STAT.drop += skipped;
        s.colT -= skipped * iv;
      }
      for (let nPuff = 0; s.colT >= iv && nPuff < 8; nPuff++) {
        s.colT -= iv; const age = s.colT; SMOKE_STAT.puff++;
        const ct = Math.cos(s.th), st = Math.sin(s.th), kS = clamp(s.v / (18 * KN), 0.25, 1.4);
        for (const fn of s.model.funnels) {
          const rise = Math.max(8 * S, (mastTop(s.model) * 1.08 - fn.y) * S) * (1.2 - 0.45 * clamp(kS, 0, 1)), vs = s.v * ts, buoy = 0.12 * S * Math.max(1, ts), dk = rand(0.03, 0.05);
          const vy = rise * k1 * rand(0.92, 1.05), d0 = mouthW(s.model, fn) * S, m = mouthAt(s, fn);      // d0: 煙突の口の実際の太さ。m: 艦の傾きも入れた口の位置
          // 発生直後は開口の内側に収め、上がってから広げる。粒はカメラに正対するので半径ぶんの下端も考慮する。
          emit(m.x - ct * vs * age, m.y + d0 * 0.08, m.z - st * vs * age, ct * vs, vy, st * vs, SMOKE_COL / k1 * rand(0.9, 1.1), d0 * 0.72, s.model.beam * 0.62 * S,
            dk, dk, dk + 0.01, 0.85, -buoy * k1, [0.22, 0.22, 0.24], k1, 0.12 * iv, 0, 0, age);
        }
      }
    }
    // 帯の粒は、1回に1粒ずつ、前の 1/(1+1.6×kSm) の間隔で出す（前は1〜3粒を同じ所にまとめて出していて、粒の数は同じでも、塊と塊の間があいた。間をあけないために帯を太くしていた）
    // 時間を速めると1コマで進む分（puffD）が間隔を超え、前は1コマに1粒だけ出して残りを捨てていた（40倍で帯の粒の約3割、20倍で約1.5割が出ていなかった。__fleet.smokeCol の band・bandLost）。
    // 1コマに間隔の数だけ（多くても8粒）出し、余りは次のコマへ持ち越す。同じコマに出す粒は、出たはずの時刻からの遅れの分だけ上へずらして置く（根元の柱と同じやり方）
    const bandIv = 22 * S / Math.sqrt(kSm) / (1 + 1.6 * kSm), bandRate = (moved + dt * 30 * Math.max(1, CFG.timeScale)) / Math.max(dt, 1e-4);
    const nBand = s.alive ? Math.min(8, Math.floor(s.puffD / bandIv)) : 0;
    if (nBand > 0) {
      SMOKE_STAT.band += nBand; s.puffD -= nBand * bandIv; if (s.puffD > bandIv) { SMOKE_STAT.bandLost += Math.floor(s.puffD / bandIv); s.puffD %= bandIv; }
      const ct = Math.cos(s.th), st = Math.sin(s.th);
      for (const fn of s.model.funnels) {
        const m = mouthAt(s, fn), d0 = mouthW(s.model, fn) * S;
        for (let k = 0; k < nBand; k++) {
          const age = (s.puffD + k * bandIv) / bandRate;      // この粒が出たはずの時刻から今までの実時間（1コマ1粒のときは、ほぼ0）
          // 煙突を出た直後は、艦と一緒に進みながら真上へ勢いよく上がる（出た粒に艦の速さを横の初速として持たせる）。その勢いは空気の抵抗で割合で減り（指数的な減衰、時定数 SMOKE_TAU 秒＝ゲームの時間）、
          // 上がる高さはマストの頭を少し越えたあたりで頭打ちになる。そこから先は空気の中にほぼ止まって残り、艦が進むので、艦から見ると後ろへ水平にたなびく。
          // 速いほど早く後ろへ倒れ（艦との速さの差が大きい）、上がる高さも低めにする。止まっているときは真上へ高く上がる。時定数と高さは見た目で決めた仮の値
          const dark = rand(0.03, 0.07), ts = CFG.timeScale, k1 = Math.max(1, ts) / SMOKE_TAU;      // k1: 実時間あたりの抵抗の強さ（ゲームの時間で時定数 SMOKE_TAU）
          const rise = Math.max(8 * S, (mastTop(s.model) * 1.08 - fn.y) * S) * (1.2 - 0.45 * clamp(kSm, 0, 1)) * rand(0.85, 1.1), vy0 = rise * k1;
          const vs = s.v * ts * rand(0.95, 1), side = rand(-0.6, 0.6) * S * k1, buoy = 0.12 * S * Math.max(1, ts);      // buoy: 勢いが消えた後もごくゆっくり上がり続ける速さ（ゲームの時間で 0.12m/秒、仮の値）。止まっているときに柱になる
          // 寿命 smokeLife はゲームの時間なので実時間に直す（時間20倍では20倍長く残り、粒が上限に近づいて新しい帯が出なくなっていた）。後ろの太さは26+30k から 30+35k へ、風で粒の間が開いて薄く見える分だけ濃さを 0.16+0.18k から 0.19+0.19k へ（後ろほど広がる。仮の値）
          const fy = m.y + d0 * 0.08;
          emit(m.x - ct * vs * age, fy, m.z - st * vs * age, ct * vs - st * side, vy0, st * vs + ct * side,
            smokeLife * rand(0.85, 1.15) / Math.max(1, ts), d0 * 0.72, (30 + 35 * kSm) * S, dark, dark, dark + 0.01, 0.19 + 0.19 * kSm, -buoy * k1, [0.46, 0.47, 0.49], k1, SMOKE_COL / k1, 0, 0, age);      // 帯の粒は、根元の柱（下）が薄れるころに濃くなる      // 下向きの加速を負にして上向きの浮力にする。抵抗と釣り合って、上がる速さは buoy に落ち着く
        }
      }
      if (s.fire > 0) { const [lt, vk] = smokeTs(rand(0.5, 1)); emit(s.x + rand(-25, 25) * S * ct, 9 * S, s.z + rand(-25, 25) * S * st, 0, rand(5, 9) * S * vk, 0, lt, 14 * S, 30 * S, 1, 0.55, 0.15, 0.9); }
      if (hpPct(s) < 60) { const [lt, vk] = smokeTs(rand(3, 5)); emit(s.x + rand(-30, 30) * S * ct, 9 * S, s.z + rand(-30, 30) * S * st, 0, rand(4, 8) * S * vk, 0, lt, 14 * S, 70 * S, 0.12, 0.12, 0.12, 0.55); }
    }

    // 船首が切り分ける波・舷側に沿って流れる泡・艦尾の推進器がかき回す泡（進んでいるあいだ出す。泡は、艦の多い戦いでは近くで見ている艦だけ）
    const rich0 = view.focus === s || (byNavy.jp ? byNavy.jp.length : 0) + (byNavy.ru ? byNavy.ru.length : 0) <= 10;
    s.bowT += dt;
    if (s.alive && s.v > 3 * KN && s.bowT > 0.04) {
      s.bowT = rand(-0.03, 0.01);      // 出す間隔もばらつかせる（0.03〜0.07秒）
      const ct = Math.cos(s.th), st = Math.sin(s.th), L = s.model.length * S, kv = clamp(s.v / (15 * KN), 0.3, 1.3), vs = s.v * CFG.timeScale * 0.55;
      const at = (fa, off) => [s.x + ct * L * fa - st * off, s.z + st * L * fa + ct * off];
      const rich = rich0, hwS = s.model.beam * S * 0.5;
      for (const side of [-1, 1]) {
        const outer = -side * tau;      // 回頭の外側なら＋。船首の波は外側が高く、内側は低い
        // しぶきは、小さな縁のはっきりした滴を、外へ斜め上に飛ばし、重力ですぐ落とす（寿命0.4〜0.7秒）。10ノットではほとんど出さず、15ノットで高さ2〜3m。白さの主役は水面の波頭（fillFoam の種類 2）。
        //   前は、大きさ3→10mへ太るぼやけた粒を高く長く（0.7〜1.2秒）出していて、煙に見えた。kb、粒の数・大きさ・速さは見た目で決めた仮の値
        const kb = clamp((s.v - 10 * KN) / (5 * KN), 0, 1.4) * (1 + 0.8 * Math.max(0, outer));
        // 玉の列（数珠）に見えないように、1回に出す数・位置・大きさ・濃さ・飛ぶ向きをばらつかせる（小さい粒が多く、大きい粒はまれ）
        if (kb > 0.03) for (let k = 0, nk = Math.floor(rand(0, rich ? 6 : 3)); k < nk; k++) {
          if (Math.random() > Math.min(1, kb)) continue;
          // 出す位置は、水線での艦首（舷側の泡の帯と同じ点）のすぐ後ろ。横の位置は、その位置の水線の半幅のすぐ外。前は全長の端の近く（48.5%まで）から出していて、三笠などでは水線での艦首より前に出ていた
          const wl = waterline(s.model), fb = (wl.bow - Math.pow(Math.random(), 1.5) * 0.10 * s.model.length - 0.005 * s.model.length) / s.model.length, wb = wl.half(fb * s.model.length) * S, [bx, bz] = at(fb, side * (wb + rand(0.1, 1.5) * S)), out = rand(1.5, 7) * S * kb;
          const sz = (0.25 + 0.75 * Math.pow(Math.random(), 2.5)) * S, fw = rand(0.75, 1.0), up = rand(2.5, 8) * S * Math.min(1.2, kb) * (1.2 - 0.4 * sz / S);      // 大きさ0.25〜1m（小さいほど高く飛ぶ）。値は見た目で決めた仮の値
          emit(bx, rand(0.2, 1.2) * S, bz, ct * vs * fw - st * side * out, up, st * vs * fw + ct * side * out, rand(0.3, 0.8), sz, sz * rand(0.3, 0.6), 0.95, 0.97, 1, rand(0.45, 0.9), 9.81 * S, null, 0, 0, 1);
        }
      // 舷側の泡は、水面の泡の帯（fillFoam）が受け持つ。粒を舷側に出すと、船体に半分埋まって四角い板に見えた
      }
      // 艦尾の粒（大きさ5→13mへ太るぼやけた粒）はやめた。煙に見えた。艦尾の白さは水面の泡の帯（fillFoam の種類 0）が受け持つ
      // 回頭中は、艦尾が旋回の外へ振れて、外側の艦尾の横から水を押し出す（白い泡が横へ飛ぶ）
      if (Math.abs(tau) > 0.15) {
        const side = tau > 0 ? -1 : 1;
        for (let k = 0; k < 2; k++) {
          // 小さな縁のはっきりした滴（前は大きさ3→11mへ太るぼやけた粒で、煙に見えた）。数・大きさ・速さは仮の値
          const [sx, sz] = at(rand(-0.48, -0.30), side * (hwS * 0.9 + rand(0, 2) * S)), push = rand(3, 7) * S * Math.abs(tau) * kv;
          emit(sx, 0.4 * S, sz, -st * side * push, rand(2, 4.5) * S * kv, ct * side * push, rand(0.4, 0.7), rand(0.5, 0.9) * S, 0.35 * S, 0.95, 0.97, 1, 0.8 * Math.abs(tau), 9.81 * S, null, 0, 0, 1);
        }
      }
    }

    // 航跡・舷側の泡・ケルビン波
    fillFoam(s, rich0, tau);
  }

  const eyeV = new THREE.Vector3(), dirV = new THREE.Vector3();
  // ---------- スマホのカメラ ----------
  // area: 上の段と下の操作盤に隠れない範囲（画面の px）。layoutPhone が、表示を測って入れる。
  // 画面の中心ではなく area の中心に艦が来るように、描く範囲をずらす（offX・offY。camera.setViewOffset）
  const area = { l: 0, t: 0, r: 1, b: 1 }; let offX = 0, offY = 0, autoAz = true;
  const portrait = () => window.innerHeight > window.innerWidth;
  // 縦の画面では、味方を手前、敵を奥に置く向き。横の画面では、味方と敵が左右に並ぶ向き
  const facingAz = (me, foe) => portrait() ? Math.atan2(me.x - foe.x, me.z - foe.z) : Math.atan2(me.z - foe.z, foe.x - me.x);
  // いまの向きのまま、pts の艦がすべて area に収まる、見る点と距離を求める
  function fitArea(pts, az, el, box = area, max = 24000) {
    const h = window.innerHeight, th = Math.tan(17.5 * DEG), tx = th * (box.r - box.l) / h * 0.86, ty = th * (box.b - box.t) / h * 0.86;      // 0.86: 名札と艦の長さの分の余白（仮の値）
    const sa = Math.sin(az), ca = Math.cos(az), se = Math.sin(el), ce = Math.cos(el);
    let gx = 0, gz = 0, D = 1800; for (const s of pts) { gx += s.x / pts.length; gz += s.z / pts.length; }
    for (let k = 0; k < 8; k++) {
      D = 0;
      const q = pts.map(s => { const dx = s.x - gx, dz = s.z - gz, back = dx * sa + dz * ca; return [dx * ca - dz * sa, -back * se, -back * ce]; });      // 画面の右・上・奥
      for (const [x, y, f] of q) D = Math.max(D, Math.abs(x) / tx - f, Math.abs(y) / ty - f);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [x, y, f] of q) { const d = Math.max(1, D + f); x0 = Math.min(x0, x / d); x1 = Math.max(x1, x / d); y0 = Math.min(y0, y / d); y1 = Math.max(y1, y / d); }
      const mx = (x0 + x1) / 2 * D * 0.9, my = (y0 + y1) / 2 * D * 0.9 / Math.max(0.2, se);
      gx += ca * mx - sa * my; gz += -sa * mx - ca * my;
    }
    return [gx, gz, clamp(D, 1800, max)];
  }
  function shiftView(dt, on, extraY = 0) {      // extraY: 上下へ足すずらし（px。負で、絵が下へ動く）
    const w = window.innerWidth, h = window.innerHeight, k = 1 - Math.exp(-dt * 6);
    const wx = on ? w / 2 - (area.l + area.r) / 2 : 0, wy = (on ? h / 2 - (area.t + area.b) / 2 : 0) + extraY;
    offX += (wx - offX) * k; offY += (wy - offY) * k;
    if (Math.abs(offX) + Math.abs(offY) < 0.5) { if (camera.view && camera.view.enabled) camera.clearViewOffset(); }
    else camera.setViewOffset(w, h, offX, offY, w, h);
  }
  function updateCamera(dt) {
    const me = fleets && leaderOf(fleets[ME]), foe = me && enemyLead(ME, me.x, me.z);
    if (me) {
      let gx = me.x, gz = me.z, want = view.dist / view.zoom;
      const k = 1 - Math.exp(-dt * 2.5);
      const cam = CFG.replay && CFG.replay.cam;
      if (cam) {      // 再現モードの、時刻を飛ばした後の場面: その場面の艦（沈んでいく艦も）を、欄に隠れない範囲に入れる
        const pts = []; for (const f of divs) for (const s of f.ships) if (cam.includes(s.key) && (s.alive || s.sink < 18)) pts.push(s);
        if (pts.length) {
          const w = window.innerWidth, h = window.innerHeight;
          if (phone()) {
            // スマホは入る幅が狭いので、全部を入れると遠くなりすぎる（霞で見えない）ときは、ロシアの艦だけを入れる。場面が変わったときは、いちばん近くから入る向きに回す（指で回した後は変えない）
            const ru = pts.filter(s => s.navy === 'ru'), set = ru.length && fitArea(pts, view.az, view.el, area, 1e6)[2] > 20000 ? ru : pts;
            if (autoAz && !view.focus && CFG.replay.snap) { let best = Infinity; for (let i = 0; i < 24; i++) { const a = i * 15 * DEG, d = fitArea(set, a, view.el, area, 1e6)[2]; if (d < best - 1) { best = d; view.az = a; } } }
            [gx, gz, want] = fitArea(set, view.az, view.el, area, 34000);
          } else {      // パソコンでは、左右の一覧（約240px）と上下の欄（約170px）の内側。画面の中心に対して対称に取る
            [gx, gz, want] = fitArea(pts, view.az, view.el, { l: Math.min(250, w * 0.2), r: w - Math.min(250, w * 0.2), t: h * 0.19, b: h * 0.81 }, 34000);
          }
        } else { gx = view.tx; gz = view.tz; }
        if (CFG.replay.snap) { CFG.replay.snap = false; view.tx = gx; view.tz = gz; view.dist = want * view.zoom; }
      } else if (foe) {
        // 生きている艦がすべて、左右の一覧に隠れない範囲に収まる距離まで引く
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        // （隊がいくつもあるときは、井内さんの隊と、いちばん近い敵の隊を画面に入れる。ほかの隊はホイールで引くと見える）
        for (const f of [fleets[ME], foe.fleet]) for (const s of f.ships) if (s.alive) { x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x); z0 = Math.min(z0, s.z); z1 = Math.max(z1, s.z); }
        gx = (x0 + x1) / 2; gz = (z0 + z1) / 2;
        const r = hypot(x1 - x0, z1 - z0) / 2 + 100 * CFG.shipScale, safeW = clamp(1 - 480 / window.innerWidth, 0.45, 0.85);
        want = clamp(Math.max(2 * r / (0.63 * camera.aspect * safeW), 2 * r / 0.62) + 300, 1800, 30000);      // 上限 30,000m: 始めの配置（両軍が約15km離れる）で、両方の列が画面に入るように（前は 16,000m）
        if (phone()) {
          // 縦の画面では、指で回すまで、敵がいつも画面の奥（上）に来るようにゆっくり向きを合わせる（毎秒6°まで）
          if (autoAz && portrait() && !view.focus) view.az += clamp(wrap(facingAz(me, foe) - view.az), -6 * DEG * dt, 6 * DEG * dt);
          const pts = []; for (const f of [fleets[ME], foe.fleet]) for (const s of f.ships) if (s.alive) pts.push(s);
          [gx, gz, want] = fitArea(pts, view.az, view.el);
        }
      }
      view.tx += (gx - view.tx) * k; view.tz += (gz - view.tz) * k;
      view.dist += (want * view.zoom - view.dist) * k;
      const p = orderLine.geometry.attributes.position.array, len = 1400 + 200 * CFG.shipScale;
      p[0] = me.x; p[1] = 2; p[2] = me.z;
      p[3] = me.x + Math.cos(fleets[ME].orderTh) * len; p[4] = 2; p[5] = me.z + Math.sin(fleets[ME].orderTh) * len;
      orderLine.geometry.attributes.position.needsUpdate = true;
    }
    // 一覧で選んだ艦を、近くから追いかけて見る（ホイールで寄り引き、ドラッグで回す）
    if (view.focus) { const s = view.focus; view.tx = s.x; view.tz = s.z; view.dist = s.model.length * CFG.shipScale * (phone() ? Math.max(1.5, 1.7 * window.innerHeight / (area.r - area.l)) : 1.5) * view.zoom; }      // スマホの縦の画面では、艦の全長が横幅に入る距離まで離れる
    if (view.lock) { view.tx = view.lock.x; view.tz = view.lock.z; view.dist = view.lock.dist; }   // 確認用: 見る場所を固定する
    const fs = view.focus, br = view.mode === 'bridge' && fs && fs.model.bridge;
    const fov = br ? (view.bino ? 8.5 : view.fov) : 35, near = br ? 0.25 * CFG.shipScale : 10;
    if (camera.fov !== fov || camera.near !== near) { camera.fov = fov; camera.near = near; camera.updateProjectionMatrix(); }
    // 艦を近くから、ほぼ水平に見るとき（「水面から」。仰角 2°より下で全部、10°より上では何もしない）は、水平線が画面の下から1/3に来るように、描く範囲を下へずらす
    // （井内さん「水平線が画面の真ん中にあるけど、これだと船が上の方に行っちゃうから、下から1/3のところが水平線になるように」）。艦は水平線の上に立つので、画面の上の2/3に収まる
    let hzY = 0;
    if (fs && !br && !view.lock) {
      const wgt = clamp((10 * DEG - view.el) / (8 * DEG), 0, 1);
      if (wgt > 0) {
        const cy = Math.max(0.5 * CFG.shipScale, view.dist * Math.sin(view.el)), ty0 = fs.model.length * CFG.shipScale * 0.055 * clamp(1 - view.el / (30 * DEG), 0, 1);
        const up = (cy - ty0) / (view.dist * Math.cos(view.el)) / Math.tan(fov * DEG / 2) * window.innerHeight / 2;      // 今の水平線が、画面の中心より上にある量（px。負なら下）
        hzY = -wgt * (window.innerHeight / 6 + up);
      }
    }
    shiftView(dt, phone() && !br, hzY);
    if (br) {
      // 艦橋に立つ: 目の高さは床から1.62m。向きは艦首を基準に、ドラッグで見回す。横揺れ・縦揺れで目の位置は動くが、水平線は傾けない
      fs.group.updateMatrixWorld(true);
      // 矢印キーで、羅針艦橋の床の上を歩く（床の端と、マストの柱からは出られない）。
      // 形のファイルの bridge.area（床の基準の位置から見た [後ろの端, 前の端, 片側の幅] m）があれば、その縁から0.35m内側に収める。無ければ今までどおりの固定値
      const fw = (walk.ArrowUp ? 1 : 0) - (walk.ArrowDown ? 1 : 0), sw = (walk.ArrowRight ? 1 : 0) - (walk.ArrowLeft ? 1 : 0);
      const ar = br.area, walkLo = ar ? ar[0] + 0.35 : -1.0, walkHi = ar ? ar[1] - 0.35 : 4.25, walkW = ar ? Math.max(0, ar[2] - 0.35) : 3.05;
      if (fw || sw) {
        view.px = clamp(view.px + (Math.cos(view.by) * fw - Math.sin(view.by) * sw) * 1.4 * dt, walkLo, walkHi);
        view.pz = clamp(view.pz + (Math.sin(view.by) * fw + Math.cos(view.by) * sw) * 1.4 * dt, -walkW, walkW);
        // マストの柱: 形のファイルの bridge.mast（床の基準の位置から見た柱の前後の位置 m）のまわり半径0.95mは歩けない。null は床の範囲に柱が無い艦で、避けない。
        // mast が書かれていない古い形のファイルは 0（基準の位置）として扱う
        const mm = br.mast === undefined ? 0 : br.mast;
        if (mm !== null) { const dx = view.px - mm, d = hypot(dx, view.pz); if (d < 0.95) { view.px = mm + dx * 0.95 / (d || 1); view.pz *= 0.95 / (d || 1); } }
      }
      eyeV.set(br.x + view.px, br.y + 1.62, view.pz); fs.root.localToWorld(eyeV);
      const cp = Math.cos(view.bp);
      dirV.set(cp * Math.cos(view.by), Math.sin(view.bp), cp * Math.sin(view.by)).transformDirection(fs.group.matrixWorld);
      camera.position.copy(eyeV); camera.lookAt(eyeV.x + dirV.x * 100, eyeV.y + dirV.y * 100, eyeV.z + dirV.z * 100);
    } else {
      // 水面近くから見上げるとき（低い角度）は、見る点を上げて、マストの上まで画面に入るようにする。
      // 確認用に view.lock.y があれば、それを見る点の高さとして使う（艦橋など高い所へ寄ったとき、画面の上へ外れないように）
      const ce = Math.cos(view.el), ty = view.lock && view.lock.y !== undefined ? view.lock.y : fs ? fs.model.length * CFG.shipScale * 0.055 * clamp(1 - view.el / (30 * DEG), 0, 1) : 0;
      const cx = view.tx + view.dist * ce * Math.sin(view.az), cz = view.tz + view.dist * ce * Math.cos(view.az), cy = view.dist * Math.sin(view.el);
      camera.position.set(cx, cy < 12 * CFG.shipScale ? Math.max(swellAt(cx, cz) + 1.2 * CFG.shipScale, cy) : cy, cz);      // 低い視点では、うねりの山に潜らない
      camera.lookAt(view.tx, ty, view.tz);
    }
    // 張り綱は太さ1点の線なので、引いて見ると艦に対して太く見える。離れるほど薄くして、細く見せる
    if (fs && fs.ropes) fs.ropes.material.opacity = 0.85 * clamp(140 * CFG.shipScale / camera.position.distanceTo(fs.group.position), 0.1, 1);
    placeCrew(br);
    if (marker.visible) {
      markerT += dt;
      const u = markerT / 1.4;
      if (u >= 1) marker.visible = false;
      else { marker.scale.setScalar(view.dist * (0.012 + 0.02 * u)); marker.material.opacity = 1 - u; }
    }
  }
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    pMat.uniforms.scale.value = renderer.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan(camera.fov * DEG / 2));
  }
  window.addEventListener('resize', resize);

  // ---------- 表示（艦の一覧・距離・針路） ----------
  const rows = new Map(), heads = new Map();
  function buildHud() {
    rows.clear(); $('tags').textContent = '';
    for (const [id, el] of [[ME, $('ownCond')], [FOE, $('foeCond')]]) { const c = fleets[id].crew; el.textContent = `練度 ${Math.round(c.skill * 100)}　疲労 ${Math.round(c.fatigue * 100)}　船体 ${Math.round(c.hull * 100)}`; }
    heads.clear();
    for (const [id, el] of [[ME, $('ownList')], [FOE, $('foeList')]]) {
      el.textContent = '';
      for (const f of divs) {
        if (f.navy !== id) continue;
        if (f.name) {                                               // 隊がいくつもあるときは、隊の名前の行を入れる
          const hd = document.createElement('div'); hd.className = 'div';
          hd.innerHTML = '<span class="t"></span><span class="chip" hidden>指揮なし</span>';
          hd.querySelector('.t').textContent = f.name;
          el.appendChild(hd); heads.set(f, { chip: hd.querySelector('.chip') });
        }
        for (const s of f.ships) {
          const d = document.createElement('div'); d.className = 'ship';
          d.innerHTML = '<div class="nm"><span class="t"></span><span class="chip" hidden></span></div><div class="bar"><i></i></div><div class="guns" title="現在の相手が射界・射程に入る門数。装填中を含む"><span>圏内　主 <b class="m"></b>・副 <b class="s"></b>門</span><span>装填<i class="ld" title="主砲の装填"><i></i></i></span><span>照準 <b class="a"></b>%</span></div><div class="volley"></div><div class="officers" hidden></div>';
          el.appendChild(d);
          const tag = document.createElement('div'); tag.className = 'tag ' + id;
          $('tags').appendChild(tag);
          d.querySelector('.t').textContent = (f.ships.length > 1 ? (s.idx + 1) + ' ' : '') + (CFG.replay ? tsName(s) : s.name);      // 再現モードは短い艦名（状態の札と並べても、どの艦か分かるように）
          d.title = s.name;
          rows.set(s, { d, tag, volley: d.querySelector('.volley'), officers: d.querySelector('.officers'), chip: d.querySelector('.chip'), ld: d.querySelector('.ld i'), aim: d.querySelector('.a'), bar: d.querySelector('i'), m: d.querySelector('.m'), s: d.querySelector('.s') });
        }
      }
    }
  }
  const compass = th => ((Math.round(Math.atan2(Math.cos(th), -Math.sin(th)) / DEG) % 360) + 360) % 360;
  function updateHud() {
    if (!fleets || CFG.view) return;
    // 主砲・副砲・照準の行を出すのは、井内さんの隊の先頭艦、いちばん近い敵の隊の先頭艦、近くで見ている艦だけ
    const lead = leaderOf(fleets[ME]), foeLead = lead && enemyLead(ME, lead.x, lead.z);
    for (const [s, r] of rows) {
      r.d.classList.toggle('dead', !s.alive); r.d.classList.toggle('focus', view.focus === s);
      r.d.classList.toggle('detail', s.alive && (s === lead || s === foeLead || s === view.focus));
      const pct = hpPct(s); r.bar.style.width = pct.toFixed(0) + '%';
      r.bar.className = pct < 30 ? 'crit' : pct < 60 ? 'low' : '';
      r.m.textContent = s.alive ? s.inRange.main : 0; r.s.textContent = s.alive ? s.inRange.sec : 0;
      const salvoMode = s.fleet.fireMode === 'salvo';
      r.volley.textContent = salvoMode ? '直近の斉射　主 ' + (s.lastSalvo.main ?? '—') + '・副 ' + (s.lastSalvo.sec ?? '—') + '門' : '各砲ごとに発砲';
      r.volley.hidden = !s.alive;
      const mt = s.turrets.filter(u => u.alive && u.main);
      r.ld.style.width = (s.alive && mt.length ? mt.reduce((c, u) => c + clamp(1 - Math.max(0, u.reload) / (u.load * s.fleet.k.load), 0, 1), 0) / mt.length * 100 : 0).toFixed(0) + '%';
      r.aim.textContent = s.alive ? Math.round(s.sol * 100) : 0;
      const helm = s.jam ? '舵固定・' + (Math.abs(s.jam.dir) < 0.01 ? '中央' : s.jam.dir > 0 ? '右' : '左') : '';
      const shipStatus = s.st || (s.out && !s.hold ? '列外' : s === s.fleet.flag ? '旗艦' : '');
      const chip = s.alive ? [shipStatus, helm].filter(Boolean).join('・') : s.st || '';
      const personnel = [];
      if (s.admiral) personnel.push('提督' + s.admiral);
      if (s === s.fleet.flag && s.fleet.admiralLost) personnel.push(s.fleet.cmdGap > 0 ? '艦隊指揮継承中' : '艦隊指揮代行');
      if (s.captain) personnel.push('艦長' + s.captain.status + (s.captain.left > 0 ? '・引継中' : '・副長代行'));
      const officers = personnel.join('　');
      if (window.arcadeText(officers) !== r.officers.textContent) { r.officers.textContent = window.arcadeText(officers); r.officers.hidden = !officers; }
      if (r.chip.textContent !== window.arcadeText(chip)) { r.chip.textContent = window.arcadeText(chip); r.chip.hidden = !chip; r.chip.className = 'chip' + (chip === '旗艦' ? ' flag' : s.st ? ' st' + (s.st === '沈没' ? ' sunk' : s.st === '拿捕' || s.st === '降伏' ? ' cap' : '') : ''); }
      const tag = s.st ? tsName(s) + ' ' + s.st : s === s.fleet.flag || s.fleet.ships.length === 1 ? s.name : String(s.idx + 1);
      if (r.tag.textContent !== window.arcadeText(tag)) r.tag.textContent = window.arcadeText(tag);
    }
    const gap = fleets[ME].cmdGap > 0 && running;
    $('ownCmd').hidden = !(fleets[ME].cmdGap > 0) || heads.size > 0; $('foeCmd').hidden = !(fleets[FOE].cmdGap > 0) || heads.size > 0;
    for (const [f, hd] of heads) hd.chip.hidden = !!CFG.replay || !(f.cmdGap > 0 && aliveCount(f) > 0);
    $('cmd').hidden = !gap; $('helm').classList.toggle('off', gap);
    if (gap) $('cmdV').textContent = 'あと' + Math.ceil(fleets[ME].cmdGap / CFG.timeScale) + '秒';
    const afloat = id => CFG.replay ? byNavy[id].filter(s => s.alive && s.st !== '拿捕').length : navyAlive(id);      // 再現モードでは、拿捕された艦を数に入れない
    $('ownCount').textContent = afloat(ME) + '隻'; $('foeCount').textContent = afloat(FOE) + '隻';
    for (const [id, el] of [[ME, $('ownSum')], [FOE, $('foeSum')]]) {      // 艦隊全体の耐久（スマホで一覧を畳んでいるときに出す棒）
      const hp = byNavy[id].reduce((c, s) => c + (s.alive ? hpPct(s) : 0), 0) / byNavy[id].length;
      el.style.width = hp.toFixed(0) + '%'; el.className = hp < 30 ? 'crit' : hp < 60 ? 'low' : '';
    }
    const me = leaderOf(fleets[ME]), foe = me && enemyLead(ME, me.x, me.z);
    $('rangeV').textContent = me && foe && !(CFG.replay && ((CFG.replay.scene > 2 && CFG.replay.scene < 8) || (foe && foe.st === '拿捕'))) ? Math.round(hypot(foe.x - me.x, foe.z - me.z) / 10) * 10 + ' m' : '—';
    $('courseV').textContent = String(compass(fleets[ME].orderTh)).padStart(3, '0') + '°';
    $('speedV').textContent = me ? (me.v / KN).toFixed(1) + ' ノット' : '—';
    FleetSound.engine(me && running ? me.v / (18 * KN) : 0);
    const fm = fleetMax(fleets[ME]);
    if (isFinite(fm)) $('fullBtn').textContent = '全速 ' + (fm / KN).toFixed(1);
  }
  const tagV = new THREE.Vector3();
  function placeTags() {
    const w = window.innerWidth, h = window.innerHeight;
    for (const [s, r] of rows) {
      tagV.set(s.x, 30 * CFG.shipScale, s.z).project(camera);
      const on = (s.alive || (!!CFG.replay && !!s.st && s.sink < 18)) && tagV.z < 1 && Math.abs(tagV.x) < 1.05 && Math.abs(tagV.y) < 1.05;
      r.tag.style.display = on ? '' : 'none';
      if (on) r.tag.style.transform = `translate(${((tagV.x + 1) / 2 * w).toFixed(1)}px,${((1 - tagV.y) / 2 * h).toFixed(1)}px) translate(-50%,-130%)`;
      // 射程の線の名札は、狙っている敵の方向から少しずらした円の上に置く
      if (!s.rose) continue;
      for (const rg of s.rose.rings) {
        let vis = rg.line.visible && !!s.target;
        if (vis) {
          const a = s.th + s.beta + 0.2;
          tagV.set(s.x + Math.cos(a) * rg.R, 0, s.z + Math.sin(a) * rg.R).project(camera);
          vis = tagV.z < 1 && Math.abs(tagV.x) < 0.88 && Math.abs(tagV.y) < 0.9;
        }
        rg.el.style.display = vis ? '' : 'none';
        if (vis) rg.el.style.transform = `translate(${((tagV.x + 1) / 2 * w).toFixed(1)}px,${((1 - tagV.y) / 2 * h).toFixed(1)}px) translate(-50%,-50%)`;
      }
    }
  }
  // 負けた理由。井内さんの隊が受けた損害を、敵がどちらに見えていたかで分けて数えたもの（taken）から決める
  let taken = { bow: 0, stern: 0, side: 0 };
  function lossReason() {
    const all = taken.bow + taken.stern + taken.side, pct = v => Math.round(100 * v / all);
    if (!all) return '';
    if (taken.bow / all >= 0.5) return `敵に丁字を描かれました。受けた損害の${pct(taken.bow)}%は、艦首を敵に向けていたときのものです。敵を真横に見て撃ち合いましょう。`;
    if (taken.stern / all >= 0.5) return `背中を撃たれました。受けた損害の${pct(taken.stern)}%は、艦尾を敵に向けていたときのものです。敵を真横に見て撃ち合いましょう。`;
    return '撃ち合いで押し負けました。敵の列の先頭を横切るように進むと、有利に撃てます。';
  }
  function finish(won) {
    ended = true;
    setTimeout(() => {
      running = false;
      $('resultTitle').textContent = won ? '勝利' : '敗北';
      $('resultText').hidden = false; $('resultText').textContent = won ? '敵艦隊をすべて沈めました。' : lossReason() || '味方の艦隊がすべて沈みました。';
      $('result').hidden = false;
    }, 6000);
  }

  // ---------- 操作 ----------
  function setSpeedButtons(kn) {
    for (const b of $('speedSeg').children) b.classList.toggle('on', +b.dataset.kn === kn);
  }
  function orderSpeed(kn) { if (!fleets || fleets[ME].cmdGap > 0 || CFG.replay) return false; fleets[ME].orderV = kn * KN; setSpeedButtons(kn); return true; }
  function orderCourse(th, px, pz) {
    if (!fleets || !running || fleets[ME].cmdGap > 0 || CFG.replay) return false;      // 指揮が途切れているあいだは、指示を出せない
    const tg = CFG.turn === 'together', me = fleets[ME];
    setCourse(me, th, tg);
    // 後ろに続く隊も、一斉回頭では同じ針路へいっせいに向きを変える（apart=前の隊の跡をたどるのをやめている）。逐次回頭に戻しても、前の隊より前に出ている間は、同じ針路で待つ
    for (const f of divs) if (f.navy === ME && f !== me && f.ahead && aliveCount(f)) { if (tg) { f.apart = true; setCourse(f, th, true); } else if (f.apart) setCourse(f, th, false); }
    if (px !== undefined) { marker.position.set(px, 2.5, pz); marker.visible = true; markerT = 0; }
    return true;
  }
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hitP = new THREE.Vector3();
  function seaPoint(cx, cy) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(ground, hitP) ? hitP : null;
  }
  const ptrs = new Map();
  let pinch = 0, moved = 0;
  let slop = 6;      // これより動いたら、押したのではなく、なぞったとみなす（px）。指は押すだけでも少し動くので広めにする
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    slop = e.pointerType === 'touch' ? 14 : 6;
    if (ptrs.size === 1) moved = closeSheets() ? 99 : 0;      // 開いている一覧や設定があれば、海を押すと閉じるだけにする（針路は変えない）
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = hypot(a.x - b.x, a.y - b.y); moved = 99; }
  });
  canvas.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0 && d > 0) view.zoom = clamp(view.zoom * pinch / d, 0.2, 3);
      pinch = d; return;
    }
    moved += Math.abs(dx) + Math.abs(dy);
    if (moved > slop && view.mode === 'bridge') { const k = view.bino ? 0.14 : 1; view.by -= dx * 0.004 * k; view.bp = clamp(view.bp + dy * 0.003 * k, -1.1, 1.1); }      // 双眼鏡では、ゆっくり動かす
    else if (moved > slop) { autoAz = false; view.az -= dx * 0.005; view.el = clamp(view.el + dy * 0.004, (view.focus ? 0.4 : 10) * DEG, 86 * DEG); }      // 艦を近くで見ているときは、水面すれすれまで下げられる
  });
  const up = e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (e.type === 'pointerup' && ptrs.size === 0 && moved <= slop && e.button === 0) {
      const me = fleets && leaderOf(fleets[ME]), p = seaPoint(e.clientX, e.clientY);
      if (me && p && running && orderCourse(Math.atan2(p.z - me.z, p.x - me.x), p.x, p.z)) FleetSound.play('bell', 0, 0.45);
    }
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    if (view.mode === 'bridge') view.fov = clamp(view.fov * Math.exp(e.deltaY * 0.0012), 18, 80);      // 艦橋では、ホイールで双眼鏡のように寄る
    else view.zoom = clamp(view.zoom * Math.exp(e.deltaY * 0.0012), 0.2, 3);
  }, { passive: false });
  window.addEventListener('keydown', e => {
    if (!fleets || !running) return;
    if (view.mode === 'bridge' && e.key.startsWith('Arrow')) return;      // 艦橋に立っているあいだ、矢印キーは歩くのに使う
    const k = e.key.toLowerCase(), steps = [0, 6, 10, 15, 99], cur = Math.max(0, steps.indexOf(Math.round(fleets[ME].orderV / KN)));
    if (k === 'a' || k === 'arrowleft') { if (orderCourse(fleets[ME].orderTh - 15 * DEG)) FleetSound.play('bell', 0, 0.45); }
    else if (k === 'd' || k === 'arrowright') { if (orderCourse(fleets[ME].orderTh + 15 * DEG)) FleetSound.play('bell', 0, 0.45); }
    else if (k === 'w' || k === 'arrowup') { if (orderSpeed(steps[Math.min(4, cur + 1)])) FleetSound.play('telegraph', 0, 0.45); }
    else if (k === 's' || k === 'arrowdown') { if (orderSpeed(steps[Math.max(0, cur - 1)])) FleetSound.play('telegraph', 0, 0.45); }
    else if (k === 'q') setTurn(CFG.turn === 'together' ? 'column' : 'together');
  });
  $('speedSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b && orderSpeed(+b.dataset.kn)) FleetSound.play('telegraph', 0, 0.45); });
  // 回頭の方法（Q キーでも切り替わる）。次に出す針路の指示から効く
  function setTurn(v) { CFG.turn = v; for (const b of $('turnSeg').children) b.classList.toggle('on', b.dataset.v === v); }
  $('turnSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTurn(b.dataset.v); });
  setTurn(CFG.turn);
  // 撃ち方。指揮が途切れているあいだは変えられない
  function setFire(v) {
    if (fleets && fleets[ME].cmdGap > 0) return false;
    CFG.fire = v; if (divs) for (const f of divs) if (f.navy === ME) f.fireMode = v;
    for (const b of $('fireSeg').children) b.classList.toggle('on', b.dataset.v === v);
    return true;
  }
  $('fireSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setFire(b.dataset.v); });
  setFire(CFG.fire);
  // 一覧の艦を押すと、その艦を近くから見る。もう一度押すか Esc で、全体の画面へ戻る
  function focusShip(s) {
    if (view.mode === 'bridge') setViewMode('out');
    if (view.focus === s || !s) { view.focus = null; view.zoom = 1; view.el = 40 * DEG; if (phone()) faceFoe(); }
    else { view.focus = s; view.zoom = 1; view.el = 16 * DEG; view.az = s.th + (s.navy === 'jp' ? 0.5 : -0.5) - Math.PI / 2; }
    document.body.classList.toggle('focusing', !!view.focus);
    updateHud();
  }
  // 一覧の見出し（艦隊の名前と隻数）を押すと、一覧を畳む・開く
  for (const id of ['own', 'foe']) $(id).querySelector('.side').addEventListener('click', () => {
    const open = $(id).classList.contains('fold');
    if (phone()) closeSheets();
    $(id).classList.toggle('fold', !open);
  });
  for (const id of ['ownList', 'foeList']) $(id).addEventListener('click', e => {
    const row = e.target.closest('.ship'); if (!row) return;
    for (const [s, r] of rows) if (r.d === row) { closeSheets(); return focusShip(s); }
  });
  // 眺めるモードでは、注目する艦を外さない（外すと要目の欄や詳細版が見る艦を失い、眺めるモードが壊れる。前は Esc で外れていた）
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && view.focus && !CFG.view) focusShip(null); });
  // 音の入・切（M キーでも切り替わる）
  const soundBtn = $('soundBtn');
  const showSound = () => { soundBtn.textContent = FleetSound.isOn() ? '音 入' : '音 切'; soundBtn.setAttribute('aria-pressed', String(FleetSound.isOn())); };
  const toggleSound = () => { FleetSound.setOn(!FleetSound.isOn()); showSound(); };
  soundBtn.addEventListener('click', toggleSound);
  window.addEventListener('keydown', e => { if (e.key.toLowerCase() === 'm') toggleSound(); });
  showSound();
  function segInit(id, key, after) {
    const el = $(id), mark = () => { for (const b of el.children) b.classList.toggle('on', +b.dataset.v === CFG[key]); };
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; CFG[key] = +b.dataset.v; mark(); after && after(); });
    mark();
  }
  segInit('scaleSeg', 'shipScale', applyScale);
  segInit('timeSeg', 'timeScale');
  {
    const el = $('arcSeg'), mark = () => { for (const b of el.children) b.classList.toggle('on', b.dataset.v === CFG.arcs); };
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { CFG.arcs = b.dataset.v; mark(); } });
    mark();
  }
  {
    const el = $('shadowSeg'), mark = () => { for (const b of el.children) b.classList.toggle('on', b.dataset.v === (shadowOn ? 'on' : 'off')); };
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { setShadowOn(b.dataset.v === 'on'); mark(); } });
    mark();
  }
  // ---------- スマホの配置 ----------
  // 開いている一覧・設定・要目を閉じる。閉じた物があれば true（パソコンでは何もしない）
  const SHEETS = [['tuning', 'setBtn'], ['picking', 'pickBtn'], ['reading', 'factBtn']];
  function setSheet(cls, on) { document.body.classList.toggle(cls, on); const b = $(SHEETS.find(q => q[0] === cls)[1]); b.classList.toggle('on', on); b.setAttribute('aria-expanded', String(on)); }
  function closeSheets() {
    if (!phone()) return false;
    let any = false;
    for (const [cls] of SHEETS) if (document.body.classList.contains(cls)) { setSheet(cls, false); any = true; }
    for (const id of ['own', 'foe']) if (!$(id).classList.contains('fold')) { $(id).classList.add('fold'); any = true; }
    return any;
  }
  for (const [cls, id] of SHEETS) $(id).addEventListener('click', () => { const on = !document.body.classList.contains(cls); closeSheets(); setSheet(cls, on); });
  $('allBtn').addEventListener('click', () => focusShip(null));
  // 味方と敵の並びに、カメラの向きを合わせ直す
  function faceFoe() {
    const me = fleets && leaderOf(fleets[ME]), foe = me && enemyLead(ME, me.x, me.z);
    autoAz = true; if (me && foe && !CFG.view) view.az = facingAz(me, foe);
  }
  // 上の段と下の操作盤を測って、隠れない範囲（area）と、操作盤の高さ（--dock）を決める
  function layoutPhone() {
    if (!phone()) return;
    const w = window.innerWidth, h = window.innerHeight, box = id => { const r = $(id).getBoundingClientRect(); return r.height ? r : null; };
    const viewing = !!CFG.view, dock = box(viewing ? 'viewBar' : 'helm'), top = viewing ? box('viewTop') : box('tsClock') || box('range'), facts = viewing && box('facts');
    area.l = 0; area.r = w; area.t = top ? top.bottom : 0; area.b = dock ? dock.top : h;
    if (facts) { if (portrait()) area.t = facts.bottom; else area.r = facts.left; }
    if (dock) document.documentElement.style.setProperty('--dock', Math.round(dock.height) + 'px');
  }
  {
    // 画面の向きや大きさが変わって、スマホの配置に出入りしたとき
    let was = null;
    const sync = () => {
      const now = phone() ? (portrait() ? 'p' : 'l') : 'pc';
      if (now !== was) {
        for (const id of ['own', 'foe']) $(id).classList.toggle('fold', now !== 'pc');
        for (const [cls] of SHEETS) setSheet(cls, false);
        if (was && now !== 'pc' && !view.focus) faceFoe();
        was = now;
      }
      document.documentElement.style.removeProperty('--dock'); layoutPhone();
    };
    window.addEventListener('resize', sync); sync();
  }
  // 描くのが追いつかないスマホでは、画素の細かさを1段ずつ下げ、それでも遅ければ影を消す。
  //   1.5秒ごとに、1コマの平均が 40ミリ秒（毎秒25コマ）より長ければ1段下げる。上げ直すことはしない。値は仮の値
  let qN = 0, qT = 0;
  function tuneQuality(ms) {
    if (!phone() || !running || document.hidden || ms > 500) { qN = qT = 0; return; }
    qN++; qT += ms; if (qT < 1500) return;
    const avg = qT / qN; qN = qT = 0;
    if (avg <= 40) return;
    if (pxRatio > 0.75) { pxRatio = Math.max(0.75, pxRatio - 0.25); renderer.setPixelRatio(pxRatio); resize(); }
    else if (shadowOn) { setShadowOn(false); for (const b of $('shadowSeg').children) b.classList.toggle('on', b.dataset.v === 'off'); }
  }

  let pickN = 5;
  $('sizeSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    pickN = +b.dataset.n;
    for (const c of $('sizeSeg').children) c.classList.toggle('on', c === b);
  });
  $('sideSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    CFG.side = b.dataset.v;
    for (const c of $('sideSeg').children) c.classList.toggle('on', c === b);
    startBattle(pickN); running = false; orderLine.visible = false;      // 背景の絵も、選んだ側から見た並びにする
  });
  $('ruSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    CFG.ru = b.dataset.v;
    for (const c of $('ruSeg').children) c.classList.toggle('on', c === b);
  });
  $('goBtn').addEventListener('click', () => { $('start').hidden = true; FleetSound.resume(); startBattle(pickN); if (phone() && portrait()) faceFoe(); });
  $('tsBtn').addEventListener('click', () => { $('start').hidden = true; FleetSound.resume(); startBattle('tsushima'); if (phone()) faceFoe(); });
  $('againBtn').addEventListener('click', () => { $('result').hidden = true; $('start').hidden = false; });

  // ---------- 艦を眺めるモード ----------
  // 1隻だけを、近くから眺める。このときだけ、細部を足した詳細版（ships/<形>_detail.js）を読み込んで重ねる。
  function loadDetail(id, cb) {
    const have = () => (window.SHIP_DETAILS && window.SHIP_DETAILS[id]) || null;
    if (have()) return cb(have());
    const sc = document.createElement('script');
    sc.src = `ships/${id}_detail.js`;
    sc.onload = () => cb(have()); sc.onerror = () => cb(null);
    document.head.appendChild(sc);
  }
  const flagTex = {};
  function flagTexture(navy) {                         // 艦尾とマストに揚げる軍艦旗。旗竿の側が絵の右の端
    if (flagTex[navy]) return flagTex[navy];
    const c = document.createElement('canvas'); c.width = 300; c.height = 200;
    const x = c.getContext('2d');
    x.fillStyle = '#f4f2ea'; x.fillRect(0, 0, 300, 200);
    if (navy === 'jp') {                               // 旭日旗: 旗竿寄りの日の丸から、16本の光
      const cx = 180, cy = 100; x.fillStyle = '#c1272d';
      for (let k = 0; k < 16; k++) { const a0 = (k * 22.5 - 5.625) * DEG, a1 = (k * 22.5 + 5.625) * DEG; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a0) * 420, cy + Math.sin(a0) * 420); x.lineTo(cx + Math.cos(a1) * 420, cy + Math.sin(a1) * 420); x.closePath(); x.fill(); }
      x.beginPath(); x.arc(cx, cy, 50, 0, Math.PI * 2); x.fill();
    } else {                                           // 聖アンドレイ旗: 白地に青い斜めの十字
      x.strokeStyle = '#1f3f8f'; x.lineWidth = 34;
      x.beginPath(); x.moveTo(0, 0); x.lineTo(300, 200); x.moveTo(300, 0); x.lineTo(0, 200); x.stroke();
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return (flagTex[navy] = t);
  }
  function attachDetail(s, det) {
    const navy = NAVIES[s.navy], c = new THREE.Color(), pos = new Float32Array(det.pos), col = new Float32Array(pos.length);
    for (let t = 0; t < det.role.length; t++) {
      c.setHex(navy.colors[det.roles[det.role[t]]] ?? 0x888888);
      for (let k = 0; k < 3; k++) { const o = (t * 3 + k) * 3; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setAttribute('plank', plankAttr(det.roles, det.role)); geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, shipMat);
    const lg = new THREE.BufferGeometry();             // 張り綱・手すりの綱・空中線
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(det.lines.flat()), 3));
    const ropes = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: navy.colors.rope, transparent: true, opacity: 0.85 }));
    s.root.add(mesh, ropes); s.detail.push(mesh, ropes); s.ropes = ropes;
    for (const f of det.flags) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(f.w, f.h).translate(-f.w / 2, 0, 0), new THREE.MeshBasicMaterial({ map: flagTexture(s.navy), side: THREE.DoubleSide }));
      m.position.set(f.x, f.y, f.z);
      s.root.add(m); s.detail.push(m); s.flagMeshes.push(m);
    }
    s.detailed = true;
  }
  const KIND = { '12x2': '30cm連装砲塔', '12x2f': '30cm連装砲塔', '12x2r': '30cm連装砲塔', '12x2s': '30cm連装砲塔', '12x2o': '30cm連装砲塔', '10x2': '25cm連装砲塔', '10x1': '25cm単装砲塔', '10x1r': '25cm単装砲塔',
    '8x2': '20cm連装砲塔', '8x2o': '20cm連装砲塔', '6x2': '15cm連装砲塔', '6x1': '15cm単装砲' };
  // 艦種・級（型）・竣工の年。竣工（就役）の年は英語版 Wikipedia の各艦の記事の要目。級の分け方は、日本の戦艦は日本語版 Wikipedia（三笠の同型艦は敷島・初瀬・朝日）、
  // ほかは英語版 Wikipedia の各艦の記事による。同型艦のない艦は、級を「同型艦なし」と書く
  const B = '戦艦', AC = '装甲巡洋艦', CD = '海防戦艦', SHIKI = '敷島型', BORO = 'ボロジノ級', USH = 'アドミラル・ウシャーコフ級';
  const INFO = { mikasa: [B, SHIKI, 1902], shikishima: [B, SHIKI, 1900], asahi: [B, SHIKI, 1900], fuji: [B, '富士型', 1897], kasuga: [AC, '春日型（イタリアのジュゼッペ・ガリバルディ級）', 1904], nisshin: [AC, '春日型（イタリアのジュゼッペ・ガリバルディ級）', 1904],
    izumo: [AC, '出雲型', 1900], iwate: [AC, '出雲型', 1901], asama: [AC, '浅間型', 1899], tokiwa: [AC, '浅間型', 1899], azuma: [AC, '同型艦なし', 1900], yakumo: [AC, '同型艦なし', 1900],
    suvorov: [B, BORO, 1904], aleksandr: [B, BORO, 1903], borodino: [B, BORO, 1904], oryol: [B, BORO, 1904], oslyabya: [B, 'ペレスヴェート級', 1903], sissoi: [B, '同型艦なし', 1896], navarin: [B, '同型艦なし', 1896],
    nakhimov: [AC, '同型艦なし', 1888], nikolai: [B, 'インペラートル・アレクサンドル2世級', 1891], apraksin: [CD, USH, 1899], senyavin: [CD, USH, 1896], ushakov: [CD, USH, 1895] };
  // 艦橋に立つ人。三笠は、東城鉦太郎「三笠艦橋の図」に描かれた14人（日本語版 Wikipedia「東城鉦太郎」の人物の説明）。立つ位置は、絵の右から左への並びに合わせた目分量。
  // ほかの艦は、役だけの人を置く（名前は調べていない）。[役, 名前, 前へ(m), 右舷へ(m), 向き(度。右舷が＋), しゃがむ]
  const CREW_MIKASA = [['司令長官', '東郷平八郎', 3.9, 0.3, 0], ['参謀長', '加藤友三郎', 3.4, -1.45, -10], ['参謀', '秋山真之', 3.5, 1.5, 10], ['艦長', '伊地知彦次郎', 3.7, -2.8, -20], ['砲術長', '安保清種', 2.9, -2.1, -15],
    ['砲術長附', '今村信次郎', 4.3, -2.05, -25], ['航海長', '布目満造', 2.1, -2.9, -30], ['測的係', '長谷川清', 2.4, 0.9, 0], ['航海士', '枝原百合一', 1.5, -2.0, -90, 1], ['参謀', '飯田久恒', 0.1, -2.5, 0],
    ['伝令', '玉木信助', 2.3, 2.9, 60], ['伝令', '三浦忠', 3.1, 2.5, 30], ['伝令', '野口新蔵', 1.5, 2.4, 20], ['伝令', '山崎厳亀', 1.0, -3.0, -40]];
  // 三笠の形のファイルに海図室の前の廊下と左右のテラス（bridge.wings）があるときの立つ位置。[前へ(m), 右舷へ(m), 向き(度), テラスに立つなら 1]。
  // 海図室の屋根（羅針艦橋。前後3.4m）に14人は入らず、羅針儀の台に人が重なったので、伝令4人と航海士を1段下のテラスと廊下へ回した。司令長官・参謀長・参謀・艦長・砲術長・航海長・測的係は屋根に残す。
  // 屋根の上は、羅針儀（前の端から1.1m後ろ・左舷0.7m、釣床を巻いた半径0.42m）と測距儀（前の端から1.7m後ろ・右舷0.15〜1.65m、高さ1.45m の横向きの筒）を避けた。
  // 並びは「三笠艦橋の図」の左右（参謀長・艦長・砲術長は左舷、秋山参謀は右舷）を保った目分量（仮）
  const CREW_MIKASA_WINGS = { '東郷平八郎': [1.75, 0.0, 0], '秋山真之': [1.75, 0.6, 10], '加藤友三郎': [1.75, -0.6, -10], '今村信次郎': [1.75, -1.25, -25], '伊地知彦次郎': [0.45, -1.25, -20],
    '安保清種': [0.45, -0.55, -15], '布目満造': [-0.25, -1.25, -30], '長谷川清': [-0.05, 0.9, 0], '飯田久恒': [-0.6, 0.0, 0],
    '枝原百合一': [2.55, -0.9, 0, 1], '玉木信助': [2.55, 1.2, 0, 1], '三浦忠': [2.55, 2.4, 0, 1], '野口新蔵': [0.5, 4.0, 90, 1], '山崎厳亀': [0.5, -4.0, -90, 1] };
  const CREW_SHIP = [['艦長', '', 3.8, 0.3, 0], ['航海長', '', 3.2, -1.75, -15], ['砲術長', '', 3.4, 1.6, 15], ['測的係', '', 2.4, 0.9, 0], ['信号兵', '', 2.2, 2.8, 50], ['伝令', '', 2.0, -2.8, -30]];
  const CREW_FLAG = [['司令官', '', 4.25, -1.9, -10], ['参謀', '', 2.8, -2.6, -20]];
  // 艦長・将旗・幕僚の資料（research/commanders.json を tools/make_commanders_js.py で書き出した research/commanders.js）。確かさが high でない人は、名前に「（要確認）」を付ける
  const OFFICERS = window.COMMANDERS || {};
  const cmdName = p => p ? p.name + (p.confidence && p.confidence !== 'high' ? '（要確認）' : '') : '';
  // 将旗を掲げていた人のうち、海戦の日に艦にいた人。資料の役職に「海戦の前に死去」とある人（オスリャービャのフェルケルザム）は艦橋に立たせない
  const flagOf = key => ((OFFICERS[key] && OFFICERS[key].flag) || []).find(p => !/海戦の前に死去/.test(p.role || '')) || null;
  // 幕僚のうち、役職がその言葉で始まる人（航海長・砲術長など）。日本側は役職の前に艦名が付く書き方もあるので、艦名の後ろも見る
  const staffOf = (key, word) => ((OFFICERS[key] && OFFICERS[key].staff) || []).find(p => (p.role || '').replace(/^\S+\s/, '').startsWith(word)) || null;
  // 人の形は、井内さんが別のチャットで作った人のモデル（PhysicsLab の plperson.js を vendor/ に写したもの。身長およそ1.71m）を使う。
  // 服と帽子は濃い紺（日本）・黒（ロシア）の冬服とした（仮。帽子の形は、もとのモデルのつば付きの帽子のまま）。双眼鏡をのぞく人は、両手を目の前へ上げる
  const figMats = {}, figMat = c => figMats[c] || (figMats[c] = new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, metalness: 0.05 }));
  // 服と帽子は当時の形にする: 詰め襟の上着（襟の縁に黒い線）、士官はつばの付いた平たい軍帽（黒い帯と金の帽章）、水兵・信号兵はつばのない水兵帽。
  // 形は「三笠艦橋の図」の見た目に合わせた。色は濃い紺（日本）・黒（ロシア）の冬服とした（ロシアの服の形と色は資料を見ておらず、日本と同じ形にした。仮）
  const mark = g => { g.userData.shared = true; return g; };
  const WEAR = { collar: mark(new THREE.CylinderGeometry(0.060, 0.068, 0.06, 18, 1, true)), braid: mark(new THREE.CylinderGeometry(0.0615, 0.0615, 0.010, 18, 1, true)),
    band: mark(new THREE.CylinderGeometry(0.109, 0.109, 0.04, 22)), crown: mark(new THREE.CylinderGeometry(0.130, 0.109, 0.05, 22)), visor: mark(new THREE.CylinderGeometry(0.1, 0.1, 0.010, 20, 1, false, 0, Math.PI)),
    badge: mark(new THREE.BoxGeometry(0.012, 0.032, 0.036)), sband: mark(new THREE.CylinderGeometry(0.107, 0.107, 0.035, 22)), stop: mark(new THREE.CylinderGeometry(0.137, 0.112, 0.035, 22)) };
  const PV_UP = 1.09;      // plperson.js の PV（胸から上の入れ物 p.up の支点の高さ）
  let binoParts = null, chestX = null;
  function binoGeo() {
    if (binoParts) return binoParts;
    const cyl = new THREE.CylinderGeometry(0.021, 0.024, 0.13, 10, 1), eye = new THREE.CylinderGeometry(0.014, 0.014, 0.03, 8, 1), br = new THREE.BoxGeometry(0.03, 0.05, 0.032);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1b1714, roughness: 0.55, metalness: 0.2 }), strapM = new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 0.9 });
    return binoParts = { cyl, eye, br, mat, strapM };
  }
  // 双眼鏡の形（筒の軸が入れ物の y、接眼側が +y、2本は z に並ぶ）。筒2本・接眼の細い筒2本・つなぐ橋
  function binoBody() {
    const B = binoGeo(), g = new THREE.Group();
    for (const z of [-0.036, 0.036]) { const c = new THREE.Mesh(B.cyl, B.mat); c.position.set(0, 0, z); g.add(c); const e = new THREE.Mesh(B.eye, B.mat); e.position.set(0, 0.078, z); g.add(e); }
    const b = new THREE.Mesh(B.br, B.mat); b.position.set(0, 0.03, 0); g.add(b);
    return g;
  }
  function addBino(p, looking) {
    const B = binoGeo();
    if (chestX === null) {      // 胸の前の面（高さ1.24m、真ん中の近く）の x を、胴の形の頂点から測る（全員同じ体つきなので1回だけ）
      chestX = 0.1; const a = p.torso.mesh.geometry.getAttribute('position');
      for (let i = 0; i < a.count; i++) if (Math.abs(a.getY(i) - 1.24) < 0.04 && Math.abs(a.getZ(i)) < 0.06) chestX = Math.max(chestX, a.getX(i));
    }
    const bg = binoBody(); let hx, hy, hz;
    if (looking) { bg.rotation.z = Math.PI / 2; bg.position.set(0.19, 1.575 - PV_UP, 0); hx = 0.15; hy = 1.575 - PV_UP; hz = 0.05; }      // 接眼を顔へ向け、目の前で横にする
    else { bg.rotation.z = -0.12; bg.position.set(chestX + 0.026, 1.24 - PV_UP, 0); hx = chestX + 0.03; hy = 1.24 - PV_UP + 0.07; hz = 0.05; }      // 接眼を上にして胸に下げる。少しだけ前へ傾ける
    p.up.add(bg);
    // ひも: 双眼鏡の左右の上の端から、首の横を通って、首の後ろへ回る1本の管
    const NY = 1.47 - PV_UP, pts = [new THREE.Vector3(hx, hy, -hz), new THREE.Vector3(0.05, NY - 0.02, -0.075), new THREE.Vector3(-0.03, NY, -0.07), new THREE.Vector3(-0.075, NY, 0), new THREE.Vector3(-0.03, NY, 0.07), new THREE.Vector3(0.05, NY - 0.02, 0.075), new THREE.Vector3(hx, hy, hz)];
    const st = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.004, 4, false), B.strapM);
    p.up.add(st);
    return { bg, st, at: bg.position.clone() };
  }
  function makeFigure(navyId, crouch, role, sailor, index = 0) {
    const coat = figMat(navyId === 'jp' ? 0x1d2538 : 0x191a1e), black = figMat(0x0b0b0d), gold = figMat(0xc9a23a);
    const complexion = [0xd9b38f, 0xcda385, 0xe0bb9d, 0xd3aa90][index % 4];
    const p = window.PLPerson.create({ body: coat, legs: coat, cap: false, skin: figMat(complexion), shoes: black, hair: figMat(0x1c1917) });
    // 配置順で一定にし、艦を選び直しても同じ人物の背丈・姿勢を保つ。
    p.g.scale.y *= [1, 0.975, 1.025, 0.955, 1.015][index % 5];
    const HY = 1.60 - 1.09, add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); p.up.add(m); return m; };      // 頭の高さ（上半身の部品の中での値）
    add(WEAR.collar, coat, -0.004, HY - 0.158, 0); add(WEAR.braid, black, -0.004, HY - 0.130, 0);
    const hat = (geo, mat, x, y, z) => { const m = add(geo, mat, x, y, z); m.position.sub(p.head.position); p.head.add(m); return m; };      // 帽子は頭と一緒に回す
    if (sailor) { hat(WEAR.sband, black, 0.008, HY + 0.062, 0); hat(WEAR.stop, coat, 0.008, HY + 0.096, 0); }
    else {
      hat(WEAR.band, black, 0.008, HY + 0.058, 0); hat(WEAR.crown, coat, 0.008, HY + 0.103, 0); hat(WEAR.badge, gold, 0.118, HY + 0.062, 0);
      const v = hat(WEAR.visor, black, 0.082, HY + 0.040, 0); v.scale.set(1.15, 1, 1); v.rotation.z = -0.28;
    }
    // 双眼鏡（全員）: 首の後ろを回る細いひもで、胸の前（みぞおちの少し上、高さ1.24m）に下げる。胸から上の入れ物（p.up）の子にして、前かがみに付いていく。
    //   のぞくとき（raiseBino）は、両手の間・目の前に持つ形に切り替える。大きさ（幅15cm・長さ15cm）と色は仮の値
    const hang = addBino(p, false), eye = addBino(p, true); eye.bg.visible = eye.st.visible = false;
    // 双眼鏡を下げたときの手を、人ごとに胸・腰・体側へ置く。
    const rest = index % 3 === 0 ? [new THREE.Vector3(0.14, 1.19, -0.07), null]
      : index % 3 === 1 ? [new THREE.Vector3(0.13, 1.01, -0.03), new THREE.Vector3(0.14, 0.99, 0.035)] : [null, null];
    p.pose({ hands: rest, snap: true });
    p.g.userData.look = { p, role, hang, eye, rest, k: 0, up: false, body: null, head: 0, t: 0, goal: null, ph: Math.random() * 6.28 };
    // 海図の前にしゃがむ人（crouch）も、立たせる。縦につぶすと背の低い人に見えるため、やめた。PLPerson の pose には、腰を落とす指定がない（足の長さが決まっていて、腰は動かせない）
    p.g.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });      // 人も甲板・互いへ影を落とす
    return p.g;
  }
  // 人の並びを、艦橋の床の範囲（bridge.area。[後ろの端, 前の端, 片側の幅] m）の、手すりから CREW_MARGIN 内側に収まるように縮める。三笠の14人も同じ（前は三笠だけ縮めず、屋根の外に立つ人がいた）。
  // 縮めても、並びの前後（fx）・左右（fz）の順と見た目の間隔比は保つ（前後・左右それぞれ同じ倍率で縮め、範囲の真ん中に寄せる）。
  // 人どうしは、1人の幅 CREW_W（左右）と厚み CREW_D（前後）の箱が重ならないようにする。重なるほど狭いときは、並びの末尾（伝令など）から順に省く。
  // keepAll（三笠）のときは省かず、重なる組の数を crewOverlap に残す（報告用）
  const CREW_MARGIN = 0.25, CREW_W = 0.5, CREW_D = 0.35;
  let crewOverlap = 0;
  function fitCrewToArea(list, area, keepAll = false) {
    if (!area) return list;
    const [a0, a1, aw] = area, lo = a0 + CREW_MARGIN, hi = a1 - CREW_MARGIN, hw = Math.max(0.1, aw - CREW_MARGIN);
    let L = list;
    for (;;) {
      const fxs = L.map(c => c[2]), fzs = L.map(c => c[3]);
      const x0 = Math.min(...fxs), x1 = Math.max(...fxs), z0 = Math.min(...fzs), z1 = Math.max(...fzs);
      const sx = x1 > x0 ? Math.min(1, (hi - lo) / (x1 - x0)) : 1, sz = z1 > z0 ? Math.min(1, (2 * hw) / (z1 - z0)) : 1;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, fit = L.map(c => [c[0], c[1], (lo + hi) / 2 + (c[2] - cx) * sx, (c[3] - cz) * sz, c[4], c[5]]);
      const count = () => { let m = 0; for (let i = 0; i < fit.length; i++) for (let j = i + 1; j < fit.length; j++) if (Math.abs(fit[i][2] - fit[j][2]) < CREW_D && Math.abs(fit[i][3] - fit[j][3]) < CREW_W) m++; return m; };
      let n = count();
      // 省かない並び（三笠）で重なりが残るときは、重なった2人を、食い込みの浅い向き（前後か左右）へ半分ずつ離す。範囲の外へは出さない。
      // 三笠の海図室の前に廊下を作って屋根が前後3.4mに縮み、縮めるだけでは14人のうち1組が重なったため
      for (let it = 0; keepAll && n && it < 60; it++) {
        for (let i = 0; i < fit.length; i++) for (let j = i + 1; j < fit.length; j++) {
          const dx = fit[j][2] - fit[i][2], dz = fit[j][3] - fit[i][3], px = CREW_D - Math.abs(dx), pz = CREW_W - Math.abs(dz);
          if (px <= 0 || pz <= 0) continue;
          const k = px < pz ? 2 : 3, d = (Math.min(px, pz) + 0.02) / 2, sg = (k === 2 ? dx : dz) >= 0 ? 1 : -1;
          const cl = v => k === 2 ? Math.max(lo, Math.min(hi, v)) : Math.max(-hw, Math.min(hw, v));
          fit[i][k] = cl(fit[i][k] - sg * d); fit[j][k] = cl(fit[j][k] + sg * d);
        }
        n = count();
      }
      if (!n || keepAll || L.length <= 1) { crewOverlap = n; return fit; }
      L = L.slice(0, -1);
    }
  }
  // 同じ床（屋根かテラスか）に立つ人どうしで、幅 CREW_W×厚み CREW_D の箱（横を向く人は幅と厚みを入れ替える）が重なる組の数
  function crewBoxOverlap(list) {
    const box = c => Math.abs(c[4]) > 45 ? [CREW_W, CREW_D] : [CREW_D, CREW_W]; let m = 0;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], c = list[j]; if (!!a[6] !== !!c[6]) continue;
      const A = box(a), C = box(c);
      if (Math.abs(a[2] - c[2]) < (A[0] + C[0]) / 2 - 1e-6 && Math.abs(a[3] - c[3]) < (A[1] + C[1]) / 2 - 1e-6) m++;
    }
    return m;
  }
  // 艦橋と見張り台の人の動き: 役に合わせて、敵の艦・味方の列・行く手・まわりの海を見る。首を先に回し、首だけで足りない向きへは体も回す。
  // 敵が遠いとき、士官はときどき双眼鏡をのぞく。何をどれだけ見るか（重み）・時間・回る速さは、どれも見た目で決めた仮の値
  const LOOK_W = {      // [敵, 行く手, 味方の列, 司令長官（艦長）のほう, まわりの海]
    司令長官: [8, 1, 0.5, 0, 0.5], 司令官: [8, 1, 0.5, 0, 0.5], 参謀長: [6, 1, 1, 1, 1], 参謀: [6, 0.7, 1, 1, 1.3], 艦長: [6, 2.5, 1, 0, 0.5], 砲術長: [9, 0.5, 0, 0.5, 0.5], 砲術長附: [10, 0, 0, 0.3, 0.5], 測的係: [10, 0, 0, 0.3, 0.3],
    航海長: [2, 5, 2, 1, 1], 航海士: [2, 5, 1, 1, 1], 信号兵: [2, 0.5, 5, 1, 2], 伝令: [3, 0.7, 0.7, 3, 2], 見張り: [3, 0.5, 0.5, 0, 6] };
  const LOOK = { far: 25000, binoR: 2500, headMax: 62 * DEG, body: 50 * DEG, bodyV: 70 * DEG, headV: 170 * DEG };      // far: これより遠い敵は見えないものとする
  const LOOK_BINO = { 司令長官: 0.3, 司令官: 0.3, 参謀長: 0.35, 参謀: 0.45, 艦長: 0.35, 砲術長: 0.55, 砲術長附: 0.95, 測的係: 0.5, 航海長: 0.25, 見張り: 0.5 };      // 敵を見るときに双眼鏡をのぞく割合
  function raiseBino(L, k) {      // k: 0=胸に下げている 〜 1=目に当てている
    if (k === L.k) return; L.k = k;
    const on = k > 0; L.hang.bg.visible = L.hang.st.visible = !on; L.eye.bg.visible = on; L.eye.st.visible = k > 0.7;      // ひもは、目の前に来てから出す（途中は手と体で隠れる）
    if (!on) { L.p.pose({ hands: L.rest, snap: true }); return; }
    const a = clamp(k / 0.35, 0, 1), b = clamp((k - 0.35) / 0.65, 0, 1), q = b * b * (3 - 2 * b), cx = chestX + 0.03, cy = 1.24;
    const hx = 0.05 + (cx - 0.05) * a, hy = 0.95 + (cy - 0.95) * a, hz = 0.2 + (0.062 - 0.2) * a;      // 下ろした手 → 胸の双眼鏡 → 目の前
    const x = hx + (0.17 - hx) * q, y = hy + (1.575 - hy) * q;
    L.p.pose({ hands: [new THREE.Vector3(x, y, hz), new THREE.Vector3(x, y, -hz)], snap: true });
    L.eye.bg.position.lerpVectors(L.hang.at, L.eye.at, q); L.eye.bg.rotation.z = -0.12 + (Math.PI / 2 + 0.12) * q;
  }
  function pickLook(L, foe, mates, chief) {
    const w = (LOOK_W[L.role] || LOOK_W.伝令).slice(); if (!foe) w[0] = 0; if (!mates.length) w[2] = 0; if (!chief) w[3] = 0;
    let u = Math.random() * w.reduce((a, b) => a + b, 0), k = 0; while (k < 4 && (u -= w[k]) > 0) k++;
    L.goal = ['foe', 'bow', 'mate', 'chief', 'sea'][k]; L.off = rand(-6, 6) * DEG;
    L.t = k === 0 ? rand(5, 12) : k === 4 ? rand(5, 9) : rand(1.8, 4.5);
    if (k === 1) L.off = rand(-22, 22) * DEG;
    if (k === 2) L.mate = mates[Math.floor(Math.random() * mates.length)];
    if (k === 4) { L.off = L.base + rand(-55, 55) * DEG; L.sweep = rand(-9, 9) * DEG; }      // まわりの海: 立っている側を、ゆっくり見渡す
    L.up = k === 0 && hypot(foe.x - L.ship.x, foe.z - L.ship.z) > LOOK.binoR && Math.random() < (LOOK_BINO[L.role] || 0);
  }
  function updateCrew(dt) {
    const s = view.focus; if (!s || !s.alive || !s.crewFigs || !s.crewFigs.length) return;
    let foe = null, fd = LOOK.far; for (const q of byNavy[s.navy === 'jp' ? 'ru' : 'jp']) { if (!q.alive) continue; const d = hypot(q.x - s.x, q.z - s.z); if (d < fd) { fd = d; foe = q; } }
    const atPost = role => !(s.captain && role === '艦長') && !(s.admiral && /^(司令官|司令長官)$/.test(role));
    const mates = byNavy[s.navy].filter(q => q !== s && q.alive && hypot(q.x - s.x, q.z - s.z) < 4000), chief = s.crewFigs.find(f => !s.admiral && /^(司令長官|司令官)$/.test(f.userData.look.role)) || s.crewFigs.find(f => !s.captain && f.userData.look.role === '艦長');
    const to = q => wrap(Math.atan2(q.z - s.z, q.x - s.x) - s.th);
    for (const f of s.crewFigs) {
      const L = f.userData.look;
      f.visible = atPost(L.role);
      if (!f.visible) continue;
      if (L.body === null) { L.body = L.base = -f.rotation.y; L.ship = s; L.t = rand(0, 1.5); L.goal = foe ? 'foe' : 'bow'; L.off = 0; }
      L.t -= dt;
      if (L.t <= 0 || (L.goal === 'chief' && !chief) || (L.goal === 'foe' && !foe) || (L.goal === 'mate' && !L.mate.alive)) pickLook(L, foe, mates, chief && chief !== f && !f.userData.top ? chief : null);
      let g = L.off;
      if (L.goal === 'foe') g += to(foe); else if (L.goal === 'mate') g += to(L.mate);
      else if (L.goal === 'chief') g = Math.atan2(chief.position.z - f.position.z, chief.position.x - f.position.x);
      else if (L.goal === 'sea') { L.off += L.sweep * dt; g = L.off; }
      g = wrap(g);
      const d = wrap(g - L.body), use = L.up || L.k > 0;
      // 体: 双眼鏡のときは真っすぐ相手へ。そうでないときは、首だけで足りない分だけ回す。じっと敵を見ている間は、体もゆっくり向ける
      const want = use ? d : Math.abs(d) > LOOK.body ? d - Math.sign(d) * 22 * DEG : L.goal === 'foe' ? d * 0.6 : 0;
      const bv = Math.min(1, Math.abs(want) / (25 * DEG)) * LOOK.bodyV; L.body = wrap(L.body + clamp(want, -bv * dt, bv * dt));
      const hw = clamp(wrap(g - L.body), -LOOK.headMax, LOOK.headMax) * (1 - L.k), hv = Math.min(1, 0.05 + Math.abs(hw - L.head) / (20 * DEG)) * LOOK.headV; L.head += clamp(hw - L.head, -hv * dt, hv * dt);
      L.ph += dt; f.rotation.y = -L.body; L.p.head.rotation.y = -L.head; L.p.head.rotation.z = 0.02 * Math.sin(L.ph * 0.7);
      const up = L.up && L.goal === 'foe' && Math.abs(wrap(g - L.body)) < 14 * DEG;
      raiseBino(L, clamp(L.k + (up ? dt : L.up ? 0 : -dt) / 0.7, 0, 1));
    }
  }
  let crewTags = [], crewDropped = 0;
  function addCrew(s, key) {
    const b = s.model.bridge; if (!b) return;
    if (s.crewed) return; s.crewed = true;
    // 三笠は「三笠艦橋の図」の14人（名前入り）。ほかの艦は、艦長・航海長・砲術長と、将旗のある艦は司令官（司令長官）と参謀に、資料の名前を入れる。資料に無い人は役職だけ
    const cmd = OFFICERS[key], fl = flagOf(key), cap = cmd && cmd.captain;
    const named = c => { const r = c[0]; let p = null, role = r;
      if (r === '艦長') p = cap; else if (r === '航海長' || r === '砲術長') p = staffOf(key, r);
      else if (r === '司令官') { p = fl; if (fl && /司令長官/.test(fl.role)) role = '司令長官'; }
      else if (r === '参謀' && fl) p = ((cmd && cmd.staff) || []).find(q => /参謀/.test(q.role || '')) || null;
      return [role, cmdName(p), ...c.slice(2)]; };
    const base = key === 'mikasa' ? CREW_MIKASA : CREW_SHIP.concat(fl ? CREW_FLAG : []).map(named);
    // 三笠で bridge.wings（海図室の前の廊下と左右のテラス）があれば、CREW_MIKASA_WINGS の位置へ置く（一部の人はテラスに立つ）。無ければ今までどおり屋根の範囲に縮めて並べる
    const wingSpots = key === 'mikasa' && b.wings ? CREW_MIKASA_WINGS : null;
    const list = wingSpots ? base.map(c => { const w = wingSpots[c[1]]; return w ? [c[0], c[1], w[0], w[1], w[2], 0, w[3] || 0] : c; }) : fitCrewToArea(base, b.area, key === 'mikasa');
    if (wingSpots) crewOverlap = crewBoxOverlap(list);
    crewDropped = base.length - list.length;
    $('crew').textContent = ''; crewTags = [];
    for (const [index, [role, name, fx, fz, deg, crouch, onWing]] of list.entries()) {
      const f = makeFigure(s.navy, crouch, role, role === '信号兵' || name === '三浦忠' || name === '野口新蔵' || (role === '伝令' && !name), index);      // 水兵・信号兵は水兵帽
      f.position.set(b.x + fx, onWing ? b.wings.y : b.y, fz); f.rotation.y = -deg * DEG; f.userData.wing = !!onWing; f.userData.deg = deg;
      s.root.add(f); s.detail.push(f); (s.crewFigs || (s.crewFigs = [])).push(f);
      const t = document.createElement('div'); t.className = 'ct'; t.innerHTML = '<small></small><span></span>';
      t.firstChild.textContent = role; t.lastChild.textContent = name; $('crew').appendChild(t);
      crewTags.push({ fig: f, tag: t, h: 1.85 * f.scale.y });
    }
    addTopWatch(s);
  }
  // 見張り所（形のファイルの tops: 桶の形の見張り台）に見張りを1〜2人立たせる。tops のある艦だけ。
  //   立つ所は、桶の壁の内側（余白 CREW_MARGIN）で、柱（mast）と上り口の穴（hole）を避ける。人の箱は幅 CREW_W×厚み CREW_D（艦橋の人と同じ決まり）。
  //   候補は、穴の向きから見て左右120°と反対側（180°）。顔は桶の外へ向ける。入りきらない桶には立たせない
  //   余白 0.25m で1人も立てない小さな桶（朝日など）は、見張り台だけの仮の決まりとして余白を 0.15m に縮め、1人だけ立たせる
  function topWatchSpots(t, mg = CREW_MARGIN, nMax = 2) {
    const hw = CREW_W / 2, hd = CREW_D / 2, lim = t.r - mg, rp = Math.sqrt(Math.max(0, lim * lim - hw * hw)) - hd;      // 箱の外の角が壁から余白だけ内側に来る半径
    if (rp - hd < (t.mast || 0) + mg) return mg > TOP_MARGIN_MIN ? topWatchSpots(t, TOP_MARGIN_MIN, 1) : [];
    const h = t.hole, ah = h ? Math.atan2(h.z - t.z, h.x - t.x) : 0, out = [];
    for (const da of [2 * Math.PI / 3, -2 * Math.PI / 3, Math.PI]) {
      const a = ah + da, x = t.x + Math.cos(a) * rp, z = t.z + Math.sin(a) * rp;
      if (h && Math.hypot(x - h.x, z - h.z) < h.r + mg + Math.hypot(hw, hd)) continue;
      if (out.some(o => Math.hypot(o.x - x, o.z - z) < CREW_W + mg)) continue;
      out.push({ x, z, deg: a / DEG, mg });
      if (out.length >= nMax) break;
    }
    return out;
  }
  const TOP_MARGIN_MIN = 0.15;
  function addTopWatch(s) {
    for (const t of s.model.tops || []) for (const w of topWatchSpots(t)) {
      const f = makeFigure(s.navy, 0, '見張り', true);
      f.position.set(w.x, t.y, w.z); f.rotation.y = -w.deg * DEG; f.userData.top = t; f.userData.mg = w.mg;
      s.root.add(f); s.detail.push(f); (s.crewFigs || (s.crewFigs = [])).push(f);
    }
  }
  const crewV = new THREE.Vector3();
  function placeCrew(on) {
    if (!on) return;
    const w = window.innerWidth, h = window.innerHeight;
    for (const c of crewTags) {
      crewV.set(0, c.h / (c.fig.scale.y || 1), 0); c.fig.localToWorld(crewV); crewV.project(camera);
      const vis = c.fig.visible && crewV.z < 1 && Math.abs(crewV.x) < 1.05 && Math.abs(crewV.y) < 1.05;
      c.tag.style.display = vis ? '' : 'none';
      if (vis) c.tag.style.transform = `translate(${((crewV.x + 1) / 2 * w).toFixed(1)}px,${((1 - crewV.y) / 2 * h).toFixed(1)}px) translate(-50%,-100%)`;
    }
  }
  // 眺め方: out=外から / low=水面近くから / bridge=艦橋に立つ
  function setViewMode(m) {
    const s = view.focus; if (!s) return;
    if (m === 'bridge' && !s.model.bridge) m = 'out';
    view.mode = m === 'bridge' ? 'bridge' : 'orbit';
    if (m === 'out') { view.el = 12 * DEG; view.zoom = 1.0; }
    if (m === 'low') { view.el = 1.0 * DEG; view.zoom = 0.55; }
    if (m === 'bridge') {
      // 立ち始めの位置: 形のファイルの bridge.area（[後ろの端, 前の端, 片側の幅] m）があれば、その範囲の後ろ寄りの真ん中（マストの柱に立たないよう、後ろの端から0.6m前）。無ければ今までどおり (1.0, 0)
      // マストの柱が床の範囲にある艦で、立ち始めが柱のすぐ後ろになると、柱で前が見えない（出雲型）。そのときは柱の1.0m前に立つ
      const ar = s.model.bridge.area, mm0 = s.model.bridge.mast;
      let startPx = ar ? Math.min(ar[1] - 0.35, ar[0] + 0.35 + 0.6) : 1.0;
      if (ar && mm0 !== null && mm0 !== undefined && startPx < mm0 + 1.0 && startPx > mm0 - 1.6) startPx = Math.min(ar[1] - 0.35, mm0 + 1.0);
      view.by = 0; view.bp = -0.08; view.fov = 62; view.px = startPx; view.pz = 0;
      if (!s.detailed) loadDetail(s.model.id, det => { if (det && s.alive && view.focus === s && !s.detailed) { attachDetail(s, det); addCrew(s, s.key); } });      // 戦いの最中は、立った艦だけ細部と人を足す
    }
    viewSel = m;
    setBino(false);
    document.body.classList.toggle('onbridge', m === 'bridge');
    bridgeLabel();
    for (const b of $('viewSeg').children) b.classList.toggle('on', b.dataset.v === m);
  }
  function setBino(v) { view.bino = !!v && view.mode === 'bridge'; document.body.classList.toggle('bino', view.bino); $('binoBtn').classList.toggle('on', view.bino); }
  // 再現モードで艦を選んでいないとき、ボタンひとつで艦橋に立てる艦: その場面に三笠がいれば三笠、いなければ画面に入れている艦の先頭
  function tsBridgeShip() {
    const R = CFG.replay; if (!R || R.over || view.focus) return null;
    const cam = R.cam || ['mikasa'], ok = tsShips().filter(q => q.alive && q.model.bridge && cam.includes(q.key));
    return ok.find(q => q.key === 'mikasa') || cam.map(k => ok.find(q => q.key === k)).find(Boolean) || null;
  }
  function bridgeLabel() {
    const q = tsBridgeShip(); document.body.classList.toggle('canbridge', !!q);
    $('bridgeBtn').textContent = view.mode === 'bridge' ? '艦橋を降りる' : q ? tsName(q) + 'の艦橋に立つ' : '艦橋に立つ';
  }
  $('bridgeBtn').addEventListener('click', () => {
    const q = tsBridgeShip(); if (q) { focusShip(q); setViewMode('bridge'); bridgeLabel(); return; }
    if (CFG.replay) { CFG.replay.back = null; if (view.mode === 'bridge') { focusShip(null); bridgeLabel(); return; } }      // 再現モードでは、降りると全体の画面へ戻る
    setViewMode(view.mode === 'bridge' ? 'out' : 'bridge');
  });
  $('binoBtn').addEventListener('click', () => setBino(!view.bino));
  window.addEventListener('keydown', e => {
    if (view.mode !== 'bridge') return;
    if (e.key.startsWith('Arrow')) { walk[e.key] = true; e.preventDefault(); }
    if (e.key.toLowerCase() === 'b') setBino(!view.bino);
  });
  window.addEventListener('keyup', e => { walk[e.key] = false; });
  function showFacts(key, s) {
    const w = s.model.weapons, tally = cls => { const m = new Map(); for (const t of w.turrets) if (t.cls === cls) m.set(KIND[t.kind], (m.get(KIND[t.kind]) || 0) + 1); return [...m].map(([k, n]) => `${k} ${n}基`); };
    const sec = tally('sec');
    for (const [deck, label] of [['main', '主甲板'], ['upper', '上甲板']]) {
      const count = w.guns.filter(g => g.deck === deck).length;
      if (count) sec.push(label + ' ' + count + '門');
    }
    // 模型資料の口径。通常対戦の門数は既存の主砲・副砲の二群で集計する。
    const id = s.model.id;
    const medium = { nikolai: '23cm級・15cm級', ushakov: '12cm級', apraksin: '12cm級' };
    if (w.guns.length) sec.unshift(medium[id] || '15cm級');
    $('factName').textContent = SHIP[key][0];
    $('factRows').textContent = '';
    const inf = INFO[key] || ['', '', ''];
    for (const [k, v] of [['艦種', inf[0]], ['級', inf[1]], ['竣工', inf[2] + '年'], ['全長', s.model.length + ' m'], ['幅', s.model.beam + ' m'], ['速力', SHIP[key][2] + ' ノット'], ['主砲', tally('main').join('、')], ['副砲', sec.join('、') || '—'], ['小口径砲', '外観のみ']]) {
      const r = document.createElement('div'); r.className = 'fr'; r.innerHTML = '<span></span><b></b>';
      r.firstChild.textContent = k; r.lastChild.textContent = v; $('factRows').appendChild(r);
    }
    // 艦長・将旗を掲げた人・幕僚（資料 research/commanders.json）。役職・階級・名前の順。確かさが high でない人には「（要確認）」
    const cmd = OFFICERS[key];
    if (cmd) {
      const h = document.createElement('div'); h.className = 'fh'; h.textContent = '指揮官と幕僚'; $('factRows').appendChild(h);
      const people = [...(cmd.flag || []).map(p => [p.role, p]), ['艦長', cmd.captain], ...(cmd.staff || []).map(p => [p.role, p])];
      for (const [role, p] of people) {
        if (!p) continue;
        // 役職の長い注記と出どころは欄に出さない。階級は日本語だけにする（ロシア側の「大佐（Captain 1st rank）」の英語やキリル文字は出さない）
        const r = document.createElement('div'); r.className = 'fp'; r.innerHTML = '<small></small><b></b>';
        const full = role || '', head = full.replace(/（[^）]*）/g, '').split('。')[0], note = full !== head ? full : '', rank = (p.rank || '').replace(/（[^）]*）/g, '').trim(), rankNote = (p.rank || '').match(/（([^）]*[ぁ-んァ-ヶ一-龠][^）]*)）/);      // 役職はかっこの中と「。」の後を除いた所。元の文は重ねたときの説明へ
        r.firstChild.textContent = [head, rank].filter(Boolean).join('・'); r.lastChild.textContent = p.name;
        const tip = [note, rankNote && '階級: ' + rankNote[1], p.fate].filter(Boolean).join('\n');
        if (tip) r.title = tip;
        if (/海戦の前に死去/.test(full)) { const m = document.createElement('i'); m.textContent = '海戦の前に死去'; r.lastChild.appendChild(m); }      // 資料の役職にある言葉をそのまま印にする（オスリャービャのフェルケルザム）
        if (p.confidence && p.confidence !== 'high') { const m = document.createElement('i'); m.textContent = '要確認'; m.title = '資料で確かめきれていない（research/commanders.md）'; r.lastChild.appendChild(m); }
        $('factRows').appendChild(r);
      }
    }
    for (const b of $('galleryList').querySelectorAll('button')) b.classList.toggle('on', b.dataset.key === key);
  }
  // 艦を眺めるモード。日本海海戦の主力24隻を隊列の順に並べて静かに進ませ（startBattle('fleetview')）、注目する艦だけを切り替える。
  // 艦隊は並べ直さない。細部（詳細版）は24隻すべてに付ける（船体の三角形が半分になって余裕ができたため。前は注目している艦だけだった）。艦橋の人は注目している艦にだけ付け、前に見ていた艦からは外す
  let viewSel = 'out';      // 下のボタンで選んでいる眺め方。注目する艦を替えても、この眺め方のまま
  function detachDetail(s) {
    for (const o of s.detail) { s.root.remove(o); o.traverse(m => { if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose(); }); }
    s.detail = []; s.flagMeshes = []; s.detailed = false; s.crewed = false; s.ropes = null;
  }
  // 艦橋の人だけを外す（細部はそのまま残す）
  function removeCrew(s) {
    const figs = s.crewFigs || [];
    for (const f of figs) s.root.remove(f);
    s.detail = s.detail.filter(o => !figs.includes(o)); s.crewFigs = []; s.crewed = false;
  }
  // 眺めるモードでは、24隻すべてに細部（詳細版：張り綱・手すり・旗など）を付ける（井内さん「眺めるモード、他の船の精細版で出してね」）。艦橋の人は注目している艦にだけ付け、前に見ていた艦からは外す
  function focusView(key) {
    const all = byNavy.jp.concat(byNavy.ru), s = all.find(q => q.key === key); if (!s) return;
    const prev = view.focus;
    if (prev && prev !== s) { removeCrew(prev); $('crew').textContent = ''; crewTags = []; }
    const rest = all.filter(q => q !== s && q.alive && !q.detailed), more = (q, next) => loadDetail(q.model.id, det => { if (det && CFG.view && q.alive && !q.detailed) attachDetail(q, det); if (next) setTimeout(next, 60); });
    if (!phone()) for (const q of rest) more(q);
    CFG.view = key; view.focus = s;
    if (!prev) { view.zoom = 1.0; view.el = 12 * DEG; view.az = Math.PI / 2 - (s.th + 0.9); }      // 最初は船首の斜め前から
    setViewMode(viewSel);
    showFacts(key, s);
    const nextOne = () => { const q = CFG.view && view.focus === s && rest.shift(); if (q) more(q, nextOne); };      // スマホでは、見ている艦を先に出し、ほかの艦は1隻ずつ足す（まとめて足すと、しばらく固まるため）
    loadDetail(s.model.id, det => { if (det && view.focus === s) { if (!s.detailed) attachDetail(s, det); addCrew(s, key); } if (phone()) setTimeout(nextOne, 60); });
    $('pickBtn').textContent = SHIP[key][0] + ' ▾';
  }
  function startView(key) {
    if (!CFG.view) {
      CFG.savedTime = CFG.timeScale; CFG.peace = true; CFG.timeScale = 4;                 // ゆっくり進ませる
      document.body.classList.add('viewing'); $('start').hidden = true; $('result').hidden = true;
      CFG.demoFire = CFG.fire; $('demoFire').value = CFG.demoFire;
      CFG.view = key; startBattle('fleetview');
      for (const f of divs) { f.ai = false; f.orderV = VIEW_FLEET.kn * KN; for (const s of f.ships) s.v = f.orderV; }
      orderLine.visible = false; viewSel = 'out'; view.focus = null;
      FleetSound.engine(0.5);
    }
    focusView(key);
  }
  function setDemoGuns(v) { CFG.demoGuns = !!v; $('demoFire').hidden = !v; $('gunBtn').classList.toggle('on', CFG.demoGuns); $('gunBtn').setAttribute('aria-pressed', String(CFG.demoGuns)); }
  function endView() {
    closeSheets(); setDemoGuns(false); CFG.view = null; CFG.peace = false; CFG.timeScale = CFG.savedTime; view.mode = 'orbit'; document.body.classList.remove('onbridge'); $('crew').textContent = ''; crewTags = [];
    document.body.classList.remove('viewing'); $('start').hidden = false;
    startBattle(pickN); running = false; orderLine.visible = false;
  }
  {
    const el = $('galleryList');
    // 一覧は隊列の順（SETUPS.fleetview の順）。隊の名前の見出しを入れる
    let side = 'jp';
    for (const d of SETUPS.fleetview) {
      const hd = document.createElement('div'); hd.className = d.navy === side ? 'gh' : 'gh brk'; side = d.navy; hd.textContent = (d.navy === 'jp' ? '日本 ' : 'ロシア ') + d.name; el.appendChild(hd);
      for (const key of d.ships) { const b = document.createElement('button'); b.type = 'button'; b.dataset.key = key; b.textContent = SHIP[key][0]; el.appendChild(b); }
    }
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { closeSheets(); startView(b.dataset.key); } });
    $('viewBtn').addEventListener('click', () => { FleetSound.resume(); startView('mikasa'); });
    $('viewBack').addEventListener('click', endView);
    $('demoFire').addEventListener('change', e => { CFG.demoFire = e.target.value; });
    $('gunBtn').addEventListener('click', () => setDemoGuns(!CFG.demoGuns));
    $('viewSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setViewMode(b.dataset.v); });
  }

  // ---------- まわす ----------
  let last = performance.now(), hudT = 0;
  function frame(now) {
    tuneQuality(now - last);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    step(dt);
    animateSea(dt);
    updateCrew(dt);
    updateCamera(dt);
    updateShadow();
    hudT += dt; if (hudT > 0.2) { hudT = 0; updateHud(); bridgeLabel(); layoutPhone(); }
    placeTags();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  resize();
  startBattle(CFG.n); running = false; orderLine.visible = false;   // 出撃前は、艦隊を並べた絵を背景に見せる
  layoutPhone(); updateCamera(1); updateHud(); updateShadow();
  requestAnimationFrame(frame);
  $('goBtn').textContent = '出撃'; $('goBtn').disabled = $('tsBtn').disabled = $('viewBtn').disabled = false;      // 読み込みが終わるまでは、押せないようにしてある（index.html）

  // 確認用（自動の検査から使う）
  window.__fleet = {
    cfg: CFG, demoGuns: setDemoGuns, dbgHide(w) { for (const f of divs) for (const q of f.ships) { q.wake.visible = !(w & 1); const g = q.wake.geometry; if (w & 8) g.setDrawRange(0, g.userData.nWake); } skyDome.visible = !(w & 2); particlesHide = !!(w & 4); },
    gaze: () => (view.focus && view.focus.crewFigs || []).map(f => { const L = f.userData.look; return [L.role, L.goal, Math.round((L.body + L.head) / DEG), +L.k.toFixed(2)]; }), crewStep: dt => updateCrew(dt),      // 確認用: 艦橋の人が何を見ているか（見る相手・艦首からの向き°・双眼鏡）
    bridgeMast: () => (view.focus ? view.focus.model.bridge.mast : undefined),
    atm: ATM, sky: (h, c) => setSky(h, c),
    // 確認用: n コマ分を、実時間を待たずに続けて動かして描き、1コマあたりのミリ秒を返す（最後に描画の終わりを待つ）。コマ数の前後比べに使う
    bench(n = 60) {
      const gl = renderer.getContext(), px = new Uint8Array(4); simQuiet = true;
      const t0 = performance.now();
      for (let i = 0; i < n; i++) { step(1 / 30); animateSea(1 / 30); updateCamera(1 / 30); updateShadow(); renderer.render(scene, camera); }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      simQuiet = false; return +((performance.now() - t0) / n).toFixed(2);
    },
    shadow: v => { if (v !== undefined) setShadowOn(v); return shadowOn; },      // 確認用: 影 あり／なし の切り替えと状態取得
    // 確認用: 艦 side/i の煙突それぞれの口の真上（口から上へ0〜30m・横に半径6m。実寸）にある粒の数と、不透明度の和。柱を出した回数・捨てた回数（呼ぶたびに0に戻す）
    smokeCol(side, i, top = 30, rad = 6) {
      const s = byNavy[side][i], S = CFG.shipScale, ct = Math.cos(s.th), st = Math.sin(s.th), out = { funnels: [], puff: SMOKE_STAT.puff, drop: SMOKE_STAT.drop, band: SMOKE_STAT.band, bandLost: +SMOKE_STAT.bandLost.toFixed(1), particles: P.n };
      SMOKE_STAT.puff = SMOKE_STAT.drop = SMOKE_STAT.band = SMOKE_STAT.bandLost = 0;
      for (const fn of s.model.funnels) {
        const fx = s.x + (fn.x * ct - fn.z * st) * S, fz = s.z + (fn.x * st + fn.z * ct) * S, fy = fn.y * S; let n = 0, a = 0;
        for (let k = 0; k < P.n; k++) { const dy = P.x[k * 3 + 1] - fy; if (dy < 0 || dy > top * S) continue; if (Math.hypot(P.x[k * 3] - fx, P.x[k * 3 + 2] - fz) > rad * S) continue; n++; a += P.c[k * 4 + 3] * (P.life[k] / P.max[k]); }
        out.funnels.push({ n, a: +a.toFixed(2) });
      }
      return out;
    },
    info: () => ({ calls: renderer.info.render.calls, tris: renderer.info.render.triangles, particles: P.n, pmax: PMAX }),      // 確認用: particles は今の粒の数（PMAX-600 を超えると新しい粒が出なくなる）      // 確認用: 1コマの描画の回数と三角形の数
    // 確認用: 砲塔 ti の k 本目の砲身の先（砲口）の、いまの世界の位置。反動で下がっている分は戻した位置。shellStarts は、飛んでいる砲弾が出た位置
    tip(side, i, ti, k = 0) { const s = byNavy[side][i], t = s.turrets[ti], v = new THREE.Vector3(t.len, 0, t.barrels > 1 ? (k ? t.gap : -t.gap) : 0); s.group.updateMatrixWorld(true); t.pivot.updateWorldMatrix(true, false); t.pivot.localToWorld(v); return [v.x, v.y, v.z]; },
    shellCam: () => { let d = 1e9; for (const q of shells) { if (q.t < 0) continue; const u = q.t / q.T, e = shellEnd(q); const p = new THREE.Vector3(q.x0 + (e.x - q.x0) * u, q.y0 + (e.y - q.y0) * u + 4 * q.h * u * (1 - u), q.z0 + (e.z - q.z0) * u); const dd = p.distanceTo(camera.position); p.project(camera); if (p.z < 1 && Math.abs(p.x) < 0.85 && Math.abs(p.y) < 0.85) d = Math.min(d, dd); } return Math.round(d); },      // 確認用: 画面の中（端を除く）に写っている、飛んでいる弾のカメラからの最短距離
    shellPx() { const sa = pSize.array, pa = pPos.array, n = pGeo.drawRange.count, v = new THREE.Vector3(); let m = 0, dm = 0; const sc = pMat.uniforms.scale.value; for (let i = firstShellPoint; i < n; i++) { v.set(pa[i * 3], pa[i * 3 + 1], pa[i * 3 + 2]).applyMatrix4(camera.matrixWorldInverse); const d = -v.z; if (d <= 0) continue; const px = sa[i] * sc / d; if (px > m) { m = px; dm = d; } } return { maxPx: +m.toFixed(1), at: Math.round(dm), H: renderer.getDrawingBufferSize(new THREE.Vector2()).y }; },      // 確認用: 飛んでいる弾の光の、画面での最大の大きさ（px）とそのカメラからの距離
    ts: () => ({ on: !!CFG.replay, clock, scene: CFG.replay ? CFG.replay.scene : null, over: !!(CFG.replay && CFG.replay.over), log: CFG.replay ? CFG.replay.log : [], result: CFG.replay && CFG.replay.result || null, st: { jp: byNavy.jp.map(q => q.st || ''), ru: byNavy.ru.map(q => q.st || '') }, keys: { jp: byNavy.jp.map(q => q.key), ru: byNavy.ru.map(q => q.key) }, alive: { jp: byNavy.jp.filter(q => q.alive).length, ru: byNavy.ru.filter(q => q.alive).length, ruNames: byNavy.ru.filter(q => !q.alive).map(q => q.name) }, nearest: (() => { const l = fleets[FOE].line.find(q => q.alive); if (!l) return null; let m = Infinity, nm = ''; for (const q of byNavy.jp) if (q.alive) { const d = Math.hypot(q.x - l.x, q.z - l.z); if (d < m) { m = d; nm = q.name; } } return [Math.round(m), nm]; })(), ruLead: (q => q ? [q.x, q.z, q.th, q.name || q.key || ''] : null)(fleets[FOE].line.find(q => q.alive)), jam: byNavy.ru.map(q => !!q.jam), shells: { jp: shells.filter(q => q.from && q.from.navy === 'jp').length, ru: shells.filter(q => q.from && q.from.navy === 'ru').length }, jp: byNavy.jp.map(q => [q.x, q.z, q.th]), ru: byNavy.ru.map(q => [q.x, q.z, q.th]) }),      // 確認用: 再現モードの時刻（13:39 からの秒）と全艦の位置・向き
    nearParticles(side, i, R = 400) { const s = byNavy[side][i], out = []; for (let k = 0; k < P.n; k++) { const dx = P.x[k * 3] - s.x, dz = P.x[k * 3 + 2] - s.z; if (Math.hypot(dx, dz) > R * CFG.shipScale) continue; out.push({ dx: Math.round(dx), dy: Math.round(P.x[k * 3 + 1]), dz: Math.round(dz), age: +(1 - P.life[k] / P.max[k]).toFixed(3), s: Math.round(P.s0[k] + (P.s1[k] - P.s0[k]) * (1 - P.life[k] / P.max[k])), a: +P.c[k * 4 + 3].toFixed(2), dr: P.dr[k], ra: P.ra[k], vx: Math.round(P.v[k * 3]), vy: Math.round(P.v[k * 3 + 1]), vz: Math.round(P.v[k * 3 + 2]) }); } return out; },      // 確認用: 艦の近くの粒（煙の調べ用）
    shellStarts: () => shells.map(q => [q.x0, q.y0, q.z0]),
    // 確認用: 艦 side/i が撃って飛んでいる弾の出た位置と、いまの砲口の位置を、どちらもその艦から見た位置（前 x・横 z・高さ y、m）にして同じコマで返す。
    // 弾は撃った瞬間の艦の位置と向きで、砲口はいまの艦の位置と向きで直すので、撃ってから読むまでに艦が進んでもずれない
    muzzleGap(side, i) {
      const s = byNavy[side][i], S = CFG.shipScale, loc = (x, y, z, sx, sz, th) => { const dx = x - sx, dz = z - sz, c = Math.cos(th), n = Math.sin(th); return [(dx * c + dz * n) / S, y / S, (-dx * n + dz * c) / S]; };
      const starts = shells.filter(q => q.from === s && q.fx !== undefined).map(q => loc(q.x0, q.y0, q.z0, q.fx, q.fz, q.fth));
      const tips = []; for (let ti = 0; ti < s.turrets.length; ti++) for (const k of [0, 1]) { const t = this.tip(side, i, ti, k); tips.push(loc(t[0], t[1], t[2], s.x, s.z, s.th)); }
      return { starts, tips };
    },
    // 砲の上下と反動の確認用: 艦 side/i の砲塔（回る順）と砲郭の副砲の、いまの仰角（°）・反動で下がっている量（m）・向き（°）
    guns(side, i) { const s = byNavy[side][i]; return { turrets: s.turrets.map(t => ({ main: t.main, alive: t.alive, el: +(t.el / DEG).toFixed(2), rec: +(-t.bar.position.x).toFixed(3), recT: +t.recT.toFixed(2), a: +(t.a / DEG).toFixed(1), range: t.range, maxEl: +(t.maxEl / DEG).toFixed(1), barrels: !!t.bar.geometry })), guns: s.guns.map(g => ({ alive: g.alive, el: +(g.el / DEG).toFixed(2), rec: +(-g.bar.position.x).toFixed(3), recT: +g.recT.toFixed(2), aim: +(g.aim / DEG).toFixed(1) })) }; }, view, start: n => { $('start').hidden = true; startBattle(n); }, course: deg => orderCourse(Math.atan2(-Math.cos(deg * DEG), Math.sin(deg * DEG))), speed: orderSpeed,
    advance(sec) { simQuiet = true; for (let t = 0; t < sec; t += 1 / 30) step(1 / 30); simQuiet = false; updateHud(); },   // 早送りの間は音を出さない
    sound: () => FleetSound.state(),
    bearing: deg => bearing(leaderOf(fleets[ME]), deg * DEG),      // 艦首から deg°（＋が右舷）の向きへ撃てる砲の数
    turn: v => setTurn(v), fire: v => setFire(v),
    look: key => startView(key), viewMode: m => setViewMode(m), crew: () => crewTags.map(c => c.tag.textContent),
    // 確認用: 艦橋に立つ人それぞれの、床の基準の位置から見た (前へm, 右舷へm) と、艦橋の床の範囲（bridge.area）・省いた人数
    topWatch: () => { const s = view.focus; if (!s) return null; return (s.crewFigs || []).filter(f => f.userData.top).map(f => { const t = f.userData.top; return { mg: f.userData.mg, x: +f.position.x.toFixed(2), z: +f.position.z.toFixed(2), y: f.position.y, topY: t.y, d: +Math.hypot(f.position.x - t.x, f.position.z - t.z).toFixed(2), r: t.r, hole: t.hole ? +Math.hypot(f.position.x - t.hole.x, f.position.z - t.hole.z).toFixed(2) : null }; }); },
    crewPos: () => ({ pos: crewTags.map(c => { const b = view.focus.model.bridge; return [+(c.fig.position.x - b.x).toFixed(2), +c.fig.position.z.toFixed(2)]; }), wing: crewTags.map(c => c.fig.userData.wing ? 1 : 0), deg: crewTags.map(c => c.fig.userData.deg), wings: view.focus && view.focus.model.bridge.wings, area: view.focus && view.focus.model.bridge.area, dropped: crewDropped, overlap: crewOverlap }),
    focus: (side, i) => focusShip(byNavy[side][i]), bino: v => setBino(v), aim(side, i) { const s = view.focus, t = byNavy[side][i]; view.by = wrap(Math.atan2(t.z - s.z, t.x - s.x) - s.th); view.bp = -0.012; }, walkTo: (x, z) => { view.px = x; view.pz = z; }, detail: () => { const s = view.focus, all = divs.flatMap(f => f.ships), foe = all.filter(q => q.navy !== s.navy).map(q => hypot(q.x - s.x, q.z - s.z)); return { view: CFG.view, focus: s.key, detailed: !!s.detailed, objects: s.detail.length, flags: s.flagMeshes.length, kn: +(s.v / KN).toFixed(1), ships: all.length, detailedShips: all.filter(q => q.detailed).length, crewShips: all.filter(q => q.crewed).length, divs: divs.map(f => [f.name, f.ships.map(q => q.key)]), foeNear: Math.round(Math.min(...foe)), foeFar: Math.round(Math.max(...foe)), moving: all.every(q => q.v > 3 * KN) }; },
    splash(side, i, a, l, cal) { const t = byNavy[side][i], S = CFG.shipScale, c = Math.cos(t.th), n = Math.sin(t.th); waterColumn(t.x + (a * c - l * n) * S, t.z + (a * n + l * c) * S, cal / 30); return P.n; },      // 確認用: 艦 side/i から前へ a・右舷へ l（実寸 m）の所に、口径 cal cm の水柱を立てる
    sink(side, i) { const t = byNavy[side][i]; t.hp = 0; t.alive = false; },
    hp(side, i, v) { byNavy[side][i].hp = v; },
    jam(side, i, T = 240, dir) { jamRudder(byNavy[side][i], T, dir); },
    // 確認用: 生きている艦それぞれの、画面の上の位置（px）と、パネルに隠れない範囲（area）。スマホの幅で両艦隊が画面に入っているかを見る（tools/check_phone.py）
    screen() {
      const w = window.innerWidth, h = window.innerHeight, v = new THREE.Vector3(), out = { w, h, phone: phone(), area: { l: Math.round(area.l), r: Math.round(area.r), t: Math.round(area.t), b: Math.round(area.b) }, jp: [], ru: [] };
      camera.updateMatrixWorld(true);
      for (const id of ['jp', 'ru']) for (const q of byNavy[id]) { if (!q.alive) continue; v.set(q.x, 0, q.z).project(camera); out[id].push([Math.round((v.x + 1) / 2 * w), Math.round((1 - v.y) / 2 * h), v.z < 1 ? 1 : 0]); }
      return out;
    },
    state() {
      const f = id => byNavy[id].map(s => ({ name: s.name, div: s.fleet.id, x: Math.round(s.x), z: Math.round(s.z), course: compass(s.th), kn: +(s.v / KN).toFixed(1), hp: +s.hp.toFixed(1), maxHp: s.maxHp, armor: s.armor, alive: s.alive, main: s.bearMain, sec: s.bearSec, turrets: s.turrets.filter(t => t.alive).length, guns: s.guns.filter(g => g.alive).length, sol: +s.sol.toFixed(2), mainFire: s.turrets.filter(u => u.main).map(u => Math.round(u.lastFire)), mainRounds: s.turrets.filter(u => u.main).map(u => isFinite(u.rounds) ? u.rounds : null), ranges: [s.rangeMain, s.rangeSec], beta: Math.round(s.beta / DEG), rose: !!(s.rose && s.rose.mesh.visible) }));
      const fl = q => { return { id: q.id, name: q.name, ai: q.ai, ahead: q.ahead ? q.ahead.id : null, flag: q.flag ? q.flag.name : null, crew: q.crew, k: q.k, maxKn: q.ships.map(x => +(x.vmaxBase / KN).toFixed(2)), fire: q.fireMode, gap: Math.round(q.cmdGap), mode: q.mode, order: compass(q.orderTh), line: q.line.map(x => x.name), out: q.ships.filter(x => x.alive && x.out).map(x => x.name), jam: q.ships.filter(x => x.alive && x.jam).map(x => x.name) }; };
      return { clock: Math.round(clock), running, ended, order: compass(fleets.jp.orderTh), fleet: { jp: fl(fleets.jp), ru: fl(fleets.ru) }, divs: divs.map(fl), jp: f('jp'), ru: f('ru'), shells: shells.length, particles: P.n, errs };
    },
  };
})();
