#!/usr/bin/env python3
"""戦いの最中に、注目した艦の艦橋に立てるかを確かめる。 python3 tools/check_bridge.py
5隻対5隻を始めて少し進め、三笠に注目して「艦橋に立つ」を押し、歩く・双眼鏡で敵の先頭艦を見る・降りる、を順に試す。
出力: shots/bridge_battle.png（後ろの味方を見る）、shots/bridge_bino.png（双眼鏡で敵を見る）"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))


def shot(name):
    (PROJ / "shots" / name).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev("document.querySelector('#sizeSeg [data-n=\"5\"]').click(); document.getElementById('goBtn').click()")
    time.sleep(0.5)
    POOL.ev("window.__fleet.advance(8); window.__fleet.cfg.timeScale = 4")
    out["before"] = ev("({bar:getComputedStyle(document.getElementById('bridgeBar')).display, mode:window.__fleet.view.mode})")
    POOL.ev("window.__fleet.focus('jp', 0)")
    time.sleep(0.3)
    out["focused"] = ev("({bar:getComputedStyle(document.getElementById('bridgeBar')).display, btn:document.getElementById('bridgeBtn').textContent})")
    POOL.ev("document.getElementById('bridgeBtn').click()")
    time.sleep(3.0)
    out["on_bridge"] = ev("({mode:window.__fleet.view.mode, btn:document.getElementById('bridgeBtn').textContent, crew:window.__fleet.crew().length, bino:getComputedStyle(document.getElementById('binoBtn')).display, helm:getComputedStyle(document.getElementById('helm')).display})")
    # 艦橋に立つ人が、形のファイルの bridge.area（[後ろの端, 前の端, 片側の幅] m）の中にいることを確かめる。
    # 三笠の14人（CREW_MIKASA。東城鉦太郎「三笠艦橋の図」の並び）も対象にする。手すりから0.25m内側（game.js の CREW_MARGIN）に収まり、
    # 1人の幅0.5m・厚み0.35mの箱が重ならない（overlap が0）こと。三笠は人を省かない（dropped が0）
    cp = ev("window.__fleet.crewPos()")
    area = cp.get("area")
    if area:
        a0, a1, aw = area
        M = 0.25
        wing = cp.get("wing") or [0] * len(cp["pos"])
        degs = cp.get("deg") or [0] * len(cp["pos"])
        wr = (cp.get("wings") or {}).get("rects") or []
        def half(i):      # 人の箱の半分 [前後, 左右]。横を向く人（45度より大きく回る）は幅と厚みを入れ替える
            return (0.25, 0.175) if abs(degs[i] or 0) > 45 else (0.175, 0.25)
        def on_wing(i):
            # テラス（bridge.wings）。rects[0] は左右のテラスの先（[前後の範囲, 内側の壁+0.2m, 先の縁-0.5m]）、rects[1] は海図室の前の廊下（[前の壁+0.2m, 前の縁-0.3m, 0, 横の縁-0.5m]）。
            # 手すりの側は、箱の外の縁が床の縁から M 内側に収まること（tools/shipyard.py の bridge_info の作り方から縁を戻した）
            x, z = cp["pos"][i]; hx, hz = half(i); az = abs(z)
            for k, (r0, r1, zi, zo) in enumerate(wr):
                if k == 0: ex0, ex1, ez = r0 + M, r1, zo + 0.5          # テラスの先の前後の縁は手すり
                else: ex0, ex1, ez = r0 - 0.2, r1 + 0.3, zo + 0.5       # 廊下の後ろは海図室の前の壁（手すりではないので、箱が壁に食い込まなければよい）
                if ex0 <= x - hx + 0.011 and x + hx <= ex1 - M + 0.011 and zi - 0.011 <= az and az + hz <= ez - M + 0.011:
                    return True
            return False
        def on_roof(i):
            x, z = cp["pos"][i]
            return a0 + M - 0.011 <= x <= a1 - M + 0.011 and abs(z) <= aw - M + 0.011
        inside = [on_wing(i) if wing[i] else on_roof(i) for i in range(len(cp["pos"]))]
        # 屋根の上の羅針儀（前の端から1.1m後ろ・左舷0.7m、釣床の半径0.42m。shipyard.py の posts("boat", ...)）に人の箱が重ならないこと
        bx_, bz_, br_ = a1 - 1.1, -0.7, 0.42
        def clear_binnacle(i):
            x, z = cp["pos"][i]; hx, hz = half(i)
            nx, nz = min(max(bx_, x - hx), x + hx), min(max(bz_, z - hz), z + hz)
            return wing[i] or ((nx - bx_) ** 2 + (nz - bz_) ** 2) ** 0.5 >= br_ - 0.005
        clear = [clear_binnacle(i) for i in range(len(cp["pos"]))]
        out["crew_area"] = {"area": area, "wings": cp.get("wings"), "n": len(cp["pos"]), "on_wing": sum(wing), "all_inside": all(inside), "clear_binnacle": all(clear), "dropped": cp["dropped"], "overlap": cp.get("overlap"), "pos": cp["pos"],
                            "ok": all(inside) and all(clear) and cp["dropped"] == 0 and cp.get("overlap") == 0 and len(cp["pos"]) == 14}
    else:
        out["crew_area"] = {"area": None, "n": len(cp["pos"])}
    # 三笠以外（CREW_SHIP・CREW_FLAG を使う艦）で area に収まるかも確かめる
    POOL.ev("document.getElementById('bridgeBtn').click(); window.__fleet.focus('ru', 0)")
    time.sleep(0.3)
    POOL.ev("document.getElementById('bridgeBtn').click()")
    time.sleep(2.5)
    cp2 = ev("window.__fleet.crewPos()")
    a2 = cp2.get("area")
    inside2 = [a2[0] - 1e-6 <= p[0] <= a2[1] + 1e-6 and abs(p[1]) <= a2[2] + 1e-6 for p in cp2["pos"]] if a2 else []
    out["crew_area_other"] = {"ship": "suvorov", "area": a2, "n": len(cp2["pos"]), "all_inside": all(inside2) if inside2 else None, "dropped": cp2["dropped"]}
    POOL.ev("document.getElementById('bridgeBtn').click(); window.__fleet.focus('jp', 0)")
    time.sleep(0.3)
    POOL.ev("document.getElementById('bridgeBtn').click()")
    time.sleep(2.5)
    # 歩く: 矢印キーを0.8秒押して、立っている位置が前へ動くか
    p0 = ev("[window.__fleet.view.px, window.__fleet.view.pz]")
    POOL.ev("window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp'}))"); time.sleep(0.8); POOL.ev("window.dispatchEvent(new KeyboardEvent('keyup',{key:'ArrowUp'}))")
    p1 = ev("[window.__fleet.view.px, window.__fleet.view.pz]")
    out["walk"] = {"from": [round(v, 2) for v in p0], "to": [round(v, 2) for v in p1]}
    # 三笠は、マストの柱が羅針艦橋の床の範囲に無い（bridge.mast が null）ので、床の真ん中を前から後ろへ通り抜けて歩ける。
    # 歩き始めと着く所は、形のファイルの bridge.area から読む（前は 0.6m から -0.2m より後ろへ、の決め打ちだった）。床の真ん中から後ろへ0.8秒歩いて、0.2m以上後ろへ動き、後ろの端から0.35m内側で止まること
    mast = ev("window.__fleet.bridgeMast()")
    ar = cp.get("area") or [-1.0, 4.25, 3.05]
    x_from = round((ar[0] + ar[1]) / 2, 2)
    POOL.ev("window.__fleet.walkTo(%s, 0.0); (()=>{window.__fleet.view.by=0})()" % x_from)
    POOL.ev("window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}))"); time.sleep(0.8); POOL.ev("window.dispatchEvent(new KeyboardEvent('keyup',{key:'ArrowDown'}))")
    p2 = ev("[window.__fleet.view.px, window.__fleet.view.pz]")
    out["walk_through_ref"] = {"mast": mast, "area": ar, "from": [x_from, 0.0], "to": [round(v, 2) for v in p2], "ok": mast is None and p2[0] < x_from - 0.2 and p2[0] >= ar[0] + 0.35 - 0.01}
    POOL.ev("(()=>{const v=window.__fleet.view; v.by=2.75; v.bp=-0.1; window.__fleet.walkTo(-0.6, 2.4)})()")      # 右舷の後ろの隅から、後ろに続く味方を見る
    time.sleep(1.0); shot("bridge_battle.png")
    POOL.ev("window.__fleet.aim('ru', 0); window.__fleet.walkTo(4.2, Math.sin(window.__fleet.view.by) > 0 ? 3.0 : -3.0); window.__fleet.bino(true)")
    time.sleep(1.0); shot("bridge_bino.png")
    out["bino"] = ev("({on:window.__fleet.view.bino, cls:document.body.classList.contains('bino'), range:document.getElementById('range').textContent.replace(/\\s+/g,' ')})")
    POOL.ev("window.dispatchEvent(new KeyboardEvent('keydown',{key:'b'}))")
    out["bino_key_off"] = ev("window.__fleet.view.bino")
    POOL.ev("document.getElementById('bridgeBtn').click()")
    time.sleep(0.5)
    out["down"] = ev("({mode:window.__fleet.view.mode, onbridge:document.body.classList.contains('onbridge'), btn:document.getElementById('bridgeBtn').textContent})")
    POOL.ev("window.__fleet.cfg.timeScale = 20; window.__fleet.advance(120)")
    st = ev("window.__fleet.state()")
    out["after"] = {"jp_alive": sum(1 for s in st["jp"] if s["alive"]), "ru_alive": sum(1 for s in st["ru"] if s["alive"]), "errs": st["errs"]}
    print(json.dumps(out, ensure_ascii=False))
finally:
    POOL.shutdown()
