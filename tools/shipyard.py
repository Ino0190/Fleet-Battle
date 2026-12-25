#!/usr/bin/env python3
"""軍艦の形を CadKit で組み立てて、ゲーム用の形ファイル（ships/<名前>.js）に書き出す。

    python3 tools/shipyard.py mikasa          三笠を作って ships/ に書く
    python3 tools/shipyard.py all             全部の艦を作る
    python3 tools/shipyard.py probe           面の向きを確かめる（開発用）

- 艦ごとの寸法・配置・出どころは tools/ship_defs.py に書く。
- CadKit 本体（CadKit/index.html）は読むだけで、書き換えない。
- kits-mcp の接続部（kits/_chrome.py・kits/cadkit_cmd.py）を借りて、専用の headless Chrome を
  9377 番で1つだけ立てる（音は出さない）。終わったら閉じる。
- 寸法の単位: CadKit の 1mm = 実物の 0.1m。X=艦首が＋、Y=上（0が水面）、Z=左右。
"""
import base64
import json
import math
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJ = HERE.parent
ROOT = PROJ.parent
PORT = os.environ.get("FLEET_CDP_PORT", "9377")
os.environ["KITS_MCP_CDP_PORT"] = PORT
sys.path.insert(0, str(ROOT / "kits-mcp"))
sys.path.insert(0, str(HERE))

import kits._chrome as _ch  # noqa: E402

_scratch = os.environ.get("KIROCREW_SCRATCH")
if _scratch:
    _ch.PROFILE_DIR = str(Path(_scratch) / f"fleet-chrome-{PORT}")
from kits import cadkit_cmd as cc  # noqa: E402
from ship_defs import HULL_SHAPE, SHIPS, TURRET_SPECS  # noqa: E402

UNIT_M = 0.1  # CadKit の 1mm が実物の何 m か
RED_TOP = 5       # 船底の赤い塗料が水面の上に出ている高さ（0.5m。仮の値）
GUN_RELOAD = 10  # 砲郭の15cm砲の装填の秒数の既定値。日本の40口径15cm砲
GUN_REACH = 9140  # 砲郭の15cm砲の弾が届く距離（m）の既定値。日本の40口径15cm砲（出どころは ship_defs.py）


TRACE = bool(os.environ.get("FLEET_TRACE"))


def cmd(cid, params=None):
    if TRACE and cid not in ("sketch.create", "body.color"):
        print("  >", cid, (params or {}).get("label", ""), flush=True)
    r = cc._call("window.__ckCmd(%s,%s)" % (json.dumps(cid), json.dumps(params or {}, ensure_ascii=False)))
    if not r or not r.get("ok"):
        raise RuntimeError(f"{cid} が失敗: {r and r.get('error')} / {json.dumps(params, ensure_ascii=False)[:300]}")
    return r


# ---------- 形を作る小さな道具（座標はすべて 艦の座標 X,Y,Z で渡す） ----------
# 面の向き（probe で確かめた値）:
#   floor(offset=Y): スケッチの (u,v) = (X, -Z)。押し出しは +Y。
#   side (offset=X): スケッチの (u,v) = (-Z, Y)。押し出しは +X。
#   front(offset=Z): スケッチの (u,v) = (X, Y)。押し出しは +Z。

def vcyl(label, x, z, r, y0, y1):
    """縦の円柱。"""
    cmd("sketch.create", {"plane": "floor", "offset": y0, "shapes": [{"type": "circle", "cx": x, "cy": -z, "r": r}]})
    cmd("extrude", {"depth": y1 - y0, "mode": "new", "label": label})


def vpoly(label, pts_xz, y0, y1):
    """上から見た多角形を縦に押し出す。pts_xz = [(X,Z),...]"""
    cmd("sketch.create", {"plane": "floor", "offset": y0,
                          "shapes": [{"type": "poly", "pts": [[x, -z] for x, z in pts_xz], "closed": True}]})
    cmd("extrude", {"depth": y1 - y0, "mode": "new", "label": label})


def vell(label, x, z, rx, rz, y0, y1, n=28):
    """縦の楕円の筒（rx: 前後の半径、rz: 左右の半径）。小判形の煙突（ニコライ1世・富士の前の煙突）"""
    vpoly(label, [(x + rx * math.cos(2 * math.pi * k / n), z + rz * math.sin(2 * math.pi * k / n)) for k in range(n)], y0, y1)


def vbox(label, x0, x1, hw, y0, y1, zc=0):
    vpoly(label, [(x0, zc - hw), (x1, zc - hw), (x1, zc + hw), (x0, zc + hw)], y0, y1)


def xcyl(label, x0, x1, y, z, r):
    """艦の前後向きの円柱（砲塔の砲身）。"""
    cmd("sketch.create", {"plane": "side", "offset": x0, "shapes": [{"type": "circle", "cx": -z, "cy": y, "r": r}]})
    cmd("extrude", {"depth": x1 - x0, "mode": "new", "label": label})


def zcyl(label, x, y, z0, z1, r):
    """艦の左右向きの円柱（砲郭の砲身）。"""
    cmd("sketch.create", {"plane": "front", "offset": z0, "shapes": [{"type": "circle", "cx": x, "cy": y, "r": r}]})
    cmd("extrude", {"depth": z1 - z0, "mode": "new", "label": label})


# 砲口の穴（CadKit を通さずに、砲身の部品へ足す三角形）。[(部品の名前, 役割, [x,y,z,...]), ...]。build() の最初で空にする
PART_MESH = []
IN_UNITS = 0.254   # 1インチ（CadKit の単位。0.1m）


def bored_barrel(label, axis, a, b, c1, c2, r, rh, depth, muzzle, rifling=None, n=20, r_mz=None, rif_depth=6, m=12):
    """砲身（axis "x": 前後向き、"z": 左右向き）を、CadKit を通さずに三角形で描く。muzzle: 砲口が a と b のどちらの端か（+1 で b）。
    c1, c2: x 向きなら (y, z)、z 向きなら (x, y)。r: 根元の外の半径、r_mz: 砲口の外の半径（細くなる。None なら r のまま）。
    外の筒は n 角で、根元のふたから砲口までつなぎ目なし（前は CadKit の円柱に砲口の近くだけ別の筒を足していて、境目に段と色の差が出た）。
    砲口の輪の内側に、半径 rh・深さ depth の穴。穴の内面は入口から全部暗い色（"glass"）。
    rifling = (溝の本数, 砲口でのねじれ（1回転する長さ。CadKit の単位）, 溝の深さ): 入口から rif_depth だけ、穴の内面に溝と山を形で入れる（その奥は m 角の暗い筒と底）。
    外の筒・ふた・輪は役割を決めずに足す（砲塔の部品なら "turret"、砲郭の副砲なら "gun"。副砲の位置と高さもこの三角形から決まる）"""
    lo, hi = min(a, b), max(a, b)
    L = hi - lo
    r_mz = r if r_mz is None else r_mz
    if axis == "x":
        o, w = ((hi if muzzle > 0 else lo), c1, c2), ((1, 0, 0) if muzzle > 0 else (-1, 0, 0))
    else:
        o, w = (c1, c2, (hi if muzzle > 0 else lo)), ((0, 0, 1) if muzzle > 0 else (0, 0, -1))
    ax = 0 if axis == "x" else 2
    u = (0.0, 1.0, 0.0)
    v = (0.0, 0.0, 1.0) if ax == 0 else (1.0, 0.0, 0.0)
    P = lambda t, a_, r_: [o[i] - w[i] * t + r_ * (math.cos(a_) * u[i] + math.sin(a_) * v[i]) for i in range(3)]

    def tri(out, p, q, s_, want):
        """want: 面が向いてほしい向き。三角形の表をそちらへそろえる（ゲームは頂点の向きを面から作るので、向きが混ざらないように）"""
        e1 = [q[i] - p[i] for i in range(3)]
        e2 = [s_[i] - p[i] for i in range(3)]
        nx = (e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0])
        out += (p + q + s_) if sum(nx[i] * want[i] for i in range(3)) >= 0 else (p + s_ + q)

    def radial(a_, sgn):
        return [sgn * (math.cos(a_) * u[i] + math.sin(a_) * v[i]) for i in range(3)]

    wf, wb = list(w), [-x for x in w]
    # 外の筒（根元 t=L で半径 r、砲口 t=0 で r_mz）と根元のふた
    outer = []
    for k in range(n):
        a0, a1 = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
        am = (a0 + a1) / 2
        tri(outer, P(0, a0, r_mz), P(L, a0, r), P(L, a1, r), radial(am, 1))
        tri(outer, P(0, a0, r_mz), P(L, a1, r), P(0, a1, r_mz), radial(am, 1))
        tri(outer, P(L, 0, 0), P(L, a0, r), P(L, a1, r), wb)
    # 穴の入口の形（溝と山）。溝は山より少し広い
    if rifling:
        g, lt, gd = rifling
        prof = []
        for k in range(g):
            a0 = 2 * math.pi * k / g
            for f_, r_ in ((0.0, rh), (0.42, rh), (0.48, rh + gd), (0.94, rh + gd)):
                prof.append((a0 + 2 * math.pi * f_ / g, r_))
        twist = lambda t: -2 * math.pi * t / lt
        rd = min(rif_depth, depth)
    else:
        prof = [(2 * math.pi * k / m, rh) for k in range(m)]
        twist = lambda t: 0.0
        rd = 0
    # 砲口の輪: 外の n 角と、内の溝の形を、角度の順にたどってつなぐ
    ring = []
    oa = [2 * math.pi * k / n for k in range(n)] + [2 * math.pi]
    ia = [q[0] for q in prof] + [prof[0][0] + 2 * math.pi]
    ir = [q[1] for q in prof] + [prof[0][1]]
    i_, j_ = 0, 0
    while i_ < n or j_ < len(prof):
        if j_ >= len(prof) or (i_ < n and oa[i_ + 1] <= ia[j_ + 1]):
            tri(ring, P(0, oa[i_], r_mz), P(0, oa[i_ + 1], r_mz), P(0, ia[j_], ir[j_]), wf)
            i_ += 1
        else:
            tri(ring, P(0, ia[j_], ir[j_]), P(0, ia[j_ + 1], ir[j_ + 1]), P(0, oa[i_], r_mz), wf)
            j_ += 1
    PART_MESH.append((label, None, outer + ring))
    # 穴の内面（入口から暗い色）
    bore = []
    if rd > 0:
        for k in range(len(prof)):
            (a0, r0), (a1, r1) = prof[k], prof[(k + 1) % len(prof)]
            am = (a0 + a1) / 2
            p00, p01 = P(0, a0, r0), P(0, a1, r1)
            p10, p11 = P(rd, a0 + twist(rd), r0), P(rd, a1 + twist(rd), r1)
            tri(bore, p00, p10, p11, radial(am, -1))
            tri(bore, p00, p11, p01, radial(am, -1))
    t0 = rd
    for k in range(m):
        a0, a1 = 2 * math.pi * k / m + twist(t0), 2 * math.pi * (k + 1) / m + twist(t0)
        am = (a0 + a1) / 2
        tri(bore, P(t0, a0, rh), P(depth, a0, rh), P(depth, a1, rh), radial(am, -1))
        tri(bore, P(t0, a0, rh), P(depth, a1, rh), P(t0, a1, rh), radial(am, -1))
        tri(bore, P(depth, 0, 0), P(depth, a0, rh), P(depth, a1, rh), wf)
    PART_MESH.append((label, "glass", bore))


def sym_plan(rows):
    """[(X, 片側の幅),...] から左右対称の多角形（上から見た形）を作る。"""
    return [(x, hw) for x, hw in rows] + [(x, -hw) for x, hw in reversed(rows)]


def pchip(xs, ys):
    """行き過ぎのない滑らかな補間（Fritsch-Carlson）。戻り: f(x)"""
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] > 0:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def f(x):
        i = max(0, min(n - 2, next((k for k in range(n - 1) if x <= xs[k + 1]), n - 2)))
        t = (x - xs[i]) / h[i]
        return ((2 * t ** 3 - 3 * t ** 2 + 1) * ys[i] + (t ** 3 - 2 * t ** 2 + t) * h[i] * m[i]
                + (-2 * t ** 3 + 3 * t ** 2) * ys[i + 1] + (t ** 3 - t ** 2) * h[i] * m[i + 1])
    return f


class HullForm:
    """船体の形。横から見た船首・船尾の線（top・bot）と、位置 f・高さ y での片幅 w を返す。

    船首: 衝角（水面下で前へ突き出た先端）が f=1。水面での船首はそこから ram だけ後ろ、甲板での船首はさらに rake だけ後ろ。
    船尾: over>0 は甲板が水面より後ろへ張り出す形、over<0 は水面のほうが後ろへ出る形。水面下は counter から cut までで船底の深さまで下がる。
    """

    def __init__(self, defn):
        self.D = D = defn["deck"]
        self.hb, self.T = defn["beam"] * 5, defn["draught"] * 10       # 片幅と喫水（CadKit の単位）
        self.tum = defn.get("tumble", 0.983)
        fc = defn.get("forecastle")
        self.fc_from = fc["from"] if fc else None
        self.Dtop = fc["top"] if fc else D                              # 船首での甲板の高さ
        self.fck = fc.get("tumble", 1.0) if fc else 1.0
        b, st, T = defn["bow"], defn["stern"], self.T
        self.rw, self.rake, self.rd, self.keel = b["ram"], max(b.get("rake", 0), 0.006), b["depth"], b.get("keel", 0.08)
        self.over, self.cut = st["over"], st.get("cut", 0.075)
        counter, cdepth = st.get("counter", 0.05), st.get("cdepth", 0.35)
        pts = ([(0, 0.45 * D), (self.over, -0.06 * T)] if self.over > 0 else [(0, -0.06 * T)]) + [(counter, -cdepth * T), (self.cut, -T)]
        self._stern_bot = pchip([q[0] for q in pts], [q[1] for q in pts])
        self._wl = pchip([q[0] for q in HULL_SHAPE], [q[2] for q in HULL_SHAPE])
        self._dk = pchip([q[0] for q in HULL_SHAPE], [q[1] for q in HULL_SHAPE])
        self.f_wl = 1 - self.rw                 # 水面での船首
        self.f_top = self.f_wl - self.rake      # いちばん上の甲板での船首
        self.f_deck = self.stem(D)              # 船体の甲板（一段高い前甲板がある艦では、その下の甲板）の高さでの船首
        self.f_aft = max(0.0, -self.over)       # 甲板の後ろの端

    # --- 横から見た線 ---
    def bot(self, f):
        if f <= self.cut:
            return self._stern_bot(f)
        if f <= 1 - self.keel:
            return -self.T
        q = (f - (1 - self.keel)) / self.keel
        return -self.T + (0.88 - self.rd) * self.T * q * q

    def bow_top(self, f):
        if f <= self.f_top:
            return self.Dtop
        if f <= self.f_wl:
            return self.Dtop * (self.f_wl - f) / self.rake
        return -self.rd * self.T * (f - self.f_wl) / self.rw

    def top(self, f):
        """船体（甲板まで）の上の端。"""
        t = min(self.D, self.bow_top(f))
        if self.over < 0 and f < -self.over:
            t = min(t, self.D * (0.3 + 0.7 * f / -self.over))
        return t

    def stem(self, y):
        """高さ y での船首の位置。"""
        T = self.T
        if y >= 0:
            return self.f_wl - self.rake * min(y, self.Dtop) / self.Dtop
        if y >= -self.rd * T:
            return self.f_wl + self.rw * y / (-self.rd * T)
        if y >= -(self.rd + 0.12) * T:
            return 1.0
        q = max(0.0, min(1.0, (y + T) / ((0.88 - self.rd) * T))) ** 0.5
        return 1 - self.keel + self.keel * q

    def sternpost(self, y):
        """高さ y での船尾の端の位置。"""
        if self.over < 0:
            if y >= 0.3 * self.D:
                return -self.over * min(1.0, (y - 0.3 * self.D) / (0.7 * self.D))
            if y >= -0.06 * self.T:
                return 0.0
        elif y >= 0.45 * self.D:
            return 0.0
        if y <= -self.T:
            return self.cut
        lo, hi = 0.0, self.cut          # 船底の線は後ろほど浅いので、二分法で位置を求める
        for _ in range(40):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if self._stern_bot(mid) > y else (lo, mid)
        return (lo + hi) / 2

    # --- 幅 ---
    def w(self, f, y):
        """位置 f・高さ y での片幅。船首・船尾の線に合わせて、その高さでの長さに平面の形を当てはめる。"""
        fs, fe = self.sternpost(y), self.stem(y)
        if fe > self.f_wl:               # 衝角は細い突き出しなので、船体の幅を決める長さには、突き出しの35%だけを数える
            fe = self.f_wl + 0.35 * (fe - self.f_wl)
        u = max(0.0, min(1.0, (f - fs) / max(1e-6, fe - fs)))
        sw, D = self._wl(u), self.D
        if y >= 0:
            t = min(1.0, y / D)
            shape, vf = sw + (self._dk(u) - sw) * t, 1 + (self.tum - 1) * t
            if y > D and self.Dtop > D:
                vf = self.tum * (1 + (self.fck - 1) * min(1.0, (y - D) / (self.Dtop - D)))
        else:
            q = min(1.0, -y / max(1e-6, -self.bot(f)))
            shape, vf = sw, (1 - 0.08 * q if q <= 0.5 else 0.96 - 0.72 * (q - 0.5))
        return round(max(3.0, self.hb * shape * vf), 1)

    def stations(self):
        """断面を置く位置。船首・船尾の線が折れる所には必ず置き、そのすぐ隣の等間隔の断面は外す。"""
        keys = {0.0, abs(self.over), self.cut, 1 - self.keel, self.f_deck, self.f_top, self.f_wl, (self.f_wl + 1) / 2, 1.0}
        if self.fc_from:
            keys.add(self.fc_from)
        reg = [0.04, 0.08, 0.12, 0.16, 0.20, 0.25, 0.32, 0.40, 0.50, 0.60, 0.68, 0.74, 0.80, 0.86, 0.90]
        out = sorted(keys | {f for f in reg if all(abs(f - k) > 0.015 for k in keys)})
        # 艦首・艦尾は平面の曲がりが急なので、断面の間隔を艦首は ~0.02、艦尾は ~0.025 にそろえる（間隔が不ぞろいだと、舷側が折れ線で曲がって見える）
        for lo, hi, step in ((max(self.cut, abs(self.over)), 0.25, 0.025), (0.74, self.f_top, 0.02)):
            n = max(1, round((hi - lo) / step))
            fine = [lo + (hi - lo) * i / n for i in range(1, n)]
            out = sorted({f for f in out if not (lo < f < hi) or f in keys} | {round(f, 4) for f in fine if all(abs(f - k) > 0.008 for k in keys)})
        return [f for i, f in enumerate(out) if i == 0 or f - out[i - 1] > 0.002]

    def section(self, f):
        """位置 f の断面（14角形）。下・中の下・中の上・上の4つの高さと、その間の3つの高さで幅を取る。"""
        yb, yt = self.bot(f), self.top(f)
        if yt - yb < 4:
            yt = yb + 4
        if yb < -1 and yt > 1:
            y1, y2 = 0.5 * yb, 0.0
        else:
            y1, y2 = yb + (yt - yb) / 3, yb + 2 * (yt - yb) / 3
        ys = [yb, y1, y2, yt]
        ys = [a + (b - a) * k / 2 for a, b in zip(ys, ys[1:]) for k in range(2)] + [yt]     # 各帯を2つに分けて7つの高さ（船底の丸みと舷側の倒れを折れ線に見せない）
        lv = [(self.w(f, y), round(y, 1)) for y in ys]
        return [(-lv[0][0], lv[0][1])] + lv + [(-wd, y) for wd, y in reversed(lv[1:])]


