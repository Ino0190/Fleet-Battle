#!/usr/bin/env python3
"""艦隊行動（一斉回頭・列を離れる艦・指揮の途切れ）を headless Chrome で確かめる。 python3 tools/check_fleet.py

砲撃を止めた状態（cfg.peace）で5隻対5隻を始め、艦を沈める・損傷させる・舵を壊す、を検査用の口から起こして、
列の並び・旗艦・指示が効くかどうかを数で見る。専用の Chrome は 9378 番（音なし）で、終わったら閉じる。
"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy  # 接続部を借りる

PROJ = Path(__file__).resolve().parent.parent
POOL = sy._ch.POOL


def ev(expr):
    return POOL.ev(expr)


def state():
    return json.loads(ev("JSON.stringify(window.__fleet.state())"))


def adv(sec):
    ev(f"window.__fleet.advance({sec})")
    return state()


def shot(name):
    time.sleep(0.5)
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    (PROJ / "shots" / name).write_bytes(base64.b64decode(r["data"]))


def click(x, y):
    for t in ("mousePressed", "mouseReleased"):
        POOL.call("Input.dispatchMouseEvent", {"type": t, "x": x, "y": y, "button": "left", "clickCount": 1})


def courses(st, side="jp"):
    return {x["name"]: x["course"] for x in st[side] if x["alive"]}


def dist(st, a, b, side="jp"):
    p = {x["name"]: x for x in st[side]}
    return round(((p[a]["x"] - p[b]["x"]) ** 2 + (p[a]["z"] - p[b]["z"]) ** 2) ** 0.5)


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 60)
    time.sleep(1.0)
    ev("document.querySelector('#sizeSeg [data-n=\"5\"]').click(); document.getElementById('goBtn').click(); window.__fleet.cfg.peace = true")
    time.sleep(0.4)
    st = adv(1)
    out["start"] = st["fleet"]["jp"]

    # --- 一斉回頭: 針路090から270へ。全艦が同時に回り始め、回り終えると列の順が逆になる ---
    ev("document.querySelector('#turnSeg [data-v=\"together\"]').click(); window.__fleet.course(270)")
    st = adv(1.5)
    out["together_mid"] = {"mode": st["fleet"]["jp"]["mode"], "courses": courses(st)}
    shot("fleet_together.png")
    st = adv(9)
    out["together_done"] = {"courses": courses(st), "line": st["fleet"]["jp"]["line"], "flag": st["fleet"]["jp"]["flag"]}

    # --- 逐次回頭に戻す: 先頭になった艦が曲がり、後ろは順に曲がる ---
    ev("document.querySelector('#turnSeg [data-v=\"column\"]').click(); window.__fleet.course(0)")
    st = adv(1.5)
    out["column_mid"] = {"mode": st["fleet"]["jp"]["mode"], "courses": courses(st)}
    st = adv(14)
    out["column_done"] = {"courses": courses(st), "line": st["fleet"]["jp"]["line"]}

    # --- 遅れた艦が列を離れる: 富士の耐久を30にする（出せる速力が艦隊の15ノットに届かなくなる） ---
    ev("window.__fleet.hp('jp', 2, 30)")
    st = adv(2)
    out["slow_left"] = {"line": st["fleet"]["jp"]["line"], "out": st["fleet"]["jp"]["out"],
                        "chip": ev("document.querySelectorAll('#ownList .ship')[2].querySelector('.chip').textContent")}
    st = adv(8)
    out["gap_closed_m"] = {"朝日-敷島": dist(st, "朝日", "敷島"), "富士の速力": [x["kn"] for x in st["jp"] if x["name"] == "富士"][0],
                           "列の速力": [x["kn"] for x in st["jp"] if x["name"] == "春日"][0]}
    ev("document.querySelector('#speedSeg [data-kn=\"6\"]').click()")
    st = adv(30)
    out["rejoined_at_6kn"] = {"line": st["fleet"]["jp"]["line"], "out": st["fleet"]["jp"]["out"]}
    ev("document.querySelector('#speedSeg [data-kn=\"15\"]').click()")

    # --- 旗艦が沈む: 指揮が途切れ、そのあいだは針路も速力も指示できない ---
    ev("window.__fleet.sink('jp', 0)")
    st = adv(0.5)
    before = st["fleet"]["jp"]["order"]
    ev("window.__fleet.course(%d)" % ((before + 120) % 360))
    w, h = ev("innerWidth"), ev("innerHeight")
    click(int(w * 0.5), int(h * 0.75))
    ev("document.querySelector('#speedSeg [data-kn=\"6\"]').click()")
    time.sleep(0.4)
    st = state()
    out["flag_sunk"] = {"flag": st["fleet"]["jp"]["flag"], "gap_s": st["fleet"]["jp"]["gap"], "order_before": before, "order_after_3_orders": st["fleet"]["jp"]["order"],
                        "banner": ev("document.getElementById('cmd').hidden ? null : document.getElementById('cmd').textContent.trim()"),
                        "helm_off": ev("document.getElementById('helm').classList.contains('off')"),
                        "own_chip": ev("document.getElementById('ownCmd').hidden ? null : document.getElementById('ownCmd').textContent"),
                        "speed_button_on": ev("document.querySelector('#speedSeg .on').textContent")}
    shot("fleet_cmdgap.png")
    st = adv(16)
    ev("window.__fleet.course(%d)" % ((before + 120) % 360))
    st2 = state()
    out["command_back"] = {"flag": st["fleet"]["jp"]["flag"], "gap_s": st["fleet"]["jp"]["gap"], "order_after": st2["fleet"]["jp"]["order"],
                           "banner": ev("document.getElementById('cmd').hidden ? null : 'shown'"),
                           "flag_chip_row": ev("[...document.querySelectorAll('#ownList .ship')].map(r=>r.querySelector('.chip').textContent).join('|')")}

    # --- 敵の旗艦の舵が壊れる: 後ろの艦がしばらく付いて行き、そのあと旗艦は列を離れ、指揮は次の艦へ移る ---
    c0 = courses(state(), "ru")
    ev("window.__fleet.jam('ru', 0, 240)")
    st = adv(2)
    out["jam_start"] = {"jam": st["fleet"]["ru"]["jam"], "gap_s": st["fleet"]["ru"]["gap"], "line": st["fleet"]["ru"]["line"],
                        "suvorov_course": [c0["クニャージ・スヴォーロフ"], courses(st, "ru")["クニャージ・スヴォーロフ"]],
                        "foe_chip": ev("document.getElementById('foeCmd').hidden ? null : document.getElementById('foeCmd').textContent")}
    st = adv(2.5)
    out["jam_left_line"] = {"line": st["fleet"]["ru"]["line"], "out": st["fleet"]["ru"]["out"]}
    st = adv(17)      # ロシア側は練度の係数で、指揮の引き継ぎが300秒より長い
    out["jam_over"] = {"flag": st["fleet"]["ru"]["flag"], "gap_s": st["fleet"]["ru"]["gap"], "jam": st["fleet"]["ru"]["jam"], "line": st["fleet"]["ru"]["line"], "out": st["fleet"]["ru"]["out"]}
    out["errs"] = st["errs"]
    print(json.dumps(out, ensure_ascii=False, indent=1))
finally:
    POOL.shutdown()
