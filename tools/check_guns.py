#!/usr/bin/env python3
"""砲身の上下と反動、眺めるモードの「砲を動かす」を、headless Chrome で数で確かめる。 python3 tools/check_guns.py
 1. 1隻対1隻で、敵へ近づいたあと離れ、距離が変わると主砲の仰角が、距離と射程から決めた値に合って変わるか。
 2. 撃った直後に砲身が後ろへ下がり、戻るか。砲弾の出た位置が、仰角のついた砲口からずれていないか。
 3. 艦を眺めるモードで「砲を動かす」を入れると、主砲塔が回って上下し、撃つ見本の反動が出て、副砲も動くか。切ると止まるか。
出力: shots/guns_elev.png（眺めるモードで、前の主砲塔に寄って、砲身を上げた絵）
専用の Chrome は 9380 番（音なし）で、終わったら閉じる。出力の errs が空であること。"""
import base64, json, math, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
TOWARD = "(()=>{const s=window.__fleet.state(),a=s.jp[0],b=s.ru[0];if(!a.alive||!b.alive)return;const brg=(Math.atan2(b.x-a.x,-(b.z-a.z))*180/Math.PI+360)%360;window.__fleet.course((brg+@@)%360);window.__fleet.advance(1)})()"
deg = math.degrees