# ---------- 定義から読み取る値 ----------
def deck_at(defn, f):
    """その位置の甲板の高さ（一段高い前甲板があれば、その高さ）。"""
    fc = defn.get("forecastle")
    return fc["top"] if fc and f >= fc["from"] else defn["deck"]


def roof_at(defn, f):
    """その位置で、いちばん上にある床の高さ（上部構造の屋根か、甲板）。"""
    sup = defn["superstructure"]
    lo, hi = sup.get("roof_span", (sup["rows"][0][0], sup["rows"][-1][0]))    # "roof_span": 屋根の高さとして扱う範囲（艦橋の台が上部構造の前に続く艦）
    return sup["top"] if lo <= f <= hi else deck_at(defn, f)


def sup_width(defn, f):
    rows = defn["superstructure"]["rows"]
    for (f0, w0), (f1, w1) in zip(rows, rows[1:]):
        if f0 <= f <= f1:
            return w0 + (w1 - w0) * (f - f0) / (f1 - f0)
    raise ValueError(f"位置 {f} が上部構造の外にある")


def top_floor(tr, tower_r=0):
    """見張り台の床と壁の寸法（CadKit の単位。0.1m）。床の厚み0.2m、壁の厚み0.15m、上り口の穴（半径0.35m）は柱から片側へ寄せる。仮の値"""
    # 穴は柱の後ろ（艦尾の側）に寄せる。前の側には探照灯が載るので（朝日の写真で、探照灯は見張り台の艦首の側に見える）
    # tower_r: マストの下が太い塔の艦（"tower"）は、穴を塔の外に出す。書いていない艦は 0 で、今までと同じ位置
    return {"t": 2, "wall_t": 1.5, "hole": (-max(6 + 4, tr * 0.55, tower_r + 4.5), 3.5)}


def top_wall(th):
    """見張り台の壁の高さ（床の上から。CadKit の単位）。人の胸の高さ1.2mを目安にし、前の円筒の厚み th より0.3m以上高くはしない（外形が目立って大きくならないように）"""
    return max(th - 2, min(12, th + 3))


def top_mast_r(ty, lower):
    return 6 if ty < lower else 3


def top_standable(tr, mast_r):
    """桶の中に人（0.5x0.35m、余白0.25m）が1人でも立てるか。壁の内側と柱の間が0.85m以上あるか"""
    return (tr - top_floor(tr)["wall_t"]) - mast_r >= 8.5


def tops_of(defn):
    """見張り台ごとの、人が立てる範囲（ゲームの見張りの人を置くため）。x, z は艦の中心から（m）、y は床の上面、r は壁の内側の半径、
    wall は壁の高さ、hole は床の上り口（人を置かない所）、mast は柱の半径。"""
    L = defn["length"]
    out = []
    for m in defn["masts"]:
        ms_ = mast_spec(defn, m)
        x = -L / 2 + m["f"] * L
        for ty, tr, th in ms_["tops"]:
            fl_ = top_floor(tr, tub_tower_r(ms_, ty))
            mast_r = tub_mast_r(ms_, ty)
            x = -L / 2 + m["f"] * L + tub_dx(ms_, ty)
            if not top_standable(tr, mast_r):          # 小さくて人が立てない見張り台は、形だけ桶にして、立てる範囲には入れない
                continue
            out.append({"x": round(x * UNIT_M, 2), "z": 0, "y": round((ty + fl_["t"]) * UNIT_M, 2), "r": round((tr - fl_["wall_t"]) * UNIT_M, 2),
                        "wall": round(top_wall(th) * UNIT_M, 2), "mast": round(mast_r * UNIT_M, 2),
                        "hole": {"x": round((x + fl_["hole"][0]) * UNIT_M, 2), "z": 0, "r": round(fl_["hole"][1] * UNIT_M, 2)}})
    return out


def mast_spec(defn, m):
    """マスト1本の形と張り綱の値。ship_defs.py のマストに書いた値（写真で読んだ所）を使い、書いていない所は全艦共通の決まりで埋める。
    戻り: top（柱の先）、lower（太い下の柱の先。ここから上は細い上の柱）、tops（見張り台 [(高さ, 半径, 厚さ), ...]）、
    yards（帆桁 [(高さ, 片側の長さ), ...]）、shrouds（片舷の横の綱の本数）、shroud_y（横の綱の上の端の高さ）、
    spread（横の綱の甲板側の付け根の前後の広がり）、gaff（斜めの桁があるか）"""
    top = m.get("top", 500)
    mid = round(top * 0.62)
    tops = m.get("tops") or [(round(mid * 0.63), 18, 5), (mid - 10, 22, 12)]
    # 帆桁は (高さ, 片側の長さ[, 吊る綱の上の端の高さ])。決まりのときの吊る綱は、前からの決まりの高さ
    yards = m.get("yards") or [(round(mid * 0.82), 90, mid - 4), (round(top * 0.72), 70, top - 30)]
    lower = m.get("lower", mid + 2)
    aft_most = m is min(defn["masts"], key=lambda q: q["f"])
    # "joints": 下の柱の上に継ぐ柱 [(下の端, 上の端, 半径, 前後のずれ), ...]。マストは1本の棒ではなく、下の太い柱の横に次の柱を
    # 少し重ねて並べ、継いで伸ばす（井内さん「二本とか三本を少しずらして継いでる」）。ずれは柱の中心の、下の柱の中心からの前後の距離（+ が艦首の側）。
    # 書いていない艦は、今までどおり下の柱の真上に細い柱（半径3）を1本
    # 書いていない艦の決まり（仮）: 下の太い柱の前側に、細い上の柱（半径0.3m）を並べて継ぐ2本継ぎ。重なりは2.5m。
    # 上の柱の根元が見張り台の中に入るときは、桶の中の人が柱を避ける（tub_mast_r）
    joints = m.get("joints")
    if not joints:
        # 人が立つ見張り台が重なりの所にあるときは、三笠の写真と同じように、下の柱が見張り台を突き抜けて上へ伸び、
        # 上の柱の根元は人の頭より上（床から2.1m）に置く
        heel = lower - 25
        for ty, tr, th in tops:
            if ty < lower and ty + 19 > heel and top_standable(tr, top_mast_r(ty, lower)):
                heel = max(heel, ty + 21)
        lower = max(lower, heel + 15)
        joints = [(heel, top, 3, 9)]
    poles = [(None, lower, 6, 0)] + [tuple(j) for j in joints]
    return {"top": top, "lower": lower, "tops": tops, "yards": yards, "shrouds": m.get("shrouds", 3), "poles": poles,
            "arms": m.get("arms"), "top_lights": m.get("top_lights"), "tower": m.get("tower", ()),
            "shroud_y": m.get("shroud_y", max(t[0] for t in tops) - 2 if m.get("tops") else mid - 12),
            "spread": m.get("spread", 22), "gaff": m.get("gaff", aft_most)}


def tub_dx(sp, ty):
    """見張り台の中心の、下の柱の中心からの前後のずれ。下の柱の先より上の見張り台は、その高さの柱に付ける"""
    return pole_dx(sp, ty) if ty >= sp["lower"] else 0


def tub_tower_r(sp, ty):
    """見張り台の中を通る太い塔（"tower"）の半径。塔の無い艦と、塔が桶の中を通らない見張り台は 0"""
    return max([tr_ for y0, y1, tr_ in sp.get("tower", ()) if y0 < ty + 19 and y1 > ty] or [0])


def tub_mast_r(sp, ty):
    """見張り台の中で人が避ける柱の半径（桶の中心から）。継いだ柱が桶の中（床から1.9m）を通るときは、その柱の外側まで"""
    r = max(top_mast_r(ty, sp["lower"]), tub_tower_r(sp, ty))
    dc = tub_dx(sp, ty)
    for y0, y1, pr, d in sp["poles"][1:]:
        if y0 < ty + 19 and y1 > ty:
            r = max(r, abs(d - dc) + pr)
    return r


def pole_dx(sp, y):
    """高さ y でマストのいちばん上の柱の中心が、下の柱の中心から前後にずれている量（綱・帆桁・旗をその柱に付けるため）"""
    dx = 0
    for y0, y1, r, d in sp["poles"]:
        if (y0 is None or y0 <= y) and y <= y1 + 0.01:
            dx = d
    return dx


def stacked_casemate(defn, g):
    """"stack_casemates" を持つ艦（浅間型・出雲型）の、2階建ての丸い砲郭。上甲板の砲には塔の中心と下の端と半径を返し、
    その真下（前後の差が0.025以内）にある主甲板の砲には "skip" を返す。それ以外は None。"""
    if not defn.get("stack_casemates"):
        return None
    ups = [q for q in defn["guns"] if q["deck"] == "upper"]
    mains = [q for q in defn["guns"] if q["deck"] == "main"]
    if g["deck"] == "main":
        return "skip" if any(abs(q["f"] - g["f"]) <= 0.025 for q in ups) else None
    pair = [q for q in mains if abs(q["f"] - g["f"]) <= 0.025]
    f = (g["f"] + pair[0]["f"]) / 2 if pair else g["f"]
    y0 = (gun_mount(defn, pair[0])[0] if pair else defn["deck"] - 24) - 11
    return {"f": f, "y0": y0, "r": 24 if pair else 20}


def gun_mount(defn, g):
    """砲郭の砲の付け根の高さと、中心線からの距離。main は船体の側面、upper は上部構造の壁の少し内側。"""
    if g["deck"] == "upper":
        # "face": 砲郭の中心を上部構造の壁の面（角の斜めの面）に置く。砲郭は面から半分張り出し、砲身は面から出る（三笠の四隅。模型の写真）
        return g.get("y", defn["superstructure"].get("base", defn["deck"]) + 13), round(sup_width(defn, g["f"]) - (0 if g.get("face") else 10), 1)
    y = g.get("y", 35)
    return y, round(HullForm(defn).w(g["f"], y) - 14, 1)


def emb_kind(defn, g):
    """主甲板の砲の、砲門の形。"fore"/"aft" = 艦首・艦尾のほうへ長く切り欠いた凹み、"both" = 前後へ短い凹み、
    "port" = 平らな舷側に四角い砲門だけ、None = 凹みなし。"""
    e = defn.get("embrasure")
    if not e or g["deck"] != "main":
        return None
    if e == "port":
        return "port"
    return g.get("emb") or ("fore" if g["arc"][0] <= 10 else "aft" if g["arc"][1] >= 170 else "both")


def embrasures(defn, hf):
    """船体の側面の凹み（砲が前後へ向けられるように、舷側を斜めに切り欠いた所）を、砲ごとに返す。
    戻り: [{"y0","y1","cut":[左右の多角形 (X,Z)], "floor":[左右の多角形], "edge":[左右の外の縁の点の列]}]"""
    L = defn["length"]
    X = lambda f: -L / 2 + f * L
    F = lambda x: (x + L / 2) / L
    e, out = defn.get("embrasure"), []
    for g in defn["guns"]:
        kind = emb_kind(defn, g)
        if kind not in ("fore", "aft", "both"):
            continue
        gy, _ = gun_mount(defn, g)
        y0, y1 = gy - 11, gy + 13
        xg, dep = X(g["f"]), e["depth"] * (1.0 if kind != "both" else 0.6)
        fwd = e["long"] if kind == "fore" else (14 if kind == "aft" else e["short"])
        aft = e["long"] if kind == "aft" else (14 if kind == "fore" else e["short"])
        # 内側の壁: 砲のまわり（前後10）はいちばん深く、長いほうの端へ向かって浅くなる。短いほうの端は、舷側に直角の壁
        xs = [xg - aft, xg - 10, xg + 10, xg + fwd]
        ds = [dep if kind == "fore" else -1.5, dep, dep, dep if kind == "aft" else -1.5]
        wm = lambda x, y: hf.w(F(x), y)
        inner = [(x, wm(x, (y0 + y1) / 2) - d) for x, d in zip(xs, ds)]
        far = max(wm(x, y0) for x in xs) + 14
        lip = [(x, wm(x, y0) + 2.5) for x in xs]
        cut = inner + [(xs[-1], far), (xs[0], far)]
        floor = inner + list(reversed(lip))
        out.append({"y0": round(y0, 1), "y1": round(y1, 1),
                    "cut": [[(round(x, 1), round(sd * z, 1)) for x, z in cut] for sd in (1, -1)],
                    "floor": [[(round(x, 1), round(sd * z, 1)) for x, z in floor] for sd in (1, -1)],
                    "edge": [[(round(x, 1), round(sd * z, 1)) for x, z in lip] for sd in (1, -1)]})
    return out


def anchor_bed(defn, hf):
    """艦首の錨床（錨を寝かせて置く、舷側の浅い切り欠き）。戻り: None か {"x0","x1","y0","y1","dep","f"}"""
    if not defn.get("anchor_bed"):
        return None
    L, fc = defn["length"], defn.get("forecastle")
    top = fc["top"] if fc else defn["deck"]
    f0, f1 = hf.f_top - 0.095, hf.f_top - 0.05
    return {"f0": f0, "f1": f1, "x0": round(-L / 2 + f0 * L, 1), "x1": round(-L / 2 + f1 * L, 1), "y0": top - 15, "y1": top + 3, "dep": 8, "top": top}


def cut_polys(polys_xz, y0, y1):
    """上から見た多角形（いくつでも）の形に、重なっている体を全部削る。"""
    cmd("sketch.create", {"plane": "floor", "offset": y0,
                          "shapes": [{"type": "poly", "pts": [[x, -z] for x, z in pts], "closed": True} for pts in polys_xz]})
    cmd("extrude", {"depth": y1 - y0, "mode": "cut"})


def expand_turrets(defn):
    """砲塔の定義を1基ずつに開く（mirror の付いた舷側の砲塔は左右の2基にする）。戻りの順番が部品の番号 t00, t01, ... になる。"""
    out = []
    for t in defn["turrets"]:
        zs = [t.get("z", 0)] + ([-t["z"]] if t.get("mirror") else [])
        for z in zs:
            spec = dict(TURRET_SPECS[t.get("kind", "12x2")], **t.get("over", {}))   # "over": その艦だけの砲塔の寸法（三笠の台と砲室の高さ）
            side = 0 if z == 0 else (1 if z > 0 else -1)
            d = t.get("dir", 1)
            if side == 0:            # 中心線の砲塔: 正面（艦首か艦尾）から左右へ arc 度
                rest, half = (0 if d > 0 else 180), t["arc"]
            else:                    # 舷側の砲塔: arc は [艦首から何度, 何度まで] をその舷の側へ測る
                a0, a1 = t["arc"]
                rest, half = side * (a0 + a1) / 2, (a1 - a0) / 2 + (3 if a0 == 0 or a1 == 180 else 0)
            out.append({"f": t["f"], "z": z, "dir": d, "base": t.get("base", deck_at(defn, t["f"])), "spec": spec, "kind": t.get("kind", "12x2"), "shape": t.get("shape"), "ports": t.get("ports"), "sponson": t.get("sponson"),
                        "rest": rest, "half": half, "stow": 0 if d > 0 else 180})
    return out


# ---------- 組み立て ----------

