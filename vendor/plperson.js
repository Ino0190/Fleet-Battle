// 人の 3D。腕と脚は、平安京の「鞠の童」と同じ仕組み(ゴムの曲げ)で動かす:
//  付け根から手首(足首)までを 1 本の筒にして、肘(膝)の関節は筒を丸ごと回さず、頂点ごとに重みを掛けてしならせる。
//  重み w = 筒の軸の上の位置 t(付け根 0・先 1)が、肘の前後 ±0.17 でなめらかに 0 → 1 になる値。頂点を「w × 肘の角度」だけ肘のまわりに回す。
//  手(足)をどこへ持っていくかを渡すと、肘(膝)の角度と付け根の向きを決める(2 本の骨の逆運動学)。
//  向き: 人の前が +x、上が +y、左右が z。足もとの真ん中が原点。単位は m。vendor/three.min.js が先に読み込まれていること。
//  使い方: const p = PLPerson.create({ body, legs, skin }); 親.add(p.g); p.pose({ hands: [左の的, 右の的], walk: 歩みの位相, stride: 歩幅 });
(function (root) {
  const THREE = root.THREE, V3 = THREE.Vector3, BEND = 0.17;
  const smooth = (t, a, b) => { const x = Math.max(0, Math.min(1, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

  // 1 本の筒。休みの形は、付け根を原点にして -y へ長さ L。r0 = 付け根の半径、r1 = 先の半径、te = 肘(膝)の位置(0..1)
  function limb(L, te, r0, r1, material) {
    const pts = [], cap = 4, body = 18;
    for (let i = 0; i <= cap; i++) { const a = i / cap * Math.PI / 2; pts.push(new THREE.Vector2(Math.max(1e-4, r0 * Math.sin(a)), r0 * Math.cos(a))); }
    for (let i = 1; i <= body; i++) { const t = i / body; pts.push(new THREE.Vector2(r0 + (r1 - r0) * t, -L * t)); }
    for (let i = 1; i <= cap; i++) { const a = i / cap * Math.PI / 2; pts.push(new THREE.Vector2(Math.max(1e-4, r1 * Math.cos(a)), -L - r1 * Math.sin(a))); }
    pts.reverse();   // 🚫 上から下へ並べたままだと面が裏返り、筒が外形線の黒い殻だけに見えた(LatheGeometry は下から上へ並べる)
    const geo = new THREE.LatheGeometry(pts, 12), pos = geo.getAttribute('position'), nor = geo.getAttribute('normal');
    const rp = Float32Array.from(pos.array), rn = Float32Array.from(nor.array), w = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) w[i] = smooth(-rp[i * 3 + 1] / L, te - BEND, te + BEND);
    geo.boundingSphere = new THREE.Sphere(new V3(), L + Math.max(r0, r1) + 0.02);   // どんな姿でも付け根から L の中にある
    geo.userData.olLive = true;                                                     // 外形線は、動いたあとの法線で押し出す(ploutline.js)
    const mesh = new THREE.Mesh(geo, material); mesh.castShadow = true;
    const L1 = L * te, L2 = L - L1, q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), m = new THREE.Matrix4(), dir = new V3(), wb = new V3(), e = new V3(), pp = new V3(), cr = new V3();
    const api = { mesh, L, end: new V3(), fore: new V3(), flex: 0,
      // S = 付け根の位置、T = 手首(足首)を持っていく先、pole = 肘(膝)を向けたい向き。どれも親の座標
      set(S, T, pole) {
        dir.copy(T).sub(S); let d = dir.length(); if (d < 1e-6) { dir.set(0, -1, 0); d = 1e-6; } else dir.multiplyScalar(1 / d);
        d = Math.max(Math.abs(L1 - L2) + 1e-3, Math.min(L1 + L2 - 1e-4, d));
        const phi = Math.acos(Math.max(-1, Math.min(1, (d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2))));   // 肘の曲げ(0 = まっすぐ)
        wb.set(L2 * Math.sin(phi), -L1 - L2 * Math.cos(phi), 0).multiplyScalar(1 / d); q.setFromUnitVectors(wb, dir);
        e.set(0, -L1, 0).applyQuaternion(q); e.addScaledVector(dir, -e.dot(dir)); pp.copy(pole).addScaledVector(dir, -pole.dot(dir));
        if (e.lengthSq() > 1e-10 && pp.lengthSq() > 1e-10) { const psi = Math.atan2(dir.dot(cr.crossVectors(e, pp)), e.dot(pp)); q2.setFromAxisAngle(dir, psi); q.premultiply(q2); }
        m.makeRotationFromQuaternion(q); const M = m.elements, P = pos.array, N = nor.array;
        for (let i = 0, k = 0; i < w.length; i++, k += 3) { const a = w[i] * phi, c = Math.cos(a), s = Math.sin(a);
          const x0 = rp[k], y0 = rp[k + 1] + L1, z = rp[k + 2], x = x0 * c - y0 * s, y = x0 * s + y0 * c - L1;
          P[k] = M[0] * x + M[4] * y + M[8] * z; P[k + 1] = M[1] * x + M[5] * y + M[9] * z; P[k + 2] = M[2] * x + M[6] * y + M[10] * z;
          const nx0 = rn[k], ny0 = rn[k + 1], nz = rn[k + 2], nx = nx0 * c - ny0 * s, ny = nx0 * s + ny0 * c;
          N[k] = M[0] * nx + M[4] * ny + M[8] * nz; N[k + 1] = M[1] * nx + M[5] * ny + M[9] * nz; N[k + 2] = M[2] * nx + M[6] * ny + M[10] * nz; }
        pos.needsUpdate = true; nor.needsUpdate = true; mesh.position.copy(S);
        api.flex = phi; api.end.copy(S).addScaledVector(dir, d); api.fore.set(Math.sin(phi), -Math.cos(phi), 0).applyQuaternion(q);   // 手首の位置と、前腕(すね)の向き
        return api; } };
    return api;
  }

  // 胴。腰の上から首の付け根までを 1 つの形にして、腕や脚と同じ仕組みで腰のすぐ上(y 1.03〜1.21)だけをしならせて前かがみにする。
  //  裾は腰の上のほう(y 0.97〜1.04)にかぶせ、腰より少しだけ広くする(井内さん「上着が腰の方にも被っているべきかな」)。裾の下は内側へ巻き込んで閉じる。
  //  腰(ズボンの上の部分)は、裾の下に高さ 17 cm ぶん見える(井内さん「腰がもうちょっと見えるといいな」＝高さのこと)
  //  形は 2 つを合わせた 1 つの面(井内さん「両腕の間をハンガーみたいに繋げられる？そのハンガー部分が胴体と一体化しているイメージ」):
  //   ① 体: 回転体(下から 裾 → くびれ → 胸 → 首の付け根)を、前後に 0.58 倍に潰したもの(「胴体は少し前後が狭いと人っぽさが出るかも」)
  //   ② ハンガー: 左の肩(腕の付け根)から首の下を通って右の肩へ渡る、への字の筒。両端は腕の付け根と同じ太さ
  //  高さごとに、中心から外へ見て①か②のいちばん外の所を面にする＝継ぎ目のない 1 つの形になり、外形線も 1 つになる
  const PV = 1.09, SHY = 1.365, HEADY = 1.60;      // 前かがみの支点の高さ、肩(腕の付け根)の高さ、頭の部品の原点の高さ
  // 体つき。m = 男の人、f = 女の人(井内さん「男の人だよね？女性も作れる？」)。女の人は、背を 0.93 倍にし、肩幅を狭く、くびれを細く、腕と脚を細くする。腰の幅は同じ。
  //  髪は、もみあげを細く長く、えり足を低くして、後ろで 1 つに結んだ髪(tail)を下げる。
  //  shz = 肩の左右の位置、hw・lr = 脚の左右の位置と太さ、arm = 腕の付け根と手首の太さ、prof = 胴の輪郭(高さ, 半径)、side = もみあげの [下の端の高さ, 幅の半分]、nape = えり足の高さ
  const BUILD = {
    m: { key: 'm', scale: 1, shz: 0.2, hw: 0.085, lr: 0.072, arm: [0.045, 0.05], hand: 0.055, ankle: 0.052, side: [-0.022, 0.16], nape: -0.046, tail: 0,
      prof: [[0.972, 0.15], [0.985, 0.166], [1.04, 0.163], [1.11, 0.15], [1.22, 0.172], [1.30, 0.184], [1.36, 0.176], [1.40, 0.146], [1.43, 0.10], [1.455, 0.06], [1.47, 0.02]] },
    f: { key: 'f', scale: 0.93, shz: 0.172, hw: 0.091, lr: 0.066, arm: [0.038, 0.043], hand: 0.048, ankle: 0.046, side: [-0.052, 0.09], nape: -0.088, tail: 0.19,
      prof: [[0.972, 0.15], [0.985, 0.166], [1.04, 0.160], [1.11, 0.130], [1.22, 0.156], [1.30, 0.164], [1.36, 0.154], [1.40, 0.130], [1.43, 0.094], [1.455, 0.058], [1.47, 0.02]] } };
  const torsoRest = {};
  function torsoShape(b) {
    if (torsoRest[b.key]) return torsoRest[b.key];
    const K = 0.58, prof = b.prof, SHZ = b.shz;
    const sp = new THREE.SplineCurve(prof.map(q => new THREE.Vector2(q[1], q[0]))).getPoints(220);
    const R = y => { if (y <= sp[0].y) return sp[0].x; for (let k = 1; k < sp.length; k++) if (y <= sp[k].y) { const a = sp[k - 1], b = sp[k], f = (y - a.y) / Math.max(1e-9, b.y - a.y); return a.x + (b.x - a.x) * f; } return 0; };
    const hang = [[-SHZ, SHY], [-0.06, 1.398], [0, 1.402], [0.06, 1.398], [SHZ, SHY]];        // ハンガーの芯(z, y)。🚫 真ん中を y 1.424 まで上げたら、首が肩に埋まって見えた
    const inside = (x, y, z) => { const a = R(y); if (a > 1e-4 && (x / (a * K)) * (x / (a * K)) + (z / a) * (z / a) <= 1) return true;
      let best = 1e9, bz = 0; for (let k = 0; k + 1 < hang.length; k++) { const A = hang[k], B = hang[k + 1], dz = B[0] - A[0], dy = B[1] - A[1], f = Math.max(0, Math.min(1, ((z - A[0]) * dz + (y - A[1]) * dy) / (dz * dz + dy * dy))), qz = A[0] + dz * f, qy = A[1] + dy * f, d2 = (z - qz) * (z - qz) + (y - qy) * (y - qy); if (d2 < best) { best = d2; bz = qz; } }
      const rho = 0.047 + 0.006 * (1 - Math.min(1, Math.abs(bz) / SHZ)); return x * x + best <= rho * rho; };
    const ys = [], N = 44; for (let y = 0.972; y < 1.30; y += 0.02) ys.push(y); for (let y = 1.30; y <= 1.47; y += 0.006) ys.push(y);
    const pos = [], idx = [], ring = (y, f) => { for (let i = 0; i < N; i++) { const a = i / N * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a); let r = 0.34; while (r > 0.002 && !inside(cx * r, y, cz * r)) r -= 0.004;
      if (r > 0.002) { let lo = r, hi = r + 0.004; for (let q = 0; q < 12; q++) { const m = (lo + hi) / 2; if (inside(cx * m, y, cz * m)) lo = m; else hi = m; } r = lo; } else r = 0.002;
      pos.push(cx * r * f, y, cz * r * f); } };
    ring(0.972, 0.62); pos.forEach((v, k) => { if (k % 3 === 1) pos[k] = 0.994; });      // 裾の下: 内側へ巻き込む
    ys.forEach(y => ring(y, 1));
    { const n0 = pos.length - N * 3, yTop = pos[n0 + 1] + 0.003; for (let i = 0; i < N; i++) pos.push(pos[n0 + i * 3] * 0.02, yTop, pos[n0 + i * 3 + 2] * 0.02); }      // いちばん上を閉じる
    const M = pos.length / 3 / N; for (let k = 0; k + 1 < M; k++) for (let i = 0; i < N; i++) { const a = k * N + i, b = k * N + (i + 1) % N, c = a + N, d = b + N; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const probe = Math.floor(M / 2) * N + Math.round(N / 4);                                // 真ん中の高さの +z 側の点。法線が外を向いていなければ面を裏返す
    if (g.getAttribute('normal').getZ(probe) < 0) { for (let f = 0; f < idx.length; f += 3) { const t = idx[f + 1]; idx[f + 1] = idx[f + 2]; idx[f + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
    return torsoRest[b.key] = { pos: Float32Array.from(g.getAttribute('position').array), nor: Float32Array.from(g.getAttribute('normal').array), idx };
  }
  function torso(material, b) {
    const T = torsoShape(b), geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(T.pos), 3)); geo.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(T.nor), 3)); geo.setIndex(T.idx);
    const pos = geo.getAttribute('position'), nor = geo.getAttribute('normal'), rp = T.pos, rn = T.nor, w = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) w[i] = smooth(rp[i * 3 + 1], 1.03, 1.21);
    geo.boundingSphere = new THREE.Sphere(new V3(0, 1.15, 0), 0.75); geo.boundingBox = new THREE.Box3(new V3(-0.6, 0.9, -0.6), new V3(0.6, 1.6, 0.6)); geo.userData.olLive = true;
    const mesh = new THREE.Mesh(geo, material); mesh.castShadow = true;
    return { mesh, bend(lean) { const P = pos.array, N = nor.array;
      for (let i = 0, k = 0; i < w.length; i++, k += 3) { const a = -lean * w[i], c = Math.cos(a), sn = Math.sin(a), x = rp[k], y = rp[k + 1] - PV;
        P[k] = x * c - y * sn; P[k + 1] = x * sn + y * c + PV; N[k] = rn[k] * c - rn[k + 1] * sn; N[k + 1] = rn[k] * sn + rn[k + 1] * c; }
      pos.needsUpdate = true; nor.needsUpdate = true; } };
  }

  // 形を変えた球の法線を作り直す。継ぎ目とてっぺんの、同じ位置にある点の法線は平均してそろえる
  function weld(geo) {
    geo.computeVertexNormals(); const pos = geo.getAttribute('position'), nor = geo.getAttribute('normal'), sum = new Map(), key = i => Math.round(pos.getX(i) * 1e5) + ',' + Math.round(pos.getY(i) * 1e5) + ',' + Math.round(pos.getZ(i) * 1e5);
    for (let i = 0; i < pos.count; i++) { const q = sum.get(key(i)) || [0, 0, 0]; q[0] += nor.getX(i); q[1] += nor.getY(i); q[2] += nor.getZ(i); sum.set(key(i), q); }
    for (let i = 0; i < pos.count; i++) { const q = sum.get(key(i)), l = Math.hypot(q[0], q[1], q[2]) || 1; nor.setXYZ(i, q[0] / l, q[1] / l, q[2] / l); }
    geo.computeBoundingBox(); geo.computeBoundingSphere(); return geo;
  }
  // 頭: 逆さにしたタマゴの形。上が広く、下へ細くなって尖る。その尖った先を前へずらして顎にする
  //  (井内さん「逆タマゴ側で、尖っている部分を顎として前にずらすくらいでいいのでは」)。
  //  🚫 丸い頭蓋の玉に顔と顎をつないだ形(人の頭の描き方)も試したが、作り込みすぎだった。その前の、後頭部に張り出しを足した形は、後頭部が尖って見えた
  //  座標は頭の部品の中(前 +x・上 +y・左右 z)。いちばん幅のある高さが y=0、てっぺんが +0.112、顎の先が -0.148 で前へ 3.6 cm
  let headShape = null;
  function headGeo() {
    if (headShape) return headShape;
    const A = 0.106, B = 0.094, HT = 0.112, HB = 0.148, S = 0.036, geo = new THREE.SphereGeometry(1, 32, 24), pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) { const ux = pos.getX(i), uy = pos.getY(i), uz = pos.getZ(i);
      const t = Math.max(0, -uy), e = 1 - 0.28 * t * t;
      const y = uy * (uy >= 0 ? HT : HB), z = uz * B * e;
      let x = ux * A * e + S * Math.pow(t, 1.6);
      if (ux > 0) {
        // 同じ頭の面で鼻梁・鼻先・眼窩・頬・顎をつなぐ。単位は m。
        const relief = (cz, cy, rz, ry) => Math.exp(-(((Math.abs(z) - cz) / rz) ** 2 + ((y - cy) / ry) ** 2));
        x += ux * (0.019 * relief(0, -0.016, 0.015, 0.042) + 0.026 * relief(0, -0.040, 0.018, 0.015)
          - 0.009 * relief(0.035, 0.001, 0.018, 0.012) + 0.010 * relief(0.05, -0.034, 0.024, 0.023)
          + 0.008 * relief(0, -0.112, 0.032, 0.018));
      }
      pos.setXYZ(i, x, y, z);
    }
    return headShape = weld(geo);
  }
  // 手: 雰囲気だけの形(井内さん「人の手は作れる？雰囲気でいい」)。指 4 本をまとめた平たい板(ミトン)と、親指。指は動かない。
  //  部品の向き: 指先が -y、親指が +x、手のひらの厚みが z。原点は手首。大きさは k 倍
  let handShape = null;
  function handGeo() {
    if (handShape) return handShape;
    const mit = new THREE.SphereGeometry(1, 16, 12), pm = mit.getAttribute('position');
    for (let i = 0; i < pm.count; i++) { const x = pm.getX(i), y = pm.getY(i), z = pm.getZ(i), t = (1 - y) / 2; pm.setXYZ(i, x * (0.036 + 0.01 * Math.sin(Math.PI * Math.min(1, t * 1.15))), -0.085 + y * 0.085, z * (0.019 - 0.007 * t) - 0.012 * t * t); }      // 手首から指先へ: 幅は甲で広く、厚みは指先で薄く、指先を少し手のひら側へ曲げる
    const th = new THREE.SphereGeometry(1, 10, 8), pt = th.getAttribute('position');
    for (let i = 0; i < pt.count; i++) { const x = pt.getX(i), y = pt.getY(i), z = pt.getZ(i), c = Math.cos(-0.6), sn = Math.sin(-0.6), X = x * 0.014, Y = y * 0.034; pt.setXYZ(i, 0.044 + X * c - Y * sn, -0.052 + X * sn + Y * c, z * 0.013 - 0.006); }      // 親指: 甲の横から斜め前へ
    weld(mit); weld(th);
    return handShape = { mit, th };
  }
  // 帽子: 頭の上半分より少し大きい半球を、額の生えぎわが隠れる高さ(y 約 +0.033)までかぶせる。つばは別に付ける
  let capShape = null;
  function capGeo() {
    if (capShape) return capShape;
    const geo = new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, 1.30), pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) * 0.114, pos.getY(i) * 0.123, pos.getZ(i) * 0.102);
    return capShape = weld(geo);
  }
  // 頭の材質: 肌の材質の写しに、髪の色を面の上で塗る処理を足す。頭の部品の座標(前 +x・上 +y・左右 z、中心が原点)で決める
  function headMat(skin, hairColor, b) {
    const m = skin.clone(), U = { plHair: { value: hairColor.clone() }, plSide: { value: new THREE.Vector2(b.side[0], b.side[1]) }, plNape: { value: b.nape } };
    m.onBeforeCompile = sh => { sh.uniforms.plHair = U.plHair; sh.uniforms.plSide = U.plSide; sh.uniforms.plNape = U.plNape;
      sh.vertexShader = 'varying vec3 vHeadP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeadP = position;');
      sh.fragmentShader = 'varying vec3 vHeadP;\nuniform vec3 plHair;\nuniform vec2 plSide;\nuniform float plNape;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' +
        'float plA = atan(abs(vHeadP.z), vHeadP.x + 0.006);\n' +                                                   // 顔の正面 0 → 真横 π/2 → 真後ろ π
        'float plF = 0.062 + 0.004 * smoothstep(0.2, 0.65, plA) - 0.050 * smoothstep(0.68, 1.04, plA);\n' +    // 額の生えぎわ: 額の角で少し上がり、こめかみを斜めに下りて、もみあげへつながる
        'float plT = clamp(abs(plA - 1.15) / plSide.y, 0., 1.), plS = plSide.x + (0.078 - plSide.x) * pow(plT, 2.4);\n' +   // もみあげ: 耳の前で、下が丸い帯(細く長くすると、とげのように見える)
        'float plL = min(plS, plA < 1.15 ? plF : 0.032);\n' +                                                  // 耳の上は、耳のすぐ上を回る
        'if (plA > 1.72) plL = plNape + (0.032 - plNape) * (1. - smoothstep(1.72, 2.02, plA)) - 0.008 * smoothstep(2.3, 3.14, plA);\n' +   // 耳の後ろを回って下り、えり足は真ん中が少し低い
        'float plD = vHeadP.y - plL, plW = max(fwidth(plD), 1e-5);\n' +
        `if (vHeadP.x > 0.05) {
          vec2 eye = vec2((abs(vHeadP.z) - 0.034) / 0.013, (vHeadP.y + 0.002) / 0.004);
          float lid = 1. - smoothstep(.65, 1.35, length(eye));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.47,.37,.30), lid * .75);
          diffuseColor.rgb = mix(diffuseColor.rgb, plHair, lid * (1. - smoothstep(.18,.50,abs(eye.x))) * .85);
          float brow = length(vec2(eye.x * .76, (vHeadP.y - .011 + .003 * eye.x * eye.x) / .003));
          diffuseColor.rgb = mix(diffuseColor.rgb, plHair, .63 * (1. - smoothstep(.6,1.4,brow)));
          float mouth = length(vec2(vHeadP.z / .024, (vHeadP.y + .083 - .002 * cos(vHeadP.z * 120.)) / .0028));
          diffuseColor.rgb *= 1. - vec3(.23,.43,.40) * (1. - smoothstep(.5,1.35,mouth));
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, plHair, smoothstep(-plW, plW, plD));`); };
    m.customProgramCacheKey = () => 'plHeadPaint'; return m;
  }
  // 靴: 上半分の球を、長さ 27 cm・幅 12〜13 cm に伸ばし、かかとの側を高く(9.5 cm)、つま先の側を低く(5.5 cm)する。足首(半径 5.2 cm)より幅を広くして、ズボンの裾から靴が見えるようにする(井内さん「靴も丸みをつけたいね」)。底は y=0、足首の真下が原点
  function shoeGeo() {
    const geo = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), k = x * 0.5 + 0.5; pos.setXYZ(i, x * 0.135 + 0.05, pos.getY(i) * (0.095 - 0.04 * k * k), pos.getZ(i) * (0.06 + 0.006 * k)); }
    return weld(geo);
  }

  // 腰: 左右の脚の筒をそのまま上へ延ばし、あいだを埋めた形。上から見た輪郭は、脚の円(半径 LR、中心 z=±HW)2 つを直線でつないだ小判形。
  //  y0(股)から y1(腰の上)まで立ち上げ、上下のふちだけ小さく丸める(re)。脚の外側とは段差なしにつながり、横へは広がらない
  function hipGeo(HW, LR, y0, y1, re) {
    const n = 10, ring = [], prof = [[y0, 0.002]], q = 5;
    for (let i = 0; i <= n; i++) { const a = i / n * Math.PI; ring.push([Math.cos(a), Math.sin(a), 1]); }            // +z 側の半円
    for (let i = 0; i <= n; i++) { const a = Math.PI + i / n * Math.PI; ring.push([Math.cos(a), Math.sin(a), -1]); }   // -z 側の半円
    for (let i = 0; i <= q; i++) { const a = i / q * Math.PI / 2; prof.push([y0 + re * (1 - Math.cos(a)), LR - re + re * Math.sin(a)]); }
    for (let i = 0; i <= q; i++) { const a = i / q * Math.PI / 2; prof.push([y1 - re + re * Math.sin(a), LR - re + re * Math.cos(a)]); }
    prof.push([y1, 0.002]);
    const m = ring.length, pos = [], idx = [];
    prof.forEach(pr => ring.forEach(r => pos.push(pr[1] * r[0], pr[0], r[2] * HW + pr[1] * r[1])));
    for (let k = 0; k + 1 < prof.length; k++) for (let i = 0; i < m; i++) { const a = k * m + i, b = k * m + (i + 1) % m, c = a + m, d = b + m; idx.push(a, c, b, b, c, d); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const mid = Math.floor(prof.length / 2) * m + Math.floor(n / 2);                                                   // +z 側のいちばん外の点。法線が外(+z)を向いていなければ、面の向きを裏返す
    if (geo.getAttribute('normal').getZ(mid) < 0) { for (let f = 0; f < idx.length; f += 3) { const t = idx[f + 1]; idx[f + 1] = idx[f + 2]; idx[f + 2] = t; } geo.setIndex(idx); geo.computeVertexNormals(); }
    geo.computeBoundingBox(); geo.computeBoundingSphere(); return geo;
  }

  // 人。opts: { body, legs, skin, shoes, hair, cap } は材質(無ければ既定の色。cap: false で帽子なし)、sex: 'm'(既定)か 'f'。身長は、男の人が約 1.71 m、女の人が約 1.59 m
  function create(opts) {
    opts = opts || {};
    const mk = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, metalness: 0.1 });
    const body = opts.body || mk(0x5f7fa6), legM = opts.legs || mk(0x3a4552), skin = opts.skin || mk(0xe9c9a8), shoeM = opts.shoes || mk(0x6a5646), hairM = opts.hair || mk(0x2b2623), shoe = shoeGeo();
    const b = BUILD[opts.sex === 'f' ? 'f' : 'm'], SHZ = b.shz, KS = 1 / b.scale;
    // g = 外へ渡す入れ物(足もとの真ん中が原点)。in0 = 体つきの倍率を掛けた中身。手の的などは g の座標で受け取り、中で倍率を戻す
    const g = new THREE.Group(), in0 = new THREE.Group(), CROTCH = 0.80, WAIST = 1.04, HIP = 0.85, HW = b.hw, LR = b.lr, up = new THREE.Group(); in0.scale.setScalar(b.scale); g.add(in0); up.position.y = PV; in0.add(up);     // up = 胸から上(前かがみで支点のまわりに回す)。首・頭・腕が乗る
    const add = (par, geo, mat, x, y, z) => { const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z); me.castShadow = true; par.add(me); return me; };
    const tr = torso(body, b); in0.add(tr.mesh);
    // 下半身は、U の字を伏せた形(井内さん「左右の脚が、腰のところで繋がって、Uの字を伏せたような下半身に」)。
    //  腰は、股(y 0.80)から腰の上(y 1.04)までの高さのある形。左右の脚の筒をそのまま上へ延ばしてあいだを埋めたもので、幅は脚の外側と同じ(横へは広げない)。
    //  🚫 1 版: 半分の輪でつなぎ、腰が丸く盛り上がった(「腰のUを伏せた部分のRは控えめがいいかも」)
    //  🚫 2 版: 脚と同じ太さの筒でつなぎ、シャツの裾を細くして腰を見せたら、腰が横に広がって見えた(「腰が横に広がってるけど、自分が言いたいのは腰の部分の高さ」)
    //  🚫 3 版: 角の丸い箱にしたら、脚より前後に出っ張って、腰に箱を巻いたように見えた
    add(in0, hipGeo(HW, LR, CROTCH, WAIST, 0.022), legM, 0, 0, 0);
    add(up, new THREE.CylinderGeometry(0.044, 0.053, 0.14, 14), skin, -0.006, 1.47 - PV, 0).rotation.z = -0.1;   // 首: 少し前へ傾けて、頭の下へ入る。上の端は頭の中に隠す
    // 頭は 1 つの部品を、髪と肌に塗り分ける(井内さん「帽子をとった頭で髪を追加するのではなく、頭のパーツを鞠のロボットのように塗り分けるといいな。耳だけが髪から出てるような感じで」)。
    //  鞠の童と同じく、色は面の上で(シェーダで)決める＝境目が形の粗さによらず滑らかな曲線になる。髪の下の境目の高さを、顔の正面から後ろへ回る角度で決める:
    //   額の生えぎわ(額の角で少し上がる) → こめかみを斜めに下りる → 耳の前のもみあげ(下が丸い細い帯) → 耳のすぐ上を回る → 耳の後ろを回って下りる → えり足(真ん中が少し低い)
    //  🚫 生えぎわを頭の上のほうの高さのまま横へ回すと、こめかみが広く肌になり、頭のてっぺんに小さく髪が乗ったように見えた
    //  🚫 前の版は、生えぎわが水平のまま、こめかみで真下へ落ち、耳の高さをそのまま後ろへ回っていた。おかっぱのように見えた(井内さん「髪型って難しいのかな？自然に見えるようにしたいよね」)
    //  🚫 前の版は、帽子・後ろ半分の髪の殻・もみあげの小さな形を、頭の上に別の部品として重ねていた
    // 頭・耳・帽子・結んだ髪は、首の上の端を支点にした入れ物(hd)に入れる。前かがみの姿勢で顔を上げるとき、hd を回す(乗り物の人で使う)
    const HV = new V3(0, 1.50 - PV, 0), hd = new THREE.Group(); hd.position.copy(HV); up.add(hd); const addH = (geo, mat, x, y, z) => add(hd, geo, mat, x - HV.x, y - HV.y, z);
    addH(headGeo(), headMat(skin, hairM.color, b), 0.008, HEADY - PV, 0);
    // 耳は髪の中から左右に出す(肌の色の別の部品)
    [-1, 1].forEach(sd => { addH(new THREE.SphereGeometry(0.03, 12, 10), skin, 0.008 - 0.006, HEADY - 0.006 - PV, sd * 0.096).scale.set(0.6, 1.12, 0.4); });   // いちばん幅のある高さの、真ん中より少し後ろ
    // 帽子(井内さん「これに帽子を被せよう」): 上着と同じ色。つばを前(+x)へ出して、少し下げる。帽子の下から、もみあげ・耳のまわり・後ろの髪が見える
    if (opts.cap !== false) { const capM = opts.cap && opts.cap.isMaterial ? opts.cap : body; addH(capGeo(), capM, 0.008, HEADY - PV, 0);
      const brim = addH(new THREE.CylinderGeometry(0.086, 0.086, 0.012, 20, 1, false, 0, Math.PI), capM, 0.076, HEADY + 0.034 - PV, 0); brim.scale.set(1.2, 1, 1); brim.rotation.z = -0.12; }
    // 後ろで 1 つに結んだ髪(女の人): 頭の後ろの、帽子のすぐ下から、少し後ろへ反って下がる
    if (b.tail) { const tl = limb(b.tail, 0.4, 0.03, 0.014, hairM), S0 = new V3(-0.088, HEADY + 0.012 - PV, 0).sub(HV); hd.add(tl.mesh); tl.set(S0, new V3(S0.x - 0.05, S0.y - b.tail * 0.93, 0), new V3(-1, 0, 0)); }
    const SH = [-1, 1].map(s => new V3(0, SHY - PV, s * SHZ)), HP = [-1, 1].map(s => new V3(0, HIP, s * HW));
    const arms = SH.map(() => { const a = limb(0.58, 0.5, b.arm[0], b.arm[1], body); up.add(a.mesh); const H = handGeo(), hg = new THREE.Group(); hg.scale.setScalar(b.hand / 0.055); add(hg, H.mit, skin, 0, 0, 0); add(hg, H.th, skin, 0, 0, 0); up.add(hg); a.hand = hg; return a; });
    const legs = HP.map(() => { const l = limb(0.795, 0.5, LR, b.ankle, legM); in0.add(l.mesh); l.foot = add(in0, shoe, shoeM, 0, 0, 0); return l; });
    const armPole = s => new V3(-0.6, -0.5, s * 0.7), kneePole = new V3(1, 0.2, 0), t = new V3(), t2 = new V3(), zAxis = new V3(0, 0, 1), hh = [new V3(), new V3()], hv = new V3(), hx = new V3(), hy = new V3(), hz = new V3(), hm = new THREE.Matrix4(), HAND_L = 0.07;
    const P = { g, up, head: hd, headC: new V3(0.008, HEADY - PV, 0).sub(HV), arms, legs, torso: tr, sex: b.key, lean: 0, bent: -1,      // head = 頭の入れ物(rotation.z を正にすると顔が上がる)、headC = その中での頭の中心
      // hands: [s=-1(左)の手の的, s=+1(右)の手の的](人の座標。null なら下ろす)。walk: 歩みの位相 [rad]、stride: 歩幅の半分 [m](0 で立つ)
      // feet: [左の足首の的, 右の足首の的](人の座標。渡すと、歩みの代わりにそこへ足を置く。乗り物に座らせるときに使う)。knee: 膝を向けたい向き
      pose(o) {
        o = o || {}; const hands = (o.hands || [null, null]).map((h, i) => h ? hh[i].copy(h).multiplyScalar(KS) : null), st = (o.stride || 0) * KS, ph = o.walk || 0;   // 的と歩幅は、体つきの倍率を戻して中の座標にする
        // 手が届かない分だけ前かがみになる(最大 0.6 rad)。肘が 60° ほど曲がった姿で届く所まで寄る。急に変わらないように少しずつ寄せる
        let want = 0; hands.forEach((h, i) => { if (!h) return; let ln = 0; for (; ln < 0.6; ln += 0.04) { if (t.copy(SH[i]).applyAxisAngle(zAxis, -ln).setY(t.y + PV).distanceTo(h) <= arms[i].L * 0.86) break; } want = Math.max(want, ln); });
        P.lean += (want - P.lean) * (o.snap ? 1 : 0.2); if (Math.abs(P.lean) < 1e-3) P.lean = 0; up.rotation.z = -P.lean;
        if (P.bent !== P.lean) { tr.bend(P.lean); P.bent = P.lean; }
        arms.forEach((a, i) => { const s = i ? 1 : -1, h = hands[i];
          if (h) t.set(h.x, h.y - PV, h.z).applyAxisAngle(zAxis, P.lean); else t.set(SH[i].x + 0.05 + (st ? -Math.sin(ph + (i ? 0 : Math.PI)) * st * 0.6 : 0), SH[i].y - 0.56, SH[i].z + s * 0.05);
          if (h) { hv.copy(t).sub(SH[i]); const hl = hv.length(); if (hl > 0.2) t.addScaledVector(hv, -HAND_L * (b.hand / 0.055) / hl); }      // 渡された的は手のひらの真ん中。手首は、そのぶん手前に置く
          a.set(SH[i], t, armPole(s)); a.hand.position.copy(a.end);
          // 手の向き: 指先を前腕の向きへ、親指を前上へ(下ろした腕では、手のひらが体の側を向く)。左手は、厚みの向きを裏返して手のひらを内側にする
          hy.copy(a.fore).multiplyScalar(-1); hx.set(1, 0.6, 0).addScaledVector(hy, -(hy.x + 0.6 * hy.y)); if (hx.lengthSq() < 1e-6) hx.set(0, 0, 1); hx.normalize(); hz.crossVectors(hx, hy); hm.makeBasis(hx, hy, hz); a.hand.quaternion.setFromRotationMatrix(hm); a.hand.scale.z = Math.abs(a.hand.scale.x) * (s > 0 ? 1 : -1); });
        legs.forEach((l, i) => { const p = ph + (i ? Math.PI : 0), ft = o.feet && o.feet[i]; if (ft) t2.copy(ft).multiplyScalar(KS); else t2.set(st ? Math.sin(p) * st : 0, 0.06 + (st ? Math.max(0, Math.cos(p)) * st * 0.4 : 0), HP[i].z);
          l.set(HP[i], t2, o.knee || kneePole); if (ft) { l.foot.position.set(l.end.x, l.end.y - 0.06, l.end.z); l.foot.rotation.z = o.footTilt || 0; return; } l.foot.position.set(l.end.x, Math.max(0, l.end.y - 0.06), l.end.z); l.foot.rotation.z = st ? -0.5 * Math.max(0, -Math.sin(p)) * Math.min(1, l.foot.position.y / 0.02 + 0.3) : 0; });   // 後ろへ蹴る足は、つま先を少し下げる
        return P; } };
    return P.pose({ snap: true });
  }
  root.PLPerson = { create, limb };
})(window);