def expected_el(r, R, mx):
    return deg(0.5 * math.asin(min(1.0, r / R) * math.sin(2 * math.radians(mx))))


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.2)
    out["load_errs"] = ev("window.__fleet.state().errs")

    # ---- 1. 距離と仰角 ----
    POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(1); window.__fleet.fire('free')")
    rows = []
    for i in range(70):
        POOL.ev(TOWARD.replace("@@", "0" if i < 30 else "180"))          # 30回は敵へ向かい、そのあとは離れる
        st = ev("window.__fleet.state()")
        me, foe = st["jp"][0], st["ru"][0]
        if not me["alive"] or not foe["alive"]:
            break
        g = ev("window.__fleet.guns('jp',0)")
        r = math.hypot(me["x"] - foe["x"], me["z"] - foe["z"])
        for ti, t in enumerate(g["turrets"]):
            # この砲塔が敵へ向けられるか: 艦首から測った敵の向き beta が、砲塔の射界（艦首側は 0° ±150°、艦尾側は 180° ±150°）に入っていること。境界から3°以内は数えない
            off = abs(((me["beta"] - (0 if ti == 0 else 180) + 540) % 360) - 180)
            if t["alive"] and t["main"] and off < 147:
                rows.append({"r": round(r), "turret": ti, "el": t["el"], "want": round(expected_el(r, t["range"], t["maxEl"]), 2), "range": t["range"], "bears": True})
    use = [x for x in rows if x["bears"]]
    errs = [abs(x["el"] - x["want"]) for x in use if x["r"] <= x["range"]]
    near, far = min(use, key=lambda x: x["r"]), max(use, key=lambda x: x["r"])
    out["elev"] = {"samples": len(use), "r_min": near["r"], "el_at_r_min": near["el"], "r_max": far["r"], "el_at_r_max": far["el"], "max_error_deg": round(max(errs), 2) if errs else None,
                   "max_el_seen": max(x["el"] for x in use), "maxEl_deg": ev("window.__fleet.guns('jp',0).turrets[0].maxEl"),
                   "ok": bool(use and near["r"] < far["r"] - 800 and near["el"] < far["el"] - 1.0 and errs and max(errs) < 1.6)}
    out["elev"]["trace"] = [(x["r"], x["el"], x["want"]) for x in use[::6]]

    # ---- 2. 反動と砲口 ----
    S = ev("window.__fleet.cfg.shipScale")
    # 前の段階で艦が沈んでいても確かめられるように、1隻対1隻を始め直し、敵へ近づけてから反動を待つ
    POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(1); window.__fleet.fire('free'); window.__fleet.cfg.timeScale = 20")
    for i in range(10):
        POOL.ev(TOWARD.replace("@@", "0"))
    seen = None
    for i in range(6000):
        POOL.ev("window.__fleet.advance(1/30)")
        g = ev("window.__fleet.guns('jp',0)")
        hit = [ti for ti, t in enumerate(g["turrets"]) if t["recT"] < 0.04 and t["main"]]
        if hit:
            seen = hit[0]
            break
    rec = {"fired_turret": seen}
    if seen is not None:
        # 弾の出た位置と砲口を、同じコマの中で1回で、どちらも艦から見た位置（m）にして読む（別々に読むと、その間に艦が進んで値がゆれた）
        mg = ev("window.__fleet.muzzleGap('jp',0)")
        gap = []
        # 最後の数発には、同じコマに撃った別の砲（砲郭の副砲など、tips に無い砲）の弾が混ざることがある。
        #   主砲塔の砲口に近い順に2発を選んで比べる（前は最後の2発をそのまま使い、別の砲の弾を拾って 19.78m の差になることがあった）
        cand = []
        for p in mg["starts"][-8:]:
            d = min(mg["tips"], key=lambda t: math.dist(p, t))
            cand.append((math.dist(p, d), p, d))
        for _, p, d in sorted(cand, key=lambda c: c[0])[:2]:
            gap.append({"dxz_m": round(math.hypot(p[0] - d[0], p[2] - d[2]), 2), "dy_m": round(p[1] - d[1], 2), "y_local": round(p[1], 2)})
        rec["muzzle_gap"] = gap
        series = []
        for j in range(75):
            gg = ev("window.__fleet.guns('jp',0)")["turrets"][seen]
            series.append((gg["recT"], gg["rec"]))
            POOL.ev("window.__fleet.advance(1/30)")
        peak = max(v for _, v in series)
        k = [v for _, v in series].index(peak)
        rec.update({"peak_m": peak, "peak_at_s": series[k][0], "end_m": series[-1][1], "end_at_s": series[-1][0],
                    "rises_then_falls": all(series[i][1] <= series[i + 1][1] + 1e-6 for i in range(k)) and all(series[i][1] >= series[i + 1][1] - 1e-6 for i in range(k, len(series) - 1)),
                    "series": [v for _, v in series[::6]]})
        rec["ok"] = bool(peak > 0.8 and series[-1][1] < 0.02 and rec["rises_then_falls"] and all(abs(x["dy_m"]) < 0.4 and x["dxz_m"] < 0.4 for x in gap))
    out["recoil"] = rec

    # ---- 3. 眺めるモード ----
    POOL.ev("window.__fleet.look('mikasa')")
    time.sleep(1.5)
    POOL.ev("window.__fleet.advance(5)")
    off0 = ev("window.__fleet.guns('jp',0)")
    btn0 = ev("({on: document.getElementById('gunBtn').classList.contains('on'), vis: getComputedStyle(document.getElementById('gunBtn')).display, text: document.getElementById('gunBtn').textContent})")
    POOL.ev("document.getElementById('gunBtn').click()")
    tr, gu, recmax, recg = [], [], 0, 0
    for i in range(30 * 25):
        POOL.ev("window.__fleet.advance(1/30)")
        if i % 6 == 0:
            g = ev("window.__fleet.guns('jp',0)")
            tr.append([(t["a"], t["el"]) for t in g["turrets"]]); gu.append([(q["aim"], q["el"]) for q in g["guns"]])
            recmax = max(recmax, max(t["rec"] for t in g["turrets"])); recg = max(recg, max(q["rec"] for q in g["guns"]))
    span = lambda seq, idx, j: (min(x[idx][j] for x in seq), max(x[idx][j] for x in seq))
    t0a, t0e, g0a, g0e = span(tr, 0, 0), span(tr, 0, 1), span(gu, 0, 0), span(gu, 0, 1)
    on = {"btn_on": ev("document.getElementById('gunBtn').classList.contains('on')"), "turret0_yaw_deg": t0a, "turret0_elev_deg": t0e, "turret1_yaw_deg": span(tr, 1, 0),
          "gun0_aim_deg": g0a, "gun0_elev_deg": g0e, "gun_aims_distinct": len({round(x[i][0]) for x in gu for i in range(len(gu[0]))}), "turret_recoil_max_m": recmax, "gun_recoil_max_m": recg}
    on["ok"] = bool(on["btn_on"] and t0a[1] - t0a[0] > 40 and t0e[1] > 10 and t0e[0] < 3 and g0a[1] - g0a[0] > 20 and g0e[1] > 10 and recmax > 0.8 and recg > 0.3)
    # 切ると止まる: 戦いでないので砲は水平・真横へ戻る（戻る速さは向きを回す速さ）
    POOL.ev("document.getElementById('gunBtn').click()")
    POOL.ev("window.__fleet.advance(60)")
    off1 = ev("window.__fleet.guns('jp',0)")
    still = ev("window.__fleet.guns('jp',0)")
    POOL.ev("window.__fleet.advance(3)")
    still2 = ev("window.__fleet.guns('jp',0)")
    out["view"] = {"before_on": {"btn": btn0, "turret_el": [t["el"] for t in off0["turrets"]], "gun_el_max": max(q["el"] for q in off0["guns"])}, "on": on,
                   "after_off": {"btn_on": ev("document.getElementById('gunBtn').classList.contains('on')"), "turret_el": [t["el"] for t in off1["turrets"]], "turret_a": [t["a"] for t in off1["turrets"]],
                                 "stays_still": still == still2 or all(abs(a["el"] - b["el"]) < 0.01 and abs(a["a"] - b["a"]) < 0.1 for a, b in zip(still["turrets"], still2["turrets"]))}}

    # ---- 寄った絵 ----
    POOL.ev("document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar{display:none!important}</style>')")
    POOL.ev("document.getElementById('gunBtn').click()")
    for i in range(30 * 40):
        POOL.ev("window.__fleet.advance(1/30)")
        t = ev("window.__fleet.guns('jp',0)")["turrets"][0]
        if t["el"] > 11 and abs(t["a"]) < 35 and t["recT"] > 2.5:
            break
    POOL.ev("window.__fleet.demoGuns(false); window.__fleet.cfg.timeScale = 0")
    pose = ev("window.__fleet.guns('jp',0)")["turrets"][0]
    tip = ev("window.__fleet.tip('jp',0,0,0)")
    yaw = ev("window.__fleet.state().jp[0].course")
    # 艦の向きから、真横になる方位を計算する（艦首が compass の course 度。ゲーム内の th は 北=0 から時計回り）
    th = math.radians(yaw)
    forward = (math.sin(th), -math.cos(th))        # state の course は北（-z）が0°
    a = pose["a"] * math.pi / 180
    # 砲塔の向きの世界 (x,z): 艦の向きに砲塔の回転（右舷＋）を足す
    ang = math.atan2(forward[1], forward[0]) + a
    az = -ang                                       # カメラ位置 (sin az, cos az) が、砲身の向き (cos, sin) と直交する
    POOL.ev("(()=>{const v=window.__fleet.view;v.lock={x:%f,z:%f,dist:75};v.el=0.1;v.az=%f})()" % (tip[0] - math.cos(ang) * 8, tip[2] - math.sin(ang) * 8, az))
    time.sleep(1.2)
    (PROJ / "shots" / "guns_elev.png").write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
    out["shot"] = {"turret0_el": pose["el"], "turret0_rec": pose["rec"], "yaw": pose["a"], "path": str(PROJ / "shots" / "guns_elev.png")}
    out["errs"] = ev("window.__fleet.state().errs")
    out["ok"] = bool(out["elev"]["ok"] and rec.get("ok") and on["ok"] and out["view"]["after_off"]["stays_still"] and not out["errs"] and not out["load_errs"])
    print(json.dumps(out, ensure_ascii=False))
finally:
    POOL.shutdown()