CAMBER = 9 / (76 * 12)   # 甲板の反り（中央が舷側より高い量 ÷ 甲板の幅）。『軍艦三笠正面線図』（東京大学柏図書館所蔵）の注記「ROUND OF BEAM 9 INCHES IN 76'-0\"」（幅76フィートで9インチ、約1/101）。ほかの艦は資料が無いので、三笠の図の割合を当てた仮の値


def camber_of(hw):
    """片幅 hw の甲板の、中央が舷側より高い量（CadKit の単位）。"""
    return round(2 * hw * CAMBER, 2)


CAMBER_DECKS = []   # 反りのある甲板の板の指定 [(断面のリスト [(X, 片幅), ...], 板の下面の高さ), ...]。export が三角形にして足す


def cambered_deck(xs_hw, y, thick=1.2):
    """反りのある甲板の板。CadKit のロフトは曲面を細かく割って三角形が12000個にもなるので、
    CadKit には反りのない薄い板（"deckflat"。CadKit で開いたときの目安）だけを置き、反りのある板は export が三角形を直接作って足す。
    xs_hw = [(X, 片幅), ...]（艦尾から艦首の順）"""
    vpoly("deckflat", sym_plan(xs_hw), y, y + thick)
    CAMBER_DECKS.append((list(xs_hw), y, thick))


def camber_mesh(xs_hw, y, thick):
    """反りのある板（中央が高い放物線）の三角形。戻り: [x,y,z,...] 9つで1三角形。上面は上向き、側面は外向き。"""
    secs = []
    for x, hw in xs_hw:
        c, t = camber_of(hw), y + thick
        zs = [-hw + hw * k / 3 for k in range(7)]
        top = [(x, t + c * (1 - (z / hw) ** 2), z) for z in zs]
        secs.append(([(x, y, -hw)] + top + [(x, y, hw)]))
    tris = []

    def quad(a, b, c, d):          # a,b,c,d は反時計回り
        tris.extend(a + b + c + a + c + d)
    for s0, s1 in zip(secs, secs[1:]):
        for k in range(1, 7):      # 上面
            a, b, c, d = s0[k], s1[k], s1[k + 1], s0[k + 1]
            quad(a, b, c, d)
        quad(s0[0], s1[0], s1[1], s0[1])               # 左舷の側面
        quad(s0[-2], s1[-2], s1[-1], s0[-1])           # 右舷の側面
    # 向きの確かめ: 上面の最初の三角形の法線が上向きでなければ、全部の三角形の向きを反転する
    def ny(t):
        ux, uy, uz = t[3] - t[0], t[4] - t[1], t[5] - t[2]
        vx, vy, vz = t[6] - t[0], t[7] - t[1], t[8] - t[2]
        return uz * vx - ux * vz
    if secs and len(secs) > 1 and ny(tris[:9]) < 0:
        tris = [v for i in range(0, len(tris), 9) for v in tris[i:i + 3] + tris[i + 6:i + 9] + tris[i + 3:i + 6]]
    return tris


def deck_surface(defn, hw, z):
    """反りのある甲板の、中心線から z の所の板の上面の高さ（甲板の高さからの差）。hw はその位置の板の片幅。"""
    return 1.2 + camber_of(hw) * max(0.0, 1 - (z / hw) ** 2)


def build(defn):
    PART_MESH.clear()
    L, D = defn["length"], defn["deck"]
    X = lambda f: round(-L / 2 + f * L, 1)
    fc = defn.get("forecastle")

    # 船体。断面を艦尾から艦首へ、隣どうし2枚ずつつないでから1つに合体する
    # （CadKit のロフトは、この形の断面を3枚以上まとめてつなぐと失敗することがあるため）
    hf = HullForm(defn)
    st = hf.stations()
    ids = []
    for f in st:
        r = cmd("sketch.create", {"plane": "side", "offset": X(f), "shapes": [{"type": "poly", "pts": [list(q) for q in hf.section(f)], "closed": True}]})
        ids.append(r["result"]["sketchId"])
    for i in range(len(ids) - 1):
        cmd("loft", {"sketches": [ids[i], ids[i + 1]], "label": "hull", "exact": True})   # 断面の頂点をそのまま使う（128点へ取り直すと甲板の縁が面取りされる）
    n = len(cmd("inspect.bodies")["result"]["bodies"])
    # 断面ごとの塊を1つに合体するのは、"union": True を付けた艦だけ。船首・船尾を細かく作った船体では
    # CadKit の合体が終わらないので、既定では合体しない（塊どうしはぴったり接していて、見た目は同じ）
    if defn.get("union", False) and not os.environ.get("FLEET_NO_UNION"):
        try:
            cmd("body.boolean", {"op": "union", "bodies": list(range(n))})
        except RuntimeError as e:
            print("船体の合体は見送り:", str(e)[:120])
    # 水面の少し上（RED_TOP）で分けて、そこから下を赤く塗る。船底の赤い塗料が、水面の上に細い帯で見える
    cmd("slice", {"plane": "floor", "offset": RED_TOP})

    # 一段高い前甲板（その位置から船首まで、船体の上にもう一段のせる。船首の線に合わせて前の端を斜めに落とす）
    aft_end = hf.f_aft
    if fc:
        top = fc["top"]
        hi = [f for f in st if fc["from"] - 1e-9 <= f <= hf.f_deck + 1e-9]
        ids = []
        for f in hi:
            ft = max(D + 3, min(top, hf.bow_top(f)))
            pts = [(-hf.w(f, D), D - 2), (hf.w(f, D), D - 2), (hf.w(f, ft), ft), (-hf.w(f, ft), ft)]
            r = cmd("sketch.create", {"plane": "side", "offset": X(f), "shapes": [{"type": "poly", "pts": [list(q) for q in pts], "closed": True}]})
            ids.append(r["result"]["sketchId"])
        for i in range(len(ids) - 1):
            cmd("loft", {"sketches": [ids[i], ids[i + 1]], "label": "hullfc", "exact": True})
        cambered_deck([(X(f), max(1.5, hf.w(f, top) - 6)) for f in st if fc["from"] <= f <= hf.f_top + 1e-9], top)
        low = [f for f in st if aft_end - 1e-9 <= f <= fc["from"] + 1e-9]
    else:
        low = [f for f in st if aft_end - 1e-9 <= f <= hf.f_deck + 1e-9]

    # 甲板の板（木の色を付けるための薄い板）
    cambered_deck([(X(f), max(1.5, hf.w(f, D) - 6)) for f in low], D)

    # 砲門の凹み（主甲板の副砲が前後へ向けられるように、舷側を斜めに切り欠いた所）と、艦首の錨床。
    # CadKit の「削る」は、その形に重なる体を全部削るので、上部構造や砲を作る前のここで行う。凹みの床には薄い板（小さなデッキ）を置く
    embs = embrasures(defn, hf)
    for key in sorted({(e["y0"], e["y1"]) for e in embs}):
        cut_polys([p for e in embs if (e["y0"], e["y1"]) == key for p in e["cut"]], key[0], key[1])
    bed = anchor_bed(defn, hf)
    if bed:
        wb = max(hf.w(bed["f0"], bed["y0"]), hf.w(bed["f0"], bed["top"]))
        cut_polys([[(bed["x0"], sd * (hf.w(bed["f0"], bed["top"]) - bed["dep"])), (bed["x1"], sd * (hf.w(bed["f1"], bed["top"]) - bed["dep"])),
                    (bed["x1"], sd * (wb + 14)), (bed["x0"], sd * (wb + 14))] for sd in (1, -1)], bed["y0"], bed["y1"])
    for e in embs:
        for pts in e["floor"]:
            vpoly("sup", pts, e["y0"], e["y0"] + 1.6)
    # 舷側から張り出した箱形の砲郭（"side_boxes"。ボロジノ級の艦首の7.5cm砲の砲郭など）
    for b in defn.get("side_boxes", []):
        w0, w1 = hf.w(b["f0"], b["y0"]), hf.w(b["f1"], b["y0"])
        for sd in (1, -1):
            vpoly("barb", [(X(b["f0"]), sd * (w0 - 6)), (X(b["f1"]), sd * (w1 - 6)), (X(b["f1"]), sd * (w1 + b["out"])), (X(b["f0"]), sd * (w0 + b["out"]))], b["y0"], b["y1"])

    # 艦尾の回廊（艦尾をぐるりと回る張り出しの通路）
    sw = defn.get("sternwalk")
    if sw:
        y, fs = sw["y"], [0.0, 0.01, 0.02, 0.03, sw["to"]]
        vpoly("deck", sym_plan([(X(0) - 9, max(2, hf.w(0, y) - 2))] + [(X(f), hf.w(f, y) + 9) for f in fs]), y, y + 2)

    # 艦首の紋章（船首のいちばん前に付く円い飾り）
    if defn.get("crest"):
        y = hf.Dtop - 13
        xs = X(hf.stem(y))
        xcyl("crest", xs - 1, xs + 2.5, y, 0, 6)

    # 上部構造と、その屋根の板
    sup = defn["superstructure"]
    S, B = sup["top"], sup.get("base", D)
    vpoly("sup", sym_plan([(X(f), hw) for f, hw in sup["rows"]]), B, S)
    cambered_deck([(X(f), hw - 5) for f, hw in sup["rows"]], S)

    # 砲塔（バーベットは船体側、砲塔と砲身は回る部品 t00, t01, ...）
    for i, t in enumerate(expand_turrets(defn)):
        sp, xc, zc, base, d = t["spec"], X(t["f"]), t["z"], t["base"], t["dir"]
        if t.get("sponson") and zc:
            # 舷側から張り出す半円の台（ボロジノ級の中央の副砲塔。Brassey 1906 の上面図で舷の外へ丸く張り出す）。"sponson": (半径, 深さ)。
            # 外へ半円、内へは砲塔の中心から半径の分だけ伸ばした長方形で、船体に差し込む。上の面は砲塔の台の高さ
            R_, dp_ = t["sponson"]
            sd_ = 1 if zc > 0 else -1
            pts_ = [(xc + R_ * math.cos(math.pi * k / 10), zc + sd_ * R_ * math.sin(math.pi * k / 10)) for k in range(11)]
            pts_ += [(xc - R_, zc - sd_ * R_), (xc + R_, zc - sd_ * R_)]
            vpoly("sup", pts_ if sd_ < 0 else pts_[::-1], base - dp_, base)
        if sp["barb"]:
            vcyl("barb", xc, zc, sp["barb"], base, base + sp.get("barb_h", 11))
        label, y0 = f"t{i:02d}", base + (sp.get("barb_h", 11) if sp["barb"] else 0)
        if t.get("shape") in ("oval", "flat_front", "box"):
            # 砲室を上から見た形。"flat_front"（三笠。井内さん「大砲がついている方は平面で構成されてて後部が丸い」、プラモデルの写真、記念艦の砲塔の写真）:
            #   前は砲身に直角な平らな面と、左右の角を落とす斜めの平らな面。左右はまっすぐな面。後ろだけが半円。
            # "oval": 前も後ろも半円（もう使っていない）。どちらも屋根は平らで、前の面は後ろへ倒れ、後ろの面はまっすぐ立つ。
            # 下の輪と上の輪（前の面を後ろへ寄せた輪）を、頂点をそのままつなぐロフト（exact）で結ぶ
            h, hw, hh = sp["hood"], sp["hood"] * 0.8, sp["hood_h"]
            xr = xc - d * 0.45 * h                         # 後ろの半円の中心
            cut = hw * 0.3                                 # 前の角を落とす幅（写真の目分量。仮）

            def ring(xf, yy, n=10):
                if t["shape"] in ("flat_front", "box"):
                    pts = [(xf - d * cut, hw), (xf, hw - cut), (xf, -(hw - cut)), (xf - d * cut, -hw)]
                else:
                    pts = [(xf + d * hw * math.cos(math.pi / 2 - math.pi * k / n), hw * math.sin(math.pi / 2 - math.pi * k / n)) for k in range(n + 1)]
                if t["shape"] == "box":
                    # "box": 低い角張った箱（ナヴァリン。1902年の写真で、前の主砲の砲室は平らな面の低い箱）。後ろも平らな面にして、左右の角を落とす
                    xb_ = xr - d * hw
                    pts += [(xb_ + d * cut, -hw), (xb_, -(hw - cut)), (xb_, hw - cut), (xb_ + d * cut, hw)]
                    r = cmd("sketch.create", {"plane": "floor", "offset": yy, "shapes": [{"type": "poly", "pts": [[round(a, 2), round(-(zc + c), 2)] for a, c in pts], "closed": True}]})
                    return r["result"]["sketchId"]
                for k in range(n + 1):                     # 後ろの半円（左舷から右舷へ）
                    a = -math.pi / 2 - math.pi * k / n
                    pts.append((xr + d * hw * math.cos(a), hw * math.sin(a)))
                r = cmd("sketch.create", {"plane": "floor", "offset": yy, "shapes": [{"type": "poly", "pts": [[round(a, 2), round(-(zc + c), 2)] for a, c in pts], "closed": True}]})
                return r["result"]["sketchId"]
            ff = 0 if t["shape"] in ("flat_front", "box") else hw
            lo = ring(xc + d * (0.8 * h - ff), y0)
            hi = ring(xc + d * (0.5 * h - ff), y0 + hh)
            cmd("loft", {"sketches": [lo, hi], "label": label, "exact": True})
            if t.get("ports"):
                # 前の面の大きな丸い砲門（ニコライ1世は1905年の写真で、砲身より太い暗い丸い穴が2つ）。前の面（後ろへ倒れた平面）に沿う暗い円板
                pr_ = t["ports"]
                yc_ = y0 + hh * 0.55
                slope_ = 0.3 * h / hh                       # 前の面の、高さ1あたりの後ろへの倒れ
                ln_ = math.sqrt(1 + slope_ * slope_)
                for dz_ in ([0] if sp["barrels"] == 1 else [-sp["gap"], sp["gap"]]):
                    def fp(k, rr):
                        a_ = 2 * math.pi * k / 16
                        uy, uz = rr * math.sin(a_), rr * math.cos(a_)
                        yy_ = yc_ + uy / ln_
                        xf_ = xc + d * (0.8 * h - 0.3 * h * (yy_ - y0) / hh + 0.4)
                        return [xf_, yy_, zc + dz_ + uz]
                    c_ = fp(0, 0)
                    tris_ = []
                    for k in range(16):
                        p0, p1 = fp(k, pr_), fp(k + 1, pr_)
                        tris_ += (c_ + p0 + p1) if d > 0 else (c_ + p1 + p0)
                    PART_MESH.append((label, "glass", tris_))
        else:
            vcyl(label, xc, zc, sp["hood"], y0, y0 + sp["hood_h"])
        # 砲身と砲口の穴: 内径は口径から（"12x2" なら12インチ）。主砲は穴の入口に溝（ライフリング。砲塔の種類ごとの "rifling"）を入れる。
        # 副砲は浅い穴だけ。"muzzle_r": 主砲の砲口の外の半径（根元の sp["r"] から砲口へ細くする。三笠）
        cal = int(re.match(r"\d+", t["kind"]).group()) * IN_UNITS
        main_ = sp["cls"] == "main"
        rif = sp.get("rifling") if main_ else None
        for dz in ([0] if sp["barrels"] == 1 else [-sp["gap"], sp["gap"]]):
            a, b = xc + d * sp["hood"] * 0.6, xc + d * sp["len"]
            bored_barrel(label, "x", a, b, y0 + sp["hood_h"] * 0.55, zc + dz, sp["r"], cal / 2, 12 if main_ else 4, d,
                         (rif[0], rif[1] * cal, rif[2]) if rif else None, n=20 if main_ else 16, r_mz=defn.get("muzzle_r") if main_ else None, m=12 if main_ else 10)

    # 煙突（付け根の太い筒・本体・上の黒い帯）
    for fn in defn["funnels"]:
        x, z, r, top, y0 = X(fn["f"]), fn.get("z", 0), fn["r"], fn["top"], roof_at(defn, fn["f"])
        if fn.get("rz"):
            vell("sup", x, z, r + 7, fn["rz"] + 7, y0, y0 + 14)
        else:
            vcyl("sup", x, z, r + 7, y0, y0 + 14)
        yb = round(top - defn.get("funnel_band", 0.2) * (top - (y0 + 14)))     # 煙突の上の黒い帯が始まる高さ
        if fn.get("step"):
            # 2段の煙突（下の太い外筒と、その上の少し細い筒）。"step": 段の高さ、"r2": 上の筒の半径（吾妻は側面図で読んだ）
            st_, r2_ = fn["step"], fn["r2"]
            vcyl("fun", x, z, r, y0 + 14, st_)
            vcyl("cap", x, z, r + 0.4, st_ - 6, st_)      # 段の所の帯（側面図で、外筒の上の縁に太い線）
            yb = max(yb, st_ + 10)
            vcyl("fun", x, z, r2_, st_, yb)
            vcyl("cap", x, z, r2_ + 0.6, yb, top)
            continue
        if fn.get("rz"):
            # 小判形（"rz": 左右の半径。"r" は前後の半径）。根元の台も同じ形
            rz_ = fn["rz"]
            vell("fun", x, z, r, rz_, y0 + 14, yb)
            vell("cap", x, z, r + 0.6, rz_ + 0.6, yb, top)
            continue
        vcyl("fun", x, z, r, y0 + 14, yb)
        vcyl("cap", x, z, r + 0.6, yb, top)

    # 見張り台も帆桁もない細い柱（ナヴァリンの艦橋の後ろ。"poles": [(前後の位置 f, 先の高さ, 半径), ...]。上部構造の屋根から立てる）
    for f_, top_, r_ in defn.get("poles", ()):
        vcyl("mast", X(f_), 0, r_, roof_at(defn, f_), top_)

    # マスト（下の柱・見張り台2段・上の柱・帆桁2本）
    for m in defn["masts"]:
        x, y0 = X(m["f"]), deck_at(defn, m["f"])
        ms_ = mast_spec(defn, m)
        top, lower = ms_["top"], ms_["lower"]
        vcyl("mast", x, 0, 6, y0, lower)                   # 太い下の柱
        for t0_, t1_, tr_ in ms_["tower"]:                 # マストの下の太い白い塔（ウシャーコフ級。"tower": [(下の端, 上の端, 半径), ...]。下の端 0 は甲板から）
            vcyl("sup", x, 0, tr_, max(t0_, y0), t1_)
        pl_ = ms_["poles"]
        for k in range(1, len(pl_)):                       # 継いだ上の柱と、重なりの上下を止める帯（下の柱の先の帽子と、上の柱の根元の台）
            a0, a1, ar, ad = pl_[k - 1]
            b0, b1, br, bd = pl_[k]
            vcyl("mast", x + bd, 0, br, b0, b1)
            if bd != ad:
                xa, xb = min(x + ad - ar, x + bd - br) - 1, max(x + ad + ar, x + bd + br) + 1
                hw_ = max(ar, br) + 1
                if a1 - b0 <= 15:                          # 重なりが短い継ぎ目は、重なり全体を1つの四角い帽子で包む（三笠の約41mの継ぎ目は写真で高さ約1mの箱）
                    vbox("mast", xa, xb, hw_, b0, a1 + 1)
                else:
                    vbox("mast", xa, xb, hw_, a1 - 3, a1 + 1)
                    vbox("mast", xa, xb, hw_, b0, b0 + 3)
        x_m = x
        for ty, tr, th in ms_["tops"]:                     # 見張り台（戦闘檣楼）: 人が中に立てる桶の形。床（上り口の穴つき）と、まわりの薄い壁。上は開いている
            x = x_m + tub_dx(ms_, ty)
            fl_ = top_floor(tr, tub_tower_r(ms_, ty))
            shapes_ = [{"type": "circle", "cx": x, "cy": 0, "r": tr}]
            if top_standable(tr, tub_mast_r(ms_, ty)):  # 上り口の穴は、人が立てる大きさの見張り台だけ
                shapes_.append({"type": "circle", "cx": x + fl_["hole"][0], "cy": 0, "r": fl_["hole"][1]})
            cmd("sketch.create", {"plane": "floor", "offset": ty, "shapes": shapes_})
            cmd("extrude", {"depth": fl_["t"], "mode": "new", "label": "mast"})
            if m.get("cone") and (ty, tr, th) == ms_["tops"][0]:   # 見張り台の下面を、下へ細くなる逆さの円錐（段を重ねて近づける）。"cone": 円錐の深さ（オスリャービャ。写真で白い円錐形の底）
                cd_, ns_ = m["cone"], 4
                for q_ in range(ns_):
                    rq_ = tr - (tr - 4) * (q_ + 0.5) / ns_
                    cmd("sketch.create", {"plane": "floor", "offset": ty - cd_ * (q_ + 1) / ns_, "shapes": [{"type": "circle", "cx": x, "cy": 0, "r": rq_}]})
                    cmd("extrude", {"depth": cd_ / ns_, "mode": "new", "label": "mast"})
            cmd("sketch.create", {"plane": "floor", "offset": ty + fl_["t"], "shapes": [{"type": "circle", "cx": x, "cy": 0, "r": tr},
                                                                                     {"type": "circle", "cx": x, "cy": 0, "r": tr - fl_["wall_t"]}]})
            cmd("extrude", {"depth": top_wall(th), "mode": "new", "label": "mast"})
            if ms_["arms"] and (ty, tr, th) == ms_["tops"][0]:
                # 桶の底から左右へ張り出す三角形の板の腕（外へ行くほど細い。丸い軽め穴つき）。腕の先に上の柱を支える綱を掛ける
                # （三笠は1905年の写真。"arms": (腕の先の中心からの距離, 根元の板の深さ, 穴の数)）
                at_, ad_, an_ = ms_["arms"]
                # 板はマストの柱の面から生え、桶の床の下を通って外へ出る（井内さん「その穴の空いた三角形のパーツはマストから生えてると思う」）。
                # 上の辺は床の下の面で水平、下の辺はマストの所がいちばん低く、先へ斜めに上がって細くなる。軽め穴は桶の外に見える所だけ、マスト寄りが大きい
                mr_ = 6 if ty < lower else 3
                for sd in (1, -1):
                    z0, z1 = sd * (mr_ - 0.5), sd * at_
                    shp = [{"type": "poly", "closed": True, "pts": [[-z0, ty], [-z1, ty], [-z1, ty - 2], [-z0, ty - ad_]]}]
                    for q in range(an_):
                        zq = tr + 1.5 + (at_ - tr - 4) * (q + 0.5) / an_
                        dep = ad_ + (2 - ad_) * (zq - mr_) / (at_ - mr_)
                        shp.append(_ngon(-sd * zq, ty - dep / 2, min(dep * 0.32, 2.2 - 0.4 * q), 8))
                    cmd("sketch.create", {"plane": "side", "offset": x - 0.8, "shapes": shp})
                    cmd("extrude", {"depth": 1.6, "mode": "new", "label": "mast"})
            if m.get("platform"):                          # 桶の外の広い床と、その縁の深い桁（三笠は1905年の写真と模型の写真）。"platform": (床の外の半径, 縁の桁の深さ)
                pr_, pd_ = m["platform"]
                cmd("sketch.create", {"plane": "floor", "offset": ty, "shapes": [{"type": "circle", "cx": x, "cy": 0, "r": pr_},
                                                                              {"type": "circle", "cx": x, "cy": 0, "r": tr - 0.5}]})
                cmd("extrude", {"depth": fl_["t"], "mode": "new", "label": "mast"})
                cmd("sketch.create", {"plane": "floor", "offset": ty - pd_, "shapes": [{"type": "circle", "cx": x, "cy": 0, "r": pr_},
                                                                                    {"type": "circle", "cx": x, "cy": 0, "r": pr_ - 2}]})
                cmd("extrude", {"depth": pd_, "mode": "new", "label": "mast"})
        x = x_m
        for yy, half, *_ in ms_["yards"]:                 # 帆桁（その高さの柱に付ける）
            xd_ = x + pole_dx(ms_, yy)
            vbox("mast", xd_ - 1.5, xd_ + 1.5, half, yy, yy + 3)

    # 艦橋（前: 司令塔・艦橋の床・海図室 / 後: 支えの箱・床）
    # 艦橋の床・羅針艦橋の床・階段の段の板は鉄（井内さん「船の甲板は木材張りだけど、艦橋は鉄だと思う。艦橋の屋根も鉄」）。
    # 木の板張りの役割 "deck" ではなく、塗った鉄の役割 "barb"（色は船体と同じ灰色）にする。18種類とも同じ決まり
    for b in defn["bridges"]:
        x, y = X(b["f"]), roof_at(defn, b["f"])
        dd, td = b.get("deck_dy", 24), b.get("top_dy", 42)   # 張り出した床の上面と、羅針艦橋の床（海図室の屋根）の、上部構造の屋根からの高さ
        if b["kind"] == "fore" and b.get("round"):
            # 丸い艦橋（ニコライ1世。1905年の写真）: 砲塔の後ろの太い円形の基部、その上の円環の床（左右へ細い通路が伸びる）、床の上の円形の窓つきの海図室。
            # "round": {"base_r": 基部の半径, "ring_r": 円環の床の外の半径, "house_r": 海図室の半径, "walk": (通路の前後の片幅, 通路の先の片幅)}
            rd_, cx_ = b["round"], x + b.get("dx", 0)
            dt_ = b.get("deck_t", 2)
            vcyl("sup", cx_, 0, rd_["base_r"], y, y + dd - dt_)
            vcyl("barb", cx_, 0, rd_["ring_r"], y + dd - dt_, y + dd)
            wd_, ww_ = rd_["walk"]
            vbox("barb", cx_ - wd_, cx_ + wd_, ww_, y + dd - dt_, y + dd)
            vcyl("sup", cx_, 0, rd_["house_r"], y + dd, y + td)
            continue
        if b["kind"] == "fore":
            # "dx": 司令塔・海図室・羅針艦橋を、マストより前へずらす量（三笠は写真と図で読んだ）。張り出した床はマストの後ろから海図室の前まで
            dx = b.get("dx", 0)
            vcyl("sup", x + b.get("ct_x", 26 + dx), 0, b.get("ct_r", 18), y, y + 22)     # 司令塔。"ct_x": マストからの前後の位置
            # "deck_to": 張り出した床の前の端（マストからの距離）。"deck_t": 床の厚み。"house": 海図室の前後の範囲（マストからの距離）
            h0, h1 = b.get("house", (dx - 10, dx + 20))
            if b.get("deck_plan"):                         # 床の形を上から見た多角形で持つ艦（三笠: 部屋の前で少し前へ出て、左右へ廊下のように細く張り出す）
                vpoly("barb", plan_full(x, b["deck_plan"]), y + dd - b.get("deck_t", 2), y + dd)
            else:
                vbox("barb", x + b.get("deck_from", -26), x + b.get("deck_to", 42 + dx), b.get("wing", 86), y + dd - b.get("deck_t", 2), y + dd)
            if b.get("base"):                              # 床の下の背の高い台（司令塔を含む構造）。"base": (前後の後ろ, 前, 片幅)（マストからの距離）
                b0, b1, bw = b["base"]
                if b.get("base_wrap"):                     # 砲塔の台を後ろから抱える広い台。甲板から艦橋の床まで（三笠はプラモデルの写真）
                    # "base_low": 台は上部構造の1段の高さ（屋根 y）まで。その上の床は、司令塔と柱で支える（三笠の模型の全体の写真）
                    # "base_top": 台の上面の、上部構造の屋根からの高さ。根元（甲板）の平面形のまま、この高さまで1つの塊で立ち上げる（三笠。井内さん「根元の形のまま今の高さまで伸びるはず」）
                    btop = (y + b.get("base_top", 0)) if b.get("base_low") else y + dd - b.get("deck_t", 2)
                    vpoly("sup", base_wrap_plan(defn, b, x), deck_at(defn, b["f"]), btop)
                    if b.get("base_hi"):                   # 台のいちばん前（砲塔のすぐ後ろ）だけ、もう1段高い箱。"base_hi": (前後の長さ, 屋根からの高さ, 片幅)
                        hd, hh, hw_ = b["base_hi"]
                        xf = max(px_ for px_, _ in base_wrap_plan(defn, b, x))
                        vbox("sup", xf - hd, xf, hw_, y, y + hh)
                    if b.get("base_low"):
                        for px_, pz_ in b.get("posts", ()):     # 床を支える柱（マストからの前後, 片幅）
                            for sd in (1, -1):
                                vcyl("sup", x + px_, sd * pz_, 1.6, deck_at(defn, b["f"]), y + dd - b.get("deck_t", 2))
                else:
                    vbox("sup", x + b0, x + b1, bw, y, y + dd - b.get("deck_t", 2))
            if b.get("house_t"):                           # 上から見てT字の海図室: 前が広く後ろが狭い。"house_t": (前と後ろの境, 前の片幅, 後ろの片幅)（マストから）
                sp_, fw_, rw_ = b["house_t"]
                vbox("sup", x + h0, x + sp_, rw_, y + dd, y + td)
                vbox("sup", x + sp_, x + h1, fw_, y + dd, y + td)
            elif b.get("house_round"):                     # 前が半円の海図室（ナヴァリン。1902年の写真で、煙突の前の白い低い部屋の前の面が丸い）。"house_round": 片幅
                hw_ = b["house_round"]
                vpoly("sup", house_round_plan(x, h0, h1, hw_), y + dd, y + td)
            else:
                vbox("sup", x + h0, x + h1, 22, y + dd, y + td)
        elif b.get("aft_plan"):
            # 後ろの艦橋を側面図の高さと前後で組む（八雲。Jane's 型の側面図）。"aft_plan": {"block": (後ろ, 前, 片幅, 上面の高さ), "house": (後ろ, 前, 片幅, 下の高さ, 上の高さ),
            #   "floor": (後ろ, 前, 片幅, 下の高さ, 上の高さ), "post": (前後, 半径, 下の高さ, 上の高さ)}。前後は艦橋の中心からの距離（+ が艦首）、高さは上部構造の屋根から
            ap_ = b["aft_plan"]
            bk_ = ap_["block"]; vbox("sup", x + bk_[0], x + bk_[1], bk_[2], y, y + bk_[3])
            hs_ = ap_["house"]; vbox("sup", x + hs_[0], x + hs_[1], hs_[2], y + hs_[3], y + hs_[4])
            fl_ = ap_["floor"]; vbox("barb", x + fl_[0], x + fl_[1], fl_[2], y + fl_[3], y + fl_[4])
            ps_ = ap_["post"]; vcyl("sup", x + ps_[0], 0, ps_[1], y + ps_[2], y + ps_[3])
        else:
            a0, a1 = x + b.get("deck_from", -46), x + b.get("deck_to", 14)
            if b.get("open"):                              # 床の下が箱でなく、柱と腕木で支えた吹きさらし（三笠は1905年の写真）
                w = b.get("wing", 60)
                xe = max(a0 + 6, X(sup["rows"][0][0]) + 4) if b.get("deck_from") is not None else x - 40   # 柱は上部構造の屋根の上だけに立てる
                for px, pz in ((xe, w * 0.55), (xe, -w * 0.55), (x + 8, w * 0.55), (x + 8, -w * 0.55)):
                    vcyl("sup", px, pz, 2.5, y, y + 18)
            else:
                vbox("sup", x - 32, x + 2, 25, y, y + 18)
            vbox("barb", a0, a1, b.get("wing", 60), y + 18, y + 20)
            if b.get("house"):                             # 床の上の小さな部屋。"house": (後ろ, 前, 片幅)（マストからの距離）
                q0, q1, qw = b["house"]
                vbox("sup", x + q0, x + q1, qw, y + 20, y + 38)

    # 砲郭の副砲（1門ずつ別の部品 s00, s01, ... にして、ゲームで敵のほうへ向けられるようにする）
    for i, g in enumerate(defn["guns"]):
        y, zp = gun_mount(defn, g)
        for k, s in enumerate((1, -1)):
            a, b = s * zp, s * (zp + 52)
            bored_barrel(f"s{i * 2 + k:02d}", "z", a, b, X(g["f"]), y, 2.6, defn.get("gun_cal", 6) * IN_UNITS / 2, 4, s, n=16, m=10)      # 浅い穴（0.4m）
            # 砲郭（砲を囲む、丸い装甲の部屋）。主甲板の砲郭は舷側とほぼ同じ面にあって、凹みの中に丸い壁が見える。
            # 上甲板の砲郭は上部構造の壁から丸く張り出す。盾だけの砲（"upper_mount": "shield"）は小さな盾にする
            ek = emb_kind(defn, g)
            st_ = stacked_casemate(defn, g)
            if st_ == "skip":
                pass                                    # 2階建ての砲郭の下の階。壁は上の階の砲で作る
            elif st_:
                # 2階建ての丸い砲郭（浅間型・出雲型）: 主甲板の高さから上甲板の砲の上まで、舷側に1本の丸い塔を立てる
                zc = s * (hf.w(st_["f"], st_["y0"] + 10) - 4)
                ytop = max(y + 11, defn["superstructure"]["top"] + 2)      # 写真では塔の上が上部構造の屋根の高さまで届き、平らな縁が付く
                vcyl("barb", X(st_["f"]), zc, st_["r"], st_["y0"], ytop)
                vcyl("barb", X(st_["f"]), zc, st_["r"] + 1.5, ytop - 2, ytop + 0.5)
            elif g["deck"] == "main":
                vcyl("barb", X(g["f"]), s * (zp - (3 if ek in ("fore", "aft", "both") else 5 if ek == "port" else 0)), 20, y - 11, y + (13 if ek else 11))
            elif defn.get("upper_mount") == "shield":
                vcyl("barb", X(g["f"]), s * (zp + 6), 9, y - 7, y + 7)
            elif defn.get("upper_mount") == "port":
                pass                                    # 上部構造の平らな壁に四角い砲門が開いているだけ（砲門は詳細版で描く）
            elif g.get("face"):
                vcyl("barb", X(g["f"]), s * zp, 18, y - 11, min(y + 12, defn["superstructure"]["top"]))
            else:
                vcyl("barb", X(g["f"]), s * zp, 16, y - 11, y + 11)

    # 短艇
    for f, z in defn["boats"]:
        y = roof_at(defn, f)
        for s in (-1, 1):
            x = X(f)
            vpoly("boat", [(x - 45, s * z), (x - 30, s * z - 11), (x + 28, s * z - 11), (x + 45, s * z),
                           (x + 28, s * z + 11), (x - 30, s * z + 11)], y + 6, y + 15)


# ---------- 書き出し ----------
ROLES = ["hull", "bottom", "deck", "sup", "barb", "fun", "cap", "mast", "gun", "boat", "turret", "crest", "rail", "glass", "vent", "light", "anchor"]
CADKIT_COLORS = {"hull": "#70757a", "bottom": "#7a2f28", "deck": "#b79a6c", "sup": "#7b8085", "barb": "#70757a",
                 "fun": "#7b8085", "cap": "#5c6064", "mast": "#5a5148", "gun": "#3c3f42", "boat": "#e8e4d8", "turret": "#666b70", "crest": "#d9a520",
                 "rail": "#5c6064", "glass": "#1a2228", "vent": "#7b8085", "light": "#d8d8d0", "anchor": "#1c1c1c"}
IS_TURRET, IS_GUN = re.compile(r"t\d\d"), re.compile(r"s\d\d")


def parse_obj(text):
    """OBJ を体ごとの三角形に分ける。戻り: [(名前, [x,y,z,...] 9つで1三角形)]"""
    verts, bodies, cur = [], [], None
    for line in text.splitlines():
        if line.startswith("v "):
            _, x, y, z = line.split()[:4]
            verts.append((float(x), float(y), float(z)))
        elif line.startswith("o ") or line.startswith("g "):
            cur = (line[2:].strip(), [])
            bodies.append(cur)
        elif line.startswith("f "):
            idx = [int(p.split("/")[0]) for p in line.split()[1:]]
            idx = [i - 1 if i > 0 else len(verts) + i for i in idx]
            if cur is None:
                cur = ("body", [])
                bodies.append(cur)
            for k in range(1, len(idx) - 1):
                for i in (idx[0], idx[k], idx[k + 1]):
                    cur[1].extend(verts[i])
    return [b for b in bodies if b[1]]


def key_of(name):
    """体の名前（"deck 24" や "deck_24"、合体した船体は "合体(上) 22"）から、部品の種類を取り出す。"""
    base = re.sub(r"[ _]\d+$", "", name.strip())
    return "hull" if base.startswith(("合体", "hull")) else base


def role_of(key, max_y):
    if IS_TURRET.fullmatch(key):
        return "turret"
    if IS_GUN.fullmatch(key):
        return "gun"
    if key == "hull":
        return "bottom" if max_y <= RED_TOP + 0.5 else "hull"
    return key if key in ROLES else "deck" if key == "deckflat" else "sup"


def base_wrap_plan(defn, b, x):
    """艦橋の台を上から見た形（"base_wrap"）。後ろは "base" の後ろの端、左右は片幅 bw のまっすぐな壁。
    前は、前の砲塔の台の円のいちばん後ろの点より0.2m後ろに置いた平らな面で、左右の角を45°に落とす（上から見て前に凸の台形）。
    台のどこも、その点より前へ出さない（砲塔を左右から挟まない）。"base_cut": 角を落とす幅。戻り: 1周の多角形 [(X, Z), ...]"""
    L = defn["length"]
    b0, _, bw = b["base"]
    t = min((q for q in expand_turrets(defn) if q["z"] == 0 and q["dir"] * (q["f"] - b["f"]) > 0), key=lambda q: abs(q["f"] - b["f"]))
    xt, R = -L / 2 + t["f"] * L, t["spec"]["barb"] + 2
    xf = xt - t["dir"] * R                                 # 前の面（砲塔の台の円の後ろの端の0.2m後ろ）
    cf = b.get("base_cut", 20)
    half = [(x + b0, 0), (x + b0, bw), (xf - t["dir"] * cf, bw), (xf, bw - cf), (xf, 0)]
    return plan_full(0, half)


def house_round_plan(x, h0, h1, hw, n=8):
    """前が半円の部屋を上から見た形。後ろは h0 の平らな面、前は h1 を先にした半径 hw の半円（マストからの距離）。戻り: 1周の多角形 [(X, Z), ...]"""
    xc = x + h1 - hw
    pts = [(x + h0, -hw)] + [(xc + hw * math.sin(math.pi * k / n), -hw * math.cos(math.pi * k / n)) for k in range(n + 1)] + [(x + h0, hw)]
    return pts


def plan_full(x, half):
    """右舷の側だけの点 [(マストからの前後, 片幅), ...]（艦の中心線から中心線まで）を、左舷へ折り返して1周の多角形にする。戻り [(X, Z), ...]"""
    pts = [(x + a, c) for a, c in half]
    return pts + [(px, -pz) for px, pz in reversed(pts) if pz != 0]


def bridge_of(defn):
    """羅針艦橋（前の艦橋の海図室の上の床）の、床の真ん中の位置と高さ（m）。ゲームの「艦橋に立つ」が使う。"""
    L = defn["length"]
    b = next(q for q in defn["bridges"] if q["kind"] == "fore")
    bx = -L / 2 + b["f"] * L + b.get("dx", 0)
    # "mast": 羅針艦橋の床の基準の位置から見た、いちばん近いマストの柱の前後の位置（m。前がプラス）。床の範囲（前へ−1.4〜4.6m）の外なら null
    m = min(defn["masts"], key=lambda q: abs(-L / 2 + q["f"] * L - bx))
    dm = round((-L / 2 + m["f"] * L - bx) * UNIT_M, 2)
    fl = b.get("floor", (-14, 46, 34))
    a0, a1, aw = fl[0] * UNIT_M, fl[1] * UNIT_M, fl[2] * UNIT_M
    # "area": 人が立てる床の範囲 [後ろの端, 前の端, 片側の幅]（基準の位置からの m）
    out = {"x": round(bx * UNIT_M, 2), "y": round((roof_at(defn, b["f"]) + b.get("top_dy", 42) + 1.2) * UNIT_M, 2), "mast": dm if a0 <= dm <= a1 else None,
           "area": [round(a0, 2), round(a1, 2), round(aw, 2)]}
    if b.get("deck_plan"):
        # "wings": 左右へ張り出したテラスの、人が立てる範囲。"y" は床の上面の高さ（m）。"rects" は [後ろの端, 前の端, 内側の幅, 外側の幅]
        # （基準の位置 x からの前後 m、中心線からの横 m。左右対称なので片舷だけ書く）
        tip = max(c for _, c in b["deck_plan"])
        txs = [a for a, c in b["deck_plan"] if c == tip]
        inner = (b.get("house_t") or (0, 22))[1] + 2
        dx_ = b.get("dx", 0)
        out["wings"] = {"y": round((roof_at(defn, b["f"]) + b.get("deck_dy", 24)) * UNIT_M, 2),
                        "rects": [[round((min(txs) - dx_) * UNIT_M, 2), round((max(txs) - dx_) * UNIT_M, 2), round(inner * UNIT_M, 2), round((tip - 5) * UNIT_M, 2)]]}
        h1_ = (b.get("house") or (0, 0))[1]
        fx_ = max(a for a, _ in b["deck_plan"])
        if fx_ - h1_ >= 8:                                 # 海図室の前の廊下（部屋の前の壁からテラスの前の縁まで、0.8m 以上あれば人が立てる範囲に足す）
            fw_ = max(c for a, c in b["deck_plan"] if a == fx_)
            out["wings"]["rects"].append([round((h1_ + 2 - dx_) * UNIT_M, 2), round((fx_ - 3 - dx_) * UNIT_M, 2), 0.0, round((fw_ - 5) * UNIT_M, 2)])
    return out


def export(ship_id, defn):
    L = defn["length"]
    X = lambda f: round(-L / 2 + f * L, 1)
    obj = cmd("file.export", {"format": "obj"})["result"]["text"]
    (PROJ / "ships" / f"{ship_id}.obj").write_text(obj, encoding="utf-8")
    bodies = parse_obj(obj)
    tdefs = expand_turrets(defn)
    parts = {"static": {"pos": [], "role": []}}
    stats, guns, turrets = {}, {}, {}
    bodies = [(n_, t_) for n_, t_ in bodies if key_of(n_) != "deckflat"]      # 反りのない目安の板は、ゲーム用には使わない
    bodies += [("deck", camber_mesh(*cd)) for cd in CAMBER_DECKS]
    bodies += [(k_, t_, r_) for k_, r_, t_ in PART_MESH]          # 砲口の穴（役割を決めて部品へ足す）
    for name, tris, *forced in bodies:
        key = key_of(name)
        role = role_of(key, max(tris[1::3]))
        forced = forced[0] if forced else None
        n = len(tris) // 9
        stats[role] = stats.get(role, 0) + n
        if role == "turret":                      # 砲塔。付け根を原点にして「前向き」で持つ
            t = tdefs[int(key[1:])]
            px, pz, sp = X(t["f"]), t["z"], t["spec"]
            p = parts.setdefault(key, {"pivot": [round(px * UNIT_M, 2), 0, round(pz * UNIT_M, 2)], "pos": [], "role": []})
            for i in range(0, len(tris), 3):
                x, y, z = tris[i] - px, tris[i + 1], tris[i + 2] - pz
                p["pos"].extend((x, y, z) if t["dir"] > 0 else (-x, y, -z))
            p["role"].extend([ROLES.index(forced or "turret")] * n)
            if forced:
                continue
            y0 = t["base"] + (sp.get("barb_h", 11) if sp["barb"] else 0)
            turrets[key] = {"part": key, "x": round(px * UNIT_M, 2), "z": round(pz * UNIT_M, 2), "y": round((y0 + sp["hood_h"] * 0.55) * UNIT_M, 2),
                            "len": round(sp["len"] * UNIT_M, 2), "gap": round((0 if sp["barrels"] == 1 else sp["gap"]) * UNIT_M, 2),
                            "barrels": sp["barrels"], "cls": sp["cls"], "pow": sp["pow"], "reload": sp["reload"], "reach": sp["reach"], "ready": sp.get("ready"), "kind": t["kind"],
                            "rest": t["rest"], "arc": t["half"], "stow": t["stow"]}
        elif role == "gun":                       # 砲郭の副砲1門。付け根を原点にして「前向き」で持つ
            g = defn["guns"][int(key[1:]) // 2]
            _, zp = gun_mount(defn, g)
            side = 1 if sum(tris[2::3]) > 0 else -1          # 書き出した形がどちらの舷にあるかで決める
            px, pz = X(g["f"]), side * zp
            p = parts.setdefault(key, {"pivot": [round(px * UNIT_M, 2), 0, round(pz * UNIT_M, 2)], "pos": [], "role": []})
            for i in range(0, len(tris), 3):
                x, y, z = tris[i] - px, tris[i + 1], tris[i + 2] - pz
                p["pos"].extend((z, y, -x) if side > 0 else (-z, y, x))
            p["role"].extend([ROLES.index(forced or "gun")] * n)
            if forced:
                continue
            guns[key] = {"part": key, "x": round(px * UNIT_M, 2), "z": round(pz * UNIT_M, 2), "y": round(sum(tris[1::3]) / (len(tris) // 3) * UNIT_M, 2),
                         "side": side, "deck": g["deck"], "arc": g["arc"], "reach": defn.get("gun_reach", GUN_REACH), "reload": defn.get("gun_reload", GUN_RELOAD), "pow": defn.get("gun_pow", 1)}
        else:
            parts["static"]["pos"].extend(tris)
            parts["static"]["role"].extend([ROLES.index(role)] * n)
    xs = parts["static"]["pos"][0::3]; ys = parts["static"]["pos"][1::3]; zs = parts["static"]["pos"][2::3]
    hull_z = [z for name, tris, *_ in bodies if key_of(name) == "hull" for z in tris[2::3]]
    bbox = {"x": [min(xs), max(xs)], "y": [min(ys), max(ys)], "z": [min(hull_z), max(hull_z)]}
    for p in parts.values():          # m にして、小数2桁へ丸める
        p["pos"] = [round(v * UNIT_M, 2) for v in p["pos"]]
    model = {
        "id": ship_id, "name": defn["name"], "roles": ROLES,
        "length": round(L * UNIT_M, 1), "beam": round((bbox["z"][1] - bbox["z"][0]) * UNIT_M, 1), "kn": defn["kn"],
        "funnels": [{"x": round(X(fn["f"]) * UNIT_M, 2), "z": round(fn.get("z", 0) * UNIT_M, 2), "y": round(fn["top"] * UNIT_M, 2)} for fn in defn["funnels"]],
        # 砲の位置と撃てる向き。turrets は rest（射界の真ん中の向き）から左右へ arc 度、stow は撃たないときの向き。
        # guns の arc は、艦首0°〜艦尾180°をその舷の側へ測った範囲。
        "weapons": {"turrets": [turrets[k] for k in sorted(turrets)], "guns": [guns[k] for k in sorted(guns)]},
        "bridge": bridge_of(defn),
        "tops": tops_of(defn),
        "parts": parts,
    }
    js = "window.SHIP_MODELS=window.SHIP_MODELS||{};window.SHIP_MODELS[%s]=%s;\n" % (
        json.dumps(ship_id), json.dumps(model, ensure_ascii=False, separators=(",", ":")))
    (PROJ / "ships" / f"{ship_id}.js").write_text(js, encoding="utf-8")
    return {"bodies": len(bodies), "triangles": sum(stats.values()), "length_m": model["length"], "beam_m": model["beam"],
            "draught_m": round(-bbox["y"][0] * UNIT_M, 1), "top_m": round(bbox["y"][1] * UNIT_M, 1),
            "turrets": len(turrets), "guns": len(guns), "funnels": len(defn["funnels"]), "masts": len(defn["masts"]), "js_kb": len(js) // 1024}


# ---------- 近くで見るための細部（詳細版） ----------
# 眺めるモードのときだけ読み込む、別のファイル ships/<名前>_detail.js を作る。
# 細部は、当時の戦艦・巡洋艦に共通の作り（手すり、舷窓、通風筒、小口径砲、探照灯、短艇の吊り柱、錨、張り綱、旗竿など）を、
# その艦の甲板・上部構造・煙突・マスト・艦橋の配置に合わせて、決まりで並べたもの。艦ごとの図面どおりの位置ではない。
# 艦ごとに資料から決めているのは、小口径砲の数（"light_guns"。要目の値）と、水雷防御網の有無（"nets"。Jane's の図に網の棚がある艦）だけ。

def _ngon(cx, cy, r, n=8):
    import math
    return {"type": "poly", "closed": True, "pts": [[round(cx + r * math.cos(2 * math.pi * k / n), 2), round(cy + r * math.sin(2 * math.pi * k / n), 2)] for k in range(n)]}


def posts(label, pts_xz, r, y0, y1, n=8):
    """縦の細い柱をまとめて作る（8角形。細かい部品の三角形を減らすため、円は使わない）。"""
    if pts_xz:
        cmd("sketch.create", {"plane": "floor", "offset": y0, "shapes": [_ngon(x, -z, r, n) for x, z in pts_xz]})
        cmd("extrude", {"depth": y1 - y0, "mode": "new", "label": label})


def boxes(label, rects, y0, y1):
    """上から見た長方形をまとめて押し出す。rects = [(x0, x1, z0, z1), ...]"""
    if rects:
        cmd("sketch.create", {"plane": "floor", "offset": y0, "shapes": [{"type": "rect", "x": min(a, b), "y": -max(c, d), "w": abs(b - a), "h": abs(d - c)} for a, b, c, d in rects]})
        cmd("extrude", {"depth": y1 - y0, "mode": "new", "label": label})


def hz(label, x, y, z0, z1, r, n=8):
    """左右向きの短い棒。"""
    cmd("sketch.create", {"plane": "front", "offset": min(z0, z1), "shapes": [_ngon(x, y, r, n)]})
    cmd("extrude", {"depth": abs(z1 - z0), "mode": "new", "label": label})


def hx(label, x0, x1, y, z, r, n=8):
    """前後向きの短い棒。"""
    cmd("sketch.create", {"plane": "side", "offset": min(x0, x1), "shapes": [_ngon(-z, y, r, n)]})
    cmd("extrude", {"depth": abs(x1 - x0), "mode": "new", "label": label})


def build_detail(defn):
    """細部を作る。戻り: (線のリスト, 旗のリスト)。線は張り綱・手すりの綱など、太さのない線として描くもの [x1,y1,z1,x2,y2,z2]。"""
    L, D = defn["length"], defn["deck"]
    X = lambda f: round(-L / 2 + f * L, 1)
    hf, fc, sup = HullForm(defn), defn.get("forecastle"), defn["superstructure"]
    S, rows = sup["top"], sup["rows"]
    lines, flags = [], []
    seg = lambda a, b: lines.append([round(v, 1) for v in (*a, *b)])
    frange = lambda a, b, step: [round(a + (b - a) * k / max(1, round((b - a) / step)), 4) for k in range(max(1, round((b - a) / step)) + 1)]

    # 手すり（甲板の縁に柱を立て、綱を2本渡す）
    def rail(fs, y, inset=2.5):
        for sd in (1, -1):
            pts = [(X(f), sd * (hf.w(f, y) - inset)) for f in fs]
            posts("rail", pts, 0.55, y, y + 10, 6)
            for a, b in zip(pts, pts[1:]):
                for h in (5, 10):
                    seg((a[0], y + h, a[1]), (b[0], y + h, b[1]))
    if fc:
        rail(frange(hf.f_aft + 0.012, fc["from"] - 0.01, 0.03), D)
        rail(frange(fc["from"] + 0.01, hf.f_top - 0.012, 0.03), fc["top"])
    else:
        rail(frange(hf.f_aft + 0.012, hf.f_deck - 0.012, 0.03), D)
    for sd in (1, -1):                                   # 上部構造の屋根の縁
        pts = [(X(f), sd * (hw - 2)) for f, hw in rows]
        posts("rail", pts, 0.55, S, S + 10, 6)
        for a, b in zip(pts, pts[1:]):
            for h in (5, 10):
                seg((a[0], S + h, a[1]), (b[0], S + h, b[1]))

    # 舷窓（船体の側面に並ぶ丸い窓）。砲郭の近くには置かない
    gun_f = [g["f"] for g in defn["guns"] if g["deck"] == "main"]
    embs, bed = embrasures(defn, hf), anchor_bed(defn, hf)
    holes = [((e["cut"][0][0][0] + L / 2) / L - 0.008, (e["cut"][0][3][0] + L / 2) / L + 0.008, e["y0"] - 2, e["y1"] + 2) for e in embs]
    if bed:
        holes.append((bed["f0"] - 0.008, bed["f1"] + 0.008, bed["y0"] - 2, bed["y1"]))
    for y in ([D - 13] if D < 45 else [D - 13, D - 33]) + ([fc["top"] - 13] if fc else []):
        for f in frange(0.07, 0.93, 0.036):
            if any(abs(f - q) < 0.022 for q in gun_f) or (fc and y > D and f < fc["from"] + 0.01) or f > hf.stem(y) - 0.03:
                continue
            if any(a <= f <= b and c <= y <= d for a, b, c, d in holes):
                continue
            w = hf.w(f, y)
            for sd in (1, -1):
                hz("glass", X(f), y, sd * (w - 1.2), sd * (w + 0.5), 1.7)

    # 砲門の凹みの床（小さなデッキ）の縁に、柱と鎖の手すり
    for e in embs:
        for edge in e["edge"]:
            posts("rail", edge, 0.5, e["y0"] + 1.6, e["y0"] + 9.6, 6)
            for a, b in zip(edge, edge[1:]):
                for h in (5.6, 9.6):
                    seg((a[0], e["y0"] + h, a[1]), (b[0], e["y0"] + h, b[1]))
    # 平らな舷側の四角い砲門（凹みのない艦）。砲のまわりに暗い四角を置く
    for g in defn["guns"]:
        if emb_kind(defn, g) == "port":
            gy, zp = gun_mount(defn, g)
            boxes("glass", [(X(g["f"]) - 7, X(g["f"]) + 7, sd * (zp + 14.2), sd * (zp + 15.6)) for sd in (1, -1)], gy - 6, gy + 6)
        elif g["deck"] == "upper" and defn.get("upper_mount") == "port":
            gy, zp = gun_mount(defn, g)
            boxes("glass", [(X(g["f"]) - 6, X(g["f"]) + 6, sd * (zp + 9.4), sd * (zp + 10.7)) for sd in (1, -1)], gy - 7, gy + 7)

    # 煙突のまわり: 通風筒（曲がった吸い込み口を前へ向ける）と、煙突に沿う蒸気の管
    for fn in defn["funnels"]:
        x, z, r, top, y0 = X(fn["f"]), fn.get("z", 0), fn["r"], fn["top"], roof_at(defn, fn["f"])
        rz_ = fn.get("rz", r)
        vp = [(x + dx, z + sz * (rz_ + 9)) for dx in (-r - 13, r + 13) for sz in (1, -1)]
        posts("vent", vp, 3.2, y0, y0 + 22)
        for vx, vz in vp:
            hx("vent", vx - 1.5, vx + 7, y0 + 24, vz, 4.6)
        posts("fun", [(x + r + 1.6, z), (x - r - 1.6, z)], 1.5, y0 + 14, top - 3)
        for sx in (1, -1):                                # 煙突を支える綱
            for sz in (1, -1):
                seg((x + sx * r * 0.7, y0 + (top - y0) * 0.72, z + sz * rz_ * 0.7), (x + sx * (r + 40), y0 + 1, z + sz * (rz_ + 26)))

    # 小口径砲（水雷艇を追い払う砲）。半分は上部構造の屋根の縁、残りは艦首・艦尾寄りの船体の砲門
    n = defn.get("light_guns", 12)
    lp = defn.get("light_ports")
    if lp:                                  # 舷側の砲門の位置が分かっている艦（[(前後の位置, 高さ), ...] が片舷の分）
        n = 0
        for ent in lp:
            f, y = ent[0], ent[1]
            w = hf.w(f, ent[2]) + ent[3] if len(ent) > 2 else hf.w(f, y)      # (位置, 高さ, 張り出しの下の端の高さ, 張り出しの量)
            for sd in (1, -1):
                hz("gun", X(f), y, sd * (w - 4), sd * (w + 15), 1.0)
                boxes("glass", [(X(f) - 4, X(f) + 4, sd * (w - 0.6), sd * (w + 0.5))], y - 4, y + 4)
    up = max(2, n // 4) if n else 0
    f0, f1 = rows[1][0] + 0.02, rows[-2][0] - 0.02
    for k in range(up):
        f = f0 + (f1 - f0) * (k + 0.5) / up
        hw = sup_width(defn, f)
        posts("gun", [(X(f), sd * (hw - 8)) for sd in (1, -1)], 2.0, S, S + 7)
        for sd in (1, -1):
            hz("gun", X(f), S + 8.5, sd * (hw - 12), sd * (hw + 13), 1.0)
            boxes("gun", [(X(f) - 4, X(f) + 4, sd * (hw - 5.5), sd * (hw - 4.5))], S + 4, S + 13)       # 盾
    lo = max(0, n // 2 - up)
    for k in range(lo):
        f = (0.11 + 0.035 * (k // 2)) if k % 2 == 0 else (0.89 - 0.035 * (k // 2))
        y = (fc["top"] if fc and f > fc["from"] else D) - 22
        if y < 10 or f > hf.stem(y) - 0.04:
            continue
        w = hf.w(f, y)
        for sd in (1, -1):
            hz("gun", X(f), y, sd * (w - 4), sd * (w + 15), 1.0)
            boxes("glass", [(X(f) - 4, X(f) + 4, sd * (w - 0.6), sd * (w + 0.5))], y - 4, y + 4)      # 砲門（暗い四角）

    # 艦橋: 窓の帯、張り出しを支える柱、探照灯
    for b in defn["bridges"]:
        x, y, wing = X(b["f"]), roof_at(defn, b["f"]), b.get("wing", 86 if b["kind"] == "fore" else 60)
        dd, td = b.get("deck_dy", 24), b.get("top_dy", 42)
        if b["kind"] == "fore" and b.get("round"):
            rd_, cx_ = b["round"], x + b.get("dx", 0)
            hr_, rr_, (wd_, ww_) = rd_["house_r"], rd_["ring_r"], rd_["walk"]
            deck_y = y + dd
            # 海図室の窓（円の壁に沿って、細い縦長の暗い板）
            nwin_ = rd_.get("windows", 12)
            for k in range(nwin_):
                a_ = 2 * math.pi * (k + 0.5) / nwin_
                wx_, wz_ = cx_ + (hr_ + 0.3) * math.cos(a_), (hr_ + 0.3) * math.sin(a_)
                if rd_.get("win_w"):                         # 幅の広い背の高い窓（ニコライ1世。1905年の写真で、海図室の壁のほとんどが大きなガラス窓）。接線方向に win_w の幅
                    hw_, ca_, sa_ = rd_["win_w"] / 2, abs(math.cos(a_)), abs(math.sin(a_))
                    boxes("glass", [(wx_ - (0.4 + hw_ * sa_), wx_ + 0.4 + hw_ * sa_, wz_ - (0.4 + hw_ * ca_), wz_ + 0.4 + hw_ * ca_)], deck_y + 2, deck_y + (td - dd) - 2)
                else:
                    boxes("glass", [(wx_ - 1.6, wx_ + 1.6, wz_ - 1.6, wz_ + 1.6)], deck_y + 6, deck_y + (td - dd) - 4)
            # 円環の床と通路の縁の手すり（外側の輪郭に沿って）
            outl_ = []
            for k in range(33):
                a_ = math.pi * k / 32 - math.pi / 2
                zz_ = rr_ * math.sin(a_)
                outl_.append((cx_ + rr_ * math.cos(a_), zz_))
            def walk_pts(sd):
                return [(cx_ + wd_, sd * math.sqrt(max(0, rr_ * rr_ - wd_ * wd_))), (cx_ + wd_, sd * ww_), (cx_ - wd_, sd * ww_), (cx_ - wd_, sd * math.sqrt(max(0, rr_ * rr_ - wd_ * wd_)))]
            for sd in (1, -1):
                wp_ = walk_pts(sd)
                posts("rail", wp_[1:3], 0.5, deck_y, deck_y + 9, 6)
                for a, c in zip(wp_, wp_[1:]):
                    for h_ in (4.5, 9):
                        seg((a[0], deck_y + h_, a[1]), (c[0], deck_y + h_, c[1]))
                posts("light", [(cx_, sd * (ww_ - 6))], 1.6, deck_y, deck_y + 7)          # 通路の先の探照灯
                hx("light", cx_ - 3.5, cx_ + 3.5, deck_y + 10.5, sd * (ww_ - 6), 4.2, 10)
            for k in range(0, 33, 4):
                for sd_ in (1, -1):
                    a_ = math.pi * k / 32 * sd_
                    ax_, az_ = cx_ + rr_ * math.cos(a_), rr_ * math.sin(a_)
                    if abs(az_) > math.sqrt(max(0, rr_ * rr_ - wd_ * wd_)) - 0.5 and abs(ax_ - cx_) <= wd_:
                        continue
                    posts("rail", [(ax_, az_)], 0.5, deck_y, deck_y + 9, 6)
            for k in range(32):
                for sd_ in (1, -1):
                    a1_, a2_ = math.pi * k / 32 * sd_, math.pi * (k + 1) / 32 * sd_
                    p1_ = (cx_ + rr_ * math.cos(a1_), rr_ * math.sin(a1_))
                    p2_ = (cx_ + rr_ * math.cos(a2_), rr_ * math.sin(a2_))
                    if abs(p1_[0] - cx_) < wd_ and abs(p2_[0] - cx_) < wd_:
                        continue                           # 通路の付け根は手すりを切る
                    for h_ in (4.5, 9):
                        seg((p1_[0], deck_y + h_, p1_[1]), (p2_[0], deck_y + h_, p2_[1]))
            # 床の下の腕木（基部の壁から、通路の下へ）
            for sd in (1, -1):
                for zz_ in (ww_ * 0.6, ww_ * 0.9):
                    seg((cx_, deck_y - b.get("deck_t", 2), sd * zz_), (cx_, deck_y - 14, sd * rd_["base_r"]))
            # 海図室の屋根（羅針艦橋）: 丸い床と手すり、羅針儀と測距儀。人が立つ範囲は "floor"（中の正方形）
            py = y + td
            posts("barb", [(cx_, 0)], hr_ + 1, py, py + 1.2, 24)
            rl_ = [(cx_ + (hr_ + 0.5) * math.cos(2 * math.pi * k / 16), (hr_ + 0.5) * math.sin(2 * math.pi * k / 16)) for k in range(16)]
            posts("rail", rl_, 0.5, py + 1.2, py + 10.5, 6)
            for a, c in zip(rl_, rl_[1:] + rl_[:1]):
                for h_ in (5.5, 10.5):
                    seg((a[0], py + h_, a[1]), (c[0], py + h_, c[1]))
            posts("anchor", [(cx_ + 6, -5)], 1.6, py + 1.2, py + 11, 8)
            posts("boat", [(cx_ + 6, -5)], 4.2, py + 2.2, py + 9.5, 10)
            posts("anchor", [(cx_ - 4, 7)], 1.0, py + 1.2, py + 14, 6)
            hz("anchor", cx_ - 4, py + 14.5, 0.5, 13.5, 1.2)
            for zz in (-4, 0):                             # 後ろの梯子（円環の床から屋根へ）
                seg((cx_ - hr_, py + 1, zz), (cx_ - rr_ + 1, deck_y, zz))
            continue
        if b["kind"] == "fore":
            dx = b.get("dx", 0)
            nw = b.get("windows")
            h0, h1 = b.get("house", (dx - 10, dx + 20))
            if b.get("house_round"):                       # 前が半円の海図室の窓: 半円の面と左右の平らな面に、四角い窓を並べる
                hw_ = b["house_round"]
                xc_ = x + h1 - hw_
                wins_ = [(xc_ + (hw_ + 0.2) * math.sin(math.pi * k / 8), (hw_ + 0.2) * math.cos(math.pi * k / 8)) for k in range(1, 8)]
                wins_ += [(x + h0 + (xc_ - x - h0) * q, sd * (hw_ + 0.2)) for q in (0.3, 0.75) for sd in (1, -1)]
                boxes("glass", [(wx - 1.2, wx + 1.2, wz - 1.2, wz + 1.2) for wx, wz in wins_], y + td - 10, y + td - 4)
            elif nw:                                         # 海図室の側面の窓（写真で数えた数）。前の面にも3つ
                step = (h1 - h0) / nw
                ht_ = b.get("house_t")
                wz = (lambda xx: (ht_[1] if xx >= x + ht_[0] else ht_[2])) if ht_ else (lambda xx: 22)   # T字なら、窓は前と後ろの壁の面に
                boxes("glass", [(x + h0 + step * (k + 0.2), x + h0 + step * (k + 0.8), sd * (wz(x + h0 + step * (k + 0.5)) + 0.4), sd * (wz(x + h0 + step * (k + 0.5)) - 0.4)) for k in range(nw) for sd in (1, -1)]
                      + [(x + h1 - 0.4, x + h1 + 0.4, zz - 2, zz + 2) for zz in ([(-18 + 6 * k) * ((b.get("house_t") or (0, 22))[1] / 22) for k in range(7)] if b.get("front_windows") == 7 else (-12, 0, 12))], y + td - 10, y + td - 4)
            else:
                boxes("glass", [(x + h0 - 0.4, x + h1 + 0.4, -22.4, 22.4)], y + td - 9, y + td - 4)
            deck_y, x0, x1 = y + dd, x + b.get("deck_from", -26), x + b.get("deck_to", 42 + dx)
            if b.get("deck_plan"):
                # 床の縁の手すり（多角形の縁に沿って）、先端の探照灯、台の壁から出る短い斜めの腕木、台の壁の小窓
                pl = plan_full(x, b["deck_plan"])
                ring = pl + [pl[0]]
                posts("rail", pl, 0.5, deck_y, deck_y + 9, 6)
                for a, c in zip(ring, ring[1:]):
                    if abs(a[1]) < 1 and abs(c[1]) < 1:
                        continue
                    for h in (4.5, 9):
                        seg((a[0], deck_y + h, a[1]), (c[0], deck_y + h, c[1]))
                tip = max(pz for _, pz in b["deck_plan"])
                txs = [a for a, c in b["deck_plan"] if c == tip]
                lx = x + sum(txs) / len(txs)
                for sd in (1, -1):
                    posts("light", [(lx, sd * (tip - 6))], 1.6, deck_y, deck_y + 7)
                    hx("light", lx - 3.5, lx + 3.5, deck_y + 10.5, sd * (tip - 6), 4.2, 10)
                b0, b1, bw = b["base"]
                for sd in (1, -1):
                    for xm in (x + txs[0], x + txs[-1]):
                        for zz in (tip * 0.62, tip * 0.92):
                            seg((xm, deck_y - b.get("deck_t", 2), sd * zz), (xm, (y + 1) if b.get("base_low") else deck_y - 16, sd * bw))
                    if not b.get("base_wrap"):
                        boxes("glass", [(x + b0 + (b1 - b0) * k + 1, x + b0 + (b1 - b0) * k + 4, sd * (bw + 0.4), sd * (bw - 0.4)) for k in (0.25, 0.5, 0.75)], y + 11, y + 14)
                if b.get("base_wrap"):
                    # 広い台: 壁の四角い板の区切り（縦の線）と小窓。前の円に沿った面と、横の壁に
                    bp = base_wrap_plan(defn, b, x)
                    y0b = deck_at(defn, b["f"])
                    ybt_ = (y + b.get("base_top", 0) - 0.5) if b.get("base_low") else deck_y - 3   # 壁の区切り線の上の端（台の上面のすぐ下）
                    fr = [p_ for p_ in bp if p_[0] > x + b0 + 1]          # 前のへこんだ面の点
                    for px_, pz_ in fr[::2]:
                        seg((px_ + 0.3, y0b, pz_), (px_ + 0.3, ybt_, pz_))
                    for sd in (1, -1):
                        for xm in [x + b0 + (fr[0][0] - x - b0) * k / 4 for k in (1, 2, 3)]:
                            seg((xm, y0b, sd * (bw + 0.3)), (xm, ybt_, sd * (bw + 0.3)))
                    # "base_windows": 小窓の段の、甲板からの高さ（下の端。窓の高さ0.4m）。2階建ての基部は2段（三笠）。既定は1段
                    for wy_ in b.get("base_windows", (30,)):
                        for sd in (1, -1):
                            boxes("glass", [(xm + 2, xm + 5, sd * (bw + 0.4), sd * (bw - 0.4)) for xm in [x + b0 + (fr[0][0] - x - b0) * k / 4 for k in (0, 1, 2, 3)]], y0b + wy_, y0b + wy_ + 4)
                        boxes("glass", [(px_ - 0.8, px_ + 0.2, pz_ - 1.5, pz_ + 1.5) for px_, pz_ in fr[1::3]], y0b + wy_, y0b + wy_ + 4)
                else:
                    boxes("glass", [(x + b1 - 0.4, x + b1 + 0.4, zz - 2, zz + 2) for zz in (-bw * 0.6, -bw * 0.2, bw * 0.2, bw * 0.6)], y + 11, y + 14)
                for zz in b.get("vents", ()):                # 部屋の後ろ、マストの左右の通風筒（プラモデルの写真）
                    for sd in (1, -1):
                        posts("vent", [(x - 2, sd * zz)], 2.6, deck_y - b.get("deck_t", 2), deck_y + 14, 8)
                        hx("vent", x - 2, x + 4, deck_y + 15, sd * zz, 3.6, 10)
            if b.get("screen"):                            # 床の縁に巻いた布（防護の覆い）。手すりの高さまでの白い帯
                for sd in (1, -1):
                    boxes("boat", [(x0, x1, sd * (wing - 0.6), sd * (wing + 0.2))], deck_y, deck_y + 9)
                boxes("boat", [(x1 - 0.2, x1 + 0.6, -wing, wing), (x0 - 0.6, x0 + 0.2, -wing, wing)], deck_y, deck_y + 9)
            nbr = b.get("brackets", 0)
            if nbr:                                        # 床の下の斜めの支え（腕木）。床の縁から、下の上部構造の屋根の縁へ
                for k in range(nbr):
                    bx = x0 + 6 + (x1 - x0 - 12) * k / max(1, nbr - 1)
                    for sd in (1, -1):
                        for t in (-1, 1):
                            seg((bx + t * 1.2, deck_y - b.get("deck_t", 2), sd * (wing - 2)), (bx + t * 1.2, y + 1, sd * (wing * 0.55)))
            mx = x
            x = x + dx                                     # ここから下の羅針艦橋の物は、海図室といっしょにずらす
        else:
            deck_y, x0, x1 = y + 20, x + b.get("deck_from", -46), x + b.get("deck_to", 14)
            if b.get("aft_plan"):                          # 側面図で組んだ後ろの艦橋: 手すり・探照灯・床の下の柱を、その台の高さと範囲に合わせる（合わせないと、前の高さのまま箱の上に残る）
                fl_ = b["aft_plan"]["floor"]
                deck_y, x0, x1, wing = y + fl_[4], x + fl_[0], x + fl_[1], fl_[2]
            if b.get("house"):                             # 後ろの艦橋の小さな部屋: 側面の窓と、屋根の上の手すり（人が立つ床）
                q0, q1, qw = b["house"]
                nw = b.get("windows", 3)
                stp = (q1 - q0) / nw
                boxes("glass", [(x + q0 + stp * (k + 0.25), x + q0 + stp * (k + 0.75), sd * (qw + 0.4), sd * (qw - 0.4)) for k in range(nw) for sd in (1, -1)], deck_y + 9, deck_y + 14)
                hr = [(x + q0, -qw), (x + q1, -qw), (x + q1, qw), (x + q0, qw), (x + q0, -qw)]
                posts("rail", hr[:4], 0.5, deck_y + 18, deck_y + 27, 6)
                for a, c in zip(hr, hr[1:]):
                    for h in (22.5, 27):
                        seg((a[0], deck_y + h, a[1]), (c[0], deck_y + h, c[1]))
                for zz in (qw - 6, qw - 2):                # 部屋の屋根へ上がる梯子
                    seg((x + q0, deck_y + 18, zz), (x + q0 - 10, deck_y, zz))
            if b.get("brackets"):                          # 上部構造の後ろの端から張り出した床を下から支える、斜めの腕木（1905年の写真では曲がった腕木）
                xs = X(rows[0][0])
                for sd in (1, -1):
                    for zz in (wing * 0.9, wing * 0.45):
                        seg((x0 + 2, deck_y - 2, sd * zz), (xs, deck_y - 20, sd * zz))
                        seg(((x0 + xs) / 2, deck_y - 2, sd * zz), (xs, deck_y - 12, sd * zz))
        if b["kind"] == "fore":
            # 羅針艦橋: 海図室の屋根を広げた、屋根のない床。ゲームの「艦橋に立つ」は、この床に立つ。
            # 手すり、羅針儀（釣床でぐるりと巻いて守ってある）、測距儀を置く（三笠は「三笠艦橋の図」に描かれた物。ほかの艦も同じ決まりで置いた）
            fl = b.get("floor", (-14, 46, 34))              # 羅針艦橋の床（海図室の屋根）の前後の範囲と片幅（bridge_of の位置から）
            py, px0, px1, phw = y + td, x + fl[0], x + fl[1], fl[2]
            if b.get("house_t"):
                # T字の海図室の屋根（羅針艦橋）: 床の板と手すりを T字の縁に沿わせる。立てる範囲（floor）はその中の長方形
                h0_, h1_ = b["house"]
                sp_, fw_, rw_ = b["house_t"]
                tpl = plan_full(mx, [(h0_, 0), (h0_, rw_), (sp_, rw_), (sp_, fw_), (h1_, fw_), (h1_, 0)])
                vpoly("barb", tpl, py, py + 1.2)
                posts("rail", tpl, 0.5, py + 1.2, py + 10.5, 6)
                for a, c in zip(tpl, tpl[1:] + tpl[:1]):
                    for h in (5.5, 10.5):
                        seg((a[0], py + h, a[1]), (c[0], py + h, c[1]))
            else:
                vbox("barb", px0, px1, phw, py, py + 1.2)
            if b.get("rim") and not b.get("house_t"):                               # 海図室の屋根の縁の張り出し（厚い縁）
                boxes("sup", [(px0 - 1.5, px1 + 1.5, phw - 1, phw + 1.5), (px0 - 1.5, px1 + 1.5, -phw - 1.5, -phw + 1),
                              (px0 - 1.5, px0 + 1, -phw, phw), (px1 - 1, px1 + 1.5, -phw, phw)], py - 2.5, py + 1.2)
            if not b.get("house_t"):
                posts("rail", [(xx, sd * (phw - 2)) for xx in (px0 + 2, px1 - 2) for sd in (1, -1)], 1.1, y + dd, py, 6)
                pr = [(px0, -phw), (px1, -phw), (px1, phw), (px0, phw), (px0, -phw)]
                posts("rail", pr[:4] + [(px1, 0), ((px0 + px1) / 2, -phw), ((px0 + px1) / 2, phw)], 0.5, py + 1.2, py + 10.5, 6)
                for a, c in zip(pr, pr[1:]):
                    for h in (5.5, 10.5):
                        seg((a[0], py + h, a[1]), (c[0], py + h, c[1]))
            for st_ in b.get("stairs", ()):                # テラスの下へ降りる階段（マストから。上の端 sx_ から後ろへ run_ の所が下の端。run_ が負なら前へ。
                sx_, sz_, run_ = st_[:3]                   # 4つ目は下の端の高さ（上部構造の屋根からの高さ。既定0）。幅1m）
                ylo_ = y + (st_[3] if len(st_) > 3 else 0)
                ytop_ = y + dd - b.get("deck_t", 2)
                athw = len(st_) > 4 and st_[4] == "z"      # 5つ目が "z": 横向き（舷の側の下の端から、内側の上の端へ）。sx_ は前後の中心、sz_ は上の端の片幅、run_ は外へ延びる長さ
                for sd in (1, -1):
                    if athw:
                        pa_, pb_ = (mx + sx_, sd * sz_), (mx + sx_, sd * (sz_ + run_))
                        rails_ = [((pa_[0] + o, pa_[1]), (pb_[0] + o, pb_[1])) for o in (-5, 5)]
                    else:
                        xa_, xb_ = mx + sx_, mx + sx_ - run_
                        pa_, pb_ = (xa_, sd * sz_), (xb_, sd * sz_)
                        rails_ = [((xa_, sd * zz), (xb_, sd * zz)) for zz in (sz_ - 5, sz_ + 5)]
                    for (ax_, az_), (bx_, bz_) in rails_:  # 側面の桁（丸い棒）と手すり
                        rod_mesh("sup", (ax_, ytop_, az_), (bx_, ylo_, bz_), 0.8, 4)
                        rod_mesh("rail", (ax_, ytop_ + 9, az_), (bx_, ylo_ + 9, bz_), 0.35, 4)
                    for k in range(1, 8):                  # 段の板
                        t_ = k / 8
                        xs_, zs_, ys_ = pa_[0] + (pb_[0] - pa_[0]) * t_, pa_[1] + (pb_[1] - pa_[1]) * t_, ytop_ + (ylo_ - ytop_) * t_
                        if athw:
                            boxes("barb", [(xs_ - 5, xs_ + 5, zs_ - 1.6, zs_ + 1.6)], ys_ - 0.4, ys_ + 0.4)
                        else:
                            boxes("barb", [(xs_ - 1.6, xs_ + 1.6, sd * (sz_ - 5), sd * (sz_ + 5))], ys_ - 0.4, ys_ + 0.4)
            cx_, rx_ = px1 - 11, px1 - 17                  # 羅針儀と測距儀は、床の前の端から決まった距離に置く
            posts("anchor", [(cx_, -7)], 1.6, py + 1.2, py + 11, 8)                         # 羅針儀の台
            posts("boat", [(cx_, -7)], 4.2, py + 2.2, py + 9.5, 10)                         # まわりに巻いた釣床
            posts("anchor", [(rx_, 9)], 1.0, py + 1.2, py + 14, 6)                          # 測距儀の台
            hz("anchor", rx_, py + 14.5, 1.5, 16.5, 1.2)                                    # 測距儀（横向きの筒）
            for zz in (-27, -23):                                                             # 後ろの端の梯子
                seg((px0, py + 1, zz), (px0 - 12, y + dd, zz))
        if b.get("deck_plan"):
            continue                                       # 床の形を多角形で持つ艦は、手すりと探照灯を上で付けた
        if deck_y - 2 > y + 1:                             # 床が屋根に直に載る艦（ナヴァリン）は、床の下の柱を立てない
            xa_ = max(x0 + 4, X(rows[0][0]) + 4) if b.get("aft_plan") else x0 + 4      # 柱は上部構造の屋根の上だけに立てる
            posts("rail", [(xx, sd * wing * 0.92) for xx in (xa_, x1 - 4) for sd in (1, -1)], 1.1, y, deck_y - 2, 6)
        rp = [(x0, -wing), (x1, -wing), (x1, wing), (x0, wing), (x0, -wing)]
        posts("rail", rp[:4], 0.5, deck_y, deck_y + 9, 6)
        for a, c in zip(rp, rp[1:]):
            for h in (4.5, 9):
                seg((a[0], deck_y + h, a[1]), (c[0], deck_y + h, c[1]))
        # 探照灯: 前の艦橋は床の前の端の左右。"lights": "both" なら後ろの端の左右にも（三笠は記念艦の写真で、床の前と後ろの端に1基ずつ見える）
        lxs = ([x1 - 8] if b["kind"] == "fore" else [x0 + 8]) + ([x0 + 8] if b["kind"] == "fore" and b.get("lights") == "both" else [])
        for lx in lxs:
            for sd in (1, -1):
                lz = sd * wing * 0.78
                posts("light", [(lx, lz)], 1.6, deck_y, deck_y + 7)
                hx("light", lx - 3.5, lx + 3.5, deck_y + 10.5, lz, 4.2, 10)

    # 見張り台の上り口へ届くはしご（床の穴の真下から、下の柱に沿って4m。縦の2本と横木）
    for m in defn["masts"]:
        ms_ = mast_spec(defn, m)
        mx_ = X(m["f"])
        for ty, tr, th in ms_["tops"]:
            if not top_standable(tr, tub_mast_r(ms_, ty)):
                continue
            hx_ = mx_ + tub_dx(ms_, ty) + top_floor(tr, tub_tower_r(ms_, ty))["hole"][0]
            for zz in (-1.8, 1.8):
                rod_mesh("rail", (hx_, ty, zz), (hx_, ty - 40, zz), 0.3, 4)
            for k in range(1, 10):
                seg((hx_, ty - 4 * k, -1.8), (hx_, ty - 4 * k, 1.8))

    # 短艇の吊り柱
    for f, z in defn["boats"]:
        y = roof_at(defn, f)
        for sd in (1, -1):
            for dx in (-30, 30):
                posts("rail", [(X(f) + dx, sd * (z + 14))], 1.2, y, y + 22, 6)
                seg((X(f) + dx, y + 22, sd * (z + 14)), (X(f) + dx, y + 16, sd * z))

    # 上部構造の屋根の縁の、鶴首形の吊り柱（"sup_davits"。三笠は1905年の写真で、後ろの艦橋から前の煙突の間に片舷5本ほど見えた）。
    # 屋根の外に出る位置では、甲板の縁に立てる
    for f in defn.get("sup_davits", []):
        insup = rows[0][0] <= f <= rows[-1][0]
        y = roof_at(defn, f)
        for sd in (1, -1):
            z = sd * ((sup_width(defn, f) - 4) if insup else (hf.w(f, deck_at(defn, f)) - 5))
            posts("rail", [(X(f), z)], 1.5, y, y + 24, 6)
            arc = [(y + 24, 0), (y + 31, 4), (y + 34, 10), (y + 33, 16), (y + 28, 20)]
            for (ya, da), (yb, db) in zip(arc, arc[1:]):
                seg((X(f), ya, z + sd * da), (X(f), yb, z + sd * db))
            seg((X(f), y + 28, z + sd * 20), (X(f), y + 12, z + sd * 20))
    # 上部構造の屋根の縁の、大きな鶴首形のクレーン（"cranes": 前後の位置。シソイは1902年・1904年の写真で、高さ約6m・腕の先が舷の外へ約3m出る）。
    # 小さな吊り柱（"davits" / "sup_davits"）とは別の大きさで、太い丸い棒で描く
    for f in defn.get("cranes", []):
        insup = rows[0][0] <= f <= rows[-1][0]
        y = roof_at(defn, f) if insup else deck_at(defn, f)
        for sd in (1, -1):
            z = sd * ((sup_width(defn, f) - 4) if insup else (hf.w(f, y) - 5))
            pts_ = [(X(f), y, z), (X(f), y + 40, z), (X(f), y + 54, z + sd * 7), (X(f), y + 58, z + sd * 18), (X(f), y + 52, z + sd * 30)]
            for a_, b_ in zip(pts_, pts_[1:]):
                rod_mesh("sup", a_, b_, 1.3, 6)
            seg(pts_[-1], (X(f), y + 30, z + sd * 30))
            seg((X(f), y + 40, z), pts_[-1])

    # 甲板の縁の、鶴首形の吊り柱（"davits" に前後の位置を持つ艦だけ。写真で見えた位置）
    for f in defn.get("davits", []):
        y = deck_at(defn, f)
        for sd in (1, -1):
            z = sd * (hf.w(f, y) - 5)
            posts("rail", [(X(f), z)], 1.3, y, y + 17, 6)
            arc = [(y + 17, 0), (y + 23, 3), (y + 26, 8), (y + 26, 13), (y + 23, 17)]
            for (ya, da), (yb, db) in zip(arc, arc[1:]):
                seg((X(f), ya, z + sd * da), (X(f), yb, z + sd * db))
            seg((X(f), y + 23, z + sd * 17), (X(f), y + 12, z + sd * 17))

    # 舷梯は描かない。写真（ref/photos/mikasa_1905.jpg など）は停泊中で舷梯を下ろしているが、ゲームは航海中・戦闘中で、
    # ふつうは舷梯を引き上げてしまっているため（仮。引き上げた舷梯の形は資料で読めていない）

    # 艦首: 錨、錨鎖、巻き上げ機、旗竿。艦尾: 軍艦旗の旗竿
    top = fc["top"] if fc else D
    fa, ya = hf.f_top - 0.05, top - 14
    wa = hf.w(fa, ya)
    posts("sup", [(X(hf.f_top - 0.085), 0)], 5.5, top, top + 7, 10)
    for sd in (1, -1):
        hz("anchor", X(fa) + 7, ya + 2, sd * (wa - 2), sd * (wa + 2.5), 2.6)                 # 錨鎖の出る穴
        if bed:                                                                             # 錨床のある艦は、錨を錨床に寝かせる
            zb = sd * (hf.w((bed["f0"] + bed["f1"]) / 2, top) - 4.5)
            hx("anchor", bed["x0"] + 9, bed["x1"] - 3, bed["y0"] + 2.2, zb, 1.4)
            hz("anchor", bed["x0"] + 9, bed["y0"] + 2.2, zb - 6, zb + 6, 1.4)
            seg((bed["x1"] - 3, bed["y0"] + 2.2, zb), (X(fa) + 7, ya + 2, sd * wa))
        else:
            hx("anchor", X(fa) - 15, X(fa) + 5, ya, sd * (wa + 2), 1.3)                     # 錨の柄
            posts("anchor", [(X(fa) - 15, sd * (wa + 2))], 1.3, ya - 6.5, ya + 6.5, 6)       # 錨の腕
        seg((X(fa) + 7, ya + 2, sd * wa), (X(hf.f_top - 0.085), top + 3, sd * 3))
    posts("anchor", [(X(hf.f_top - 0.12), sd * (hf.w(hf.f_top - 0.12, top) - 7)) for sd in (1, -1)], 1.7, top, top + 4, 6)       # 係船柱（艦首）
    posts("anchor", [(X(hf.f_aft + 0.06), sd * (hf.w(hf.f_aft + 0.06, D) - 7)) for sd in (1, -1)], 1.7, D, D + 4, 6)           # 係船柱（艦尾）
    posts("mast", [(X(hf.f_top) - 5, 0)], 0.8, top, top + 30, 6)                                                              # 艦首の旗竿
    xs = X(hf.f_aft) + 5
    posts("mast", [(xs, 0)], 0.9, D, D + 40, 6)                                                                              # 艦尾の旗竿
    flags.append({"x": xs, "y": D + 27, "z": 0, "w": 36, "h": 24, "kind": "ensign"})

    # 甲板の上の小物（天窓・昇降口）
    # 天窓は反りのある甲板の上に載るので、板の中央の高さから立てる
    cam = lambda f, y: camber_of(max(1.5, hf.w(f, y) - 6))
    boxes("sup", [(X(f) - 7, X(f) + 7, -5, 5) for f in (hf.f_aft + 0.05, hf.f_aft + 0.10) if f < rows[0][0] - 0.03], D + 1.2 + cam(hf.f_aft + 0.07, D) - 0.5, D + 5 + cam(hf.f_aft + 0.07, D))
    boxes("sup", [(X(f) - 6, X(f) + 6, -5, 5) for f in (hf.f_top - 0.14,) if f > rows[-1][0] + 0.03], top + 1.2 + cam(hf.f_top - 0.14, top) - 0.5, top + 5 + cam(hf.f_top - 0.14, top))

    # マストの張り綱、無線の空中線、戦闘旗
    ms = sorted(defn["masts"], key=lambda m: m["f"])
    for m in ms:
        x, y0 = X(m["f"]), deck_at(defn, m["f"])
        sp_ = mast_spec(defn, m)
        mt, lower, yards = sp_["top"], sp_["lower"], sp_["yards"]
        n, spr = sp_["shrouds"], sp_["spread"]
        dxs = [0] if n == 1 else [-spr + 2 * spr * k / (n - 1) for k in range(n)]
        for sd in (1, -1):                                 # 横へ張る綱（シュラウド）
            for dx in dxs:
                seg((x, sp_["shroud_y"], 0), (x + dx, roof_at(defn, m["f"]) + 1, sd * (hf.w(m["f"], D) - 6)))
            if sp_["arms"]:                                                # 上の柱を支える綱は、見張り台の腕の先へ
                seg((x + pole_dx(sp_, mt - 8), mt - 8, 0), (x, sp_["tops"][0][0] - 1, sd * (sp_["arms"][0] - 1)))
            else:
                seg((x + pole_dx(sp_, mt - 8), mt - 8, 0), (x - 14, lower, sd * 20))                  # 上の柱を支える綱
            for yd in yards:                                               # 帆桁を吊る綱
                yy, half = yd[0], yd[1]
                ya_ = yd[2] if len(yd) > 2 else min(mt - 4, yy + 3 + half * 0.5)
                seg((x + pole_dx(sp_, yy), yy + 3, sd * half), (x + pole_dx(sp_, ya_), ya_, 0))
            yy, half = yards[0][0], yards[0][1]
            seg((x + pole_dx(sp_, yy), yy + 3, sd * half * 0.9), (x + 8, roof_at(defn, m["f"]) + 26, sd * 30))      # 信号旗を揚げる綱
    MX = lambda m, y: X(m["f"]) + pole_dx(mast_spec(defn, m), y)              # 高さ y のマストの柱の前後の位置
    if ms:
        rg = defn.get("rigging", {})
        fy = rg.get("forestay_y", ms[-1].get("top", 500) - 10)
        if rg.get("forestay_to") == "stem":                                                             # 艦首の先（甲板の高さ）へ
            seg((MX(ms[-1], fy), fy, 0), (X(hf.f_top) - 2, top + 2, 0))
        else:
            seg((MX(ms[-1], fy), fy, 0), (X(hf.f_top) - 5, top + 30, 0))                               # 前のマストから艦首の旗竿へ
        seg((MX(ms[0], ms[0].get("top", 500) - 10), ms[0].get("top", 500) - 10, 0), (xs, D + 40, 0))                          # 後ろのマストから艦尾へ
        tm = ms[0].get("top", 500)
        xm = MX(ms[0], tm - 30)
        if mast_spec(defn, ms[0])["gaff"]:
            xg_ = MX(ms[0], round(tm * 0.6))
            seg((xg_, round(tm * 0.6), 0), (xg_ - 30, round(tm * 0.68), 0))                              # 斜めの桁（ガフ）
        flags.append({"x": xm, "y": tm - 30, "z": 0, "w": 44, "h": 29, "kind": "ensign"})              # 戦闘旗
    if len(ms) >= 2:                                                                                   # 無線の空中線
        # 無線の空中線。"rigging" の "wireless" に {"wires": 本数, "y": [後ろのマストでの高さ, 前のマストでの高さ], "step": 線の間の高さ} がある艦はその値、
        # 無い艦は決まり（マストの先の少し下に2本）
        wl = defn.get("rigging", {}).get("wireless")
        if wl:
            ya, yb = wl["y"]
            for k in range(wl["wires"]):
                yk_a, yk_b = ya - k * wl.get("step", 12), yb - k * wl.get("step", 12)
                seg((MX(ms[0], yk_a), yk_a, 0), (MX(ms[-1], yk_b), yk_b, 0))
            a = (MX(ms[0], ya), ya, 0)
            b = (MX(ms[-1], yb), yb, 0)
        else:
            ta_, tb_ = ms[0].get("top", 500) - 3, ms[-1].get("top", 500) - 3
            a, b = (MX(ms[0], ta_), ta_, 0), (MX(ms[-1], tb_), tb_, 0)
            for sd in (1, -1):
                seg((a[0], a[1], sd * 3), (b[0], b[1], sd * 3))
        seg(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0), ((a[0] + b[0]) / 2 + 20, S + 20, 0))          # 引き込み線（位置は決まり）

    # 砲塔の屋根の照準の覆い
    for t in expand_turrets(defn):
        sp = t["spec"]
        if sp["cls"] != "main":
            continue
        xc, y1 = X(t["f"]), t["base"] + (sp.get("barb_h", 11) if sp["barb"] else 0) + sp["hood_h"]
        posts("turret", [(xc + t["dir"] * sp["hood"] * 0.35, t["z"] + dz) for dz in (-sp["hood"] * 0.45, 0, sp["hood"] * 0.45)], 3.2, y1, y1 + 3.5)

    # 水雷防御網（船体の側面に沿う網の棚と、網を張り出すための棒）
    if defn.get("nets"):
        fs = frange(0.15, 0.85, 0.035)
        for sd in (1, -1):
            pts = [(X(f), sd * (hf.w(f, D - 7) + 5.5)) for f in fs] + [(X(f), sd * (hf.w(f, D - 7) - 0.5)) for f in reversed(fs)]
            vpoly("rail", pts, D - 8, D - 6.2)
            # 網を張り出す棒（しまった状態）。ref/photos/mikasa_1905.jpg で、棒は舷側に沿ってほぼ水平に近く寝かせてあり、
            # 後ろの端が網の棚の高さ、前の端がそれより約2.5m低い（前へ下がる）。長さは約10m、片舷7本ほど（間はおよそ船の長さの0.1）、
            # 艦首と艦尾の先までは無い。太さは写真で砲身より細い丸い棒（直径0.3mとした。仮）。黒い線ではなく、船体に近い灰色の丸い棒で描く
            for f in frange(0.18, 0.78, 0.1):
                f1 = f + 80 / L
                ya, yb = D - 7.5, D - 32
                rod_mesh("barb", (X(f), ya, sd * (hf.w(f, ya) + 2.2)), (X(f1), yb, sd * (hf.w(f1, yb) + 2.2)), 1.5)


    # 通風筒（甲板の上の、曲がった吸い込み口の筒）。写真では位置が読めないので、上部構造の前後の甲板の両側に決まりで並べる
    vents = []
    for f in [rows[0][0] - 0.05, rows[0][0] - 0.10] + [rows[-1][0] + 0.05, rows[-1][0] + 0.10]:
        yv = deck_at(defn, f)
        if hf.f_aft + 0.03 < f < hf.f_top - 0.04:
            for sd in (1, -1):
                vents.append((X(f), sd * hf.w(f, yv) * 0.55, yv))
    for vx, vz, yv in vents:
        yb = yv + 1.2 + camber_of(max(1.5, hf.w(0.5, yv) - 6)) * 0.3
        posts("vent", [(vx, vz)], 2.4, yb, yb + 11, 8)
        hx("vent", vx - 3.5, vx + 4.5, yb + 13, vz, 3.6, 8)

    # 短艇の台（短艇の下に置く木の受け台。短艇の位置は ship_defs.py の "boats"。数は資料にない）
    for f, z in defn["boats"]:
        yb = roof_at(defn, f)
        boxes("rail", [(X(f) + dx - 2, X(f) + dx + 2, sd * z - 8, sd * z + 8) for dx in (-26, 0, 26) for sd in (1, -1)], yb, yb + 6)

    # マストの見張り台の探照灯（見張り台の縁に、前へ向けた円筒）
    for m in defn["masts"]:
        ty_, tr_, th_ = mast_spec(defn, m)["tops"][0]
        xm = X(m["f"]) + tub_dx(mast_spec(defn, m), ty_)
        # 探照灯は桶の壁の上（床の上面＋壁の高さ）に載せ、筒の中心を桶の縁の真上（半径の0.25m内側）に置いて、桶の中の立つ所をふさがない。
        # 三笠は1905年の写真で縁の上の丸い物が直径約1.1m（桶の直径との比0.27）で、筒（直径0.68m）はそれより小さい
        # 筒の太さと長さは、桶の直径の3分の1まで（写真で読めない艦のための仮の決まり。朝日は写真で探照灯が桶の直径の0.35〜0.4倍に見え、今の筒はそれより小さい）
        lr_, ll_ = min(3.4, tr_ / 3), min(10, tr_ * 2 / 3)
        tl_ = mast_spec(defn, m)["top_lights"]
        if tl_ is not None:
            # 写真で読んだ探照灯 "top_lights": [(前後の向き +1/-1, 胴の半径, 胴の長さ), ...]。桶の前（後ろ）の縁の上に、丸い胴を前（後ろ）へ向けて載せる。
            # 胴は船体と同じ灰色、前の面だけ暗いガラス（三笠は1905年の写真で、前のマストの桶の前の縁に丸い太鼓形の探照灯が1つ。白い筒ではない）
            yb_ = ty_ + top_floor(tr_)["t"] + top_wall(th_)
            for dr, r_, l_ in tl_:
                xc_ = xm + dr * (tr_ - 2.5)
                posts("barb", [(xc_, 0)], 1.2, yb_, yb_ + 1.5)
                hx("barb", xc_ - l_ / 2, xc_ + l_ / 2, yb_ + 1.5 + r_, 0, r_, 10)
                xf_ = xc_ + dr * l_ / 2
                hx("glass", min(xf_, xf_ + dr * 0.6), max(xf_, xf_ + dr * 0.6), yb_ + 1.5 + r_, 0, r_ - 0.8, 10)
            continue
        for sd in (1, -1):
            hx("light", xm + 4, xm + 4 + ll_, ty_ + top_floor(tr_)["t"] + top_wall(th_) + lr_, sd * (tr_ - 2.5), lr_, 8)

    # 舷側の鋼板の継ぎ目: 板の列の境目を、船体の側面に沿う細い線で描く（寸法は目分量。鋼板の実際の割りは資料にない）
    fsm = frange(hf.f_aft + 0.01, min(hf.f_deck, 0.97) - 0.02, 0.03)
    for yv in (D * 0.55, D * 0.1, -D * 0.2):
        if yv <= -hf.T:
            continue
        for sd in (1, -1):
            for a, b in zip(fsm, fsm[1:]):
                if b > hf.stem(yv) - 0.02:
                    break
                seg((X(a), yv, sd * (hf.w(a, yv) + 0.3)), (X(b), yv, sd * (hf.w(b, yv) + 0.3)))

    # 艦尾の回廊の手すり
    sw = defn.get("sternwalk")
    if sw:
        y = sw["y"] + 2
        pts = [(X(0) - 8, 0)] + [(X(f), hf.w(f, sw["y"]) + 8) for f in (0.0, 0.01, 0.02, 0.03, sw["to"])]
        for sd in (1, -1):
            pp = [(px, sd * pz) for px, pz in pts[1:]]
            posts("rail", pp, 0.5, y, y + 9, 6)
            chain = [(pts[0][0], 0)] + pp
            for a, c in zip(chain, chain[1:]):
                for h in (4.5, 9):
                    seg((a[0], y + h, a[1]), (c[0], y + h, c[1]))
    return lines, flags


DETAIL_MESH = []   # 詳細版に、CadKit を通さずに足す三角形 [(役割, [x,y,z,...]), ...]（斜めの丸い棒など）


def rod_mesh(role, a, b, r, n=6):
    """a から b への斜めの丸い棒（n角の筒。両端のふたは無し）を、詳細版の三角形として足す。"""
    ax, ay, az = a
    d = [b[k] - a[k] for k in range(3)]
    ln = math.sqrt(sum(v * v for v in d)) or 1.0
    d = [v / ln for v in d]
    up = (0, 0, 1) if abs(d[2]) < 0.9 else (1, 0, 0)
    u = [d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]]
    lu = math.sqrt(sum(v * v for v in u))
    u = [v / lu for v in u]
    w = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]
    ring = lambda p, k: [p[i] + r * (math.cos(2 * math.pi * k / n) * u[i] + math.sin(2 * math.pi * k / n) * w[i]) for i in range(3)]
    tris = []
    for k in range(n):
        p0, p1, q0, q1 = ring(a, k), ring(a, k + 1), ring(b, k), ring(b, k + 1)
        tris += p0 + q0 + p1 + p1 + q0 + q1
    DETAIL_MESH.append((role, tris))


def make_detail(ship_id):
    defn = SHIPS[ship_id]
    cmd("project.new", {"kernel": "occt"})
    DETAIL_MESH.clear()
    lines, flags = build_detail(defn)
    obj = cmd("file.export", {"format": "obj"})["result"]["text"]
    pos, role = [], []
    for name, tris in parse_obj(obj) + DETAIL_MESH:
        key = key_of(name)
        r = ROLES.index(key if key in ROLES else "sup")
        pos.extend(round(v * UNIT_M, 2) for v in tris)
        role.extend([r] * (len(tris) // 9))
    det = {"id": ship_id, "roles": ROLES, "pos": pos, "role": role,
           "lines": [[round(v * UNIT_M, 2) for v in ln] for ln in lines],
           "flags": [dict(f, **{k: round(f[k] * UNIT_M, 2) for k in ("x", "y", "z", "w", "h")}) for f in flags]}
    js = "window.SHIP_DETAILS=window.SHIP_DETAILS||{};window.SHIP_DETAILS[%s]=%s;\n" % (json.dumps(ship_id), json.dumps(det, ensure_ascii=False, separators=(",", ":")))
    (PROJ / "ships" / f"{ship_id}_detail.js").write_text(js, encoding="utf-8")
    print(ship_id, json.dumps({"detail_triangles": len(role), "lines": len(lines), "flags": len(flags), "js_kb": len(js) // 1024}), flush=True)


def paint():
    """CadKit で開いたときにも色が付くように、体の色を付ける。"""
    for b in cmd("inspect.bodies")["result"]["bodies"]:
        cmd("body.color", {"body": b["name"], "color": CADKIT_COLORS[role_of(key_of(b["name"]), b["bbox"]["max"][1])]})


def shot(view, path):
    r = cmd("view.screenshot", {"view": view})
    Path(path).write_bytes(base64.b64decode(r["result"]["dataUrl"].split(",", 1)[1]))


def make(ship_id):
    defn = SHIPS[ship_id]
    cmd("project.new", {"kernel": "occt"})
    CAMBER_DECKS.clear()
    build(defn)
    paint()
    res = export(ship_id, defn)
    proj = cmd("project.save", {})["result"]["project"]
    (PROJ / "ships" / f"{ship_id}.cadkit.json").write_text(json.dumps(proj, ensure_ascii=False), encoding="utf-8")
    for v in ("south", "iso"):
        shot(v, PROJ / "shots" / f"{ship_id}_cadkit_{v}.png")
    res["hull_merged"] = bool(not os.environ.get("FLEET_NO_UNION") and defn.get("union", False))
    print(ship_id, json.dumps(res, ensure_ascii=False), flush=True)


def make_all(ids, limit=420):
    """艦ごとに別の処理で作る。CadKit の合体が終わらないことがあるので、時間を切り、切れたら合体なしでやり直す。"""
    import subprocess
    for ship_id in ids:
        for no_union in (False, True):
            env = dict(os.environ, **({"FLEET_NO_UNION": "1"} if no_union else {}))
            try:
                r = subprocess.run([sys.executable, __file__, ship_id], env=env, capture_output=True, text=True, timeout=limit)
                print(r.stdout.strip() or r.stderr.strip()[-400:], flush=True)
                if r.returncode == 0:
                    break
            except subprocess.TimeoutExpired:
                subprocess.run(["pkill", "-f", _ch.PROFILE_DIR], capture_output=True)     # 自分の検査用 Chrome だけを止める
                print(f"{ship_id}: {limit}秒で終わらなかった" + ("" if no_union else "ので、船体の合体なしでやり直す"), flush=True)


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else "mikasa"
    if what == "all":
        return make_all(list(SHIPS))
    if what == "detail":                 # 詳細版だけを作る: python3 tools/shipyard.py detail [名前 ...]（省略は全部）
        try:
            cc._ensure()
            for ship_id in (sys.argv[2:] or list(SHIPS)):
                make_detail(ship_id)
        finally:
            _ch.POOL.shutdown()
        return
    if len(sys.argv) > 2:
        return make_all(sys.argv[1:])
    try:
        cc._ensure()
        if what == "probe":
            cmd("project.new", {"kernel": "occt"})
            zcyl("p", 10, 20, 100, 130, 5)
            for b in cmd("inspect.bodies")["result"]["bodies"]:
                print(b["name"], b["bbox"]["min"], b["bbox"]["max"])
            return
        make(what)
    finally:
        _ch.POOL.shutdown()


if __name__ == "__main__":
    main()
