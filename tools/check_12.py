#!/usr/bin/env python3
"""12隻対12隻（日本2隊・ロシア3隊）を headless Chrome で確かめる。 python3 tools/check_12.py

見ること:
  - 出撃の画面のボタンで始まり、隊の分け方・艦の数・一覧の行が合っているか
  - ロシアの第二・第三戦艦隊が、前の隊の後ろに1本の列で続くか。日本の第二戦隊が、自分で敵へ向かうか
  - 第一戦隊が全部沈んだら、第二戦隊へ指示が移るか
  - 敵を真横に保つ戦い方で、決着まで進むか
専用の Chrome は 9378 番（音なし）で、終わったら閉じる。
"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy  # 接続部を借りる

PROJ = Path(__file__).resolve().parent.parent
POOL = sy._ch.POOL
BROADSIDE = "(()=>{const s=window.__fleet.state(),lead=(f,l)=>f.find(x=>x.alive&&x.name===l[0])||f.find(x=>x.alive),a=lead(s.jp,s.fleet.jp.line),b=s.ru.filter(x=>x.alive).sort((p,q)=>Math.hypot(p.x-a.x,p.z-a.z)-Math.hypot(q.x-a.x,q.z-a.z))[0];if(!a||!b)return;const brg=(Math.atan2(b.x-a.x,-(b.z-a.z))*180/Math.PI+360)%360;const c1=(brg+90)%360,c2=(brg+270)%360;const d=(p,q)=>Math.abs(((p-q+540)%360)-180);window.__fleet.course(d(c1,a.course)<d(c2,a.course)?c1:c2);window.__fleet.advance(1)})()"


def ev(expr):
    return POOL.ev(expr)


def state():
    return json.loads(ev("JSON.stringify(window.__fleet.state())"))


def shot(name):
    time.sleep(0.5)
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    (PROJ / "shots" / name).write_bytes(base64.b64decode(r["data"]))


def go12(peace=False):
    ev("document.getElementById('result').hidden = true; document.getElementById('start').hidden = false")
    ev("document.querySelector('#sizeSeg [data-n=\"12\"]').click(); document.getElementById('goBtn').click()")
    ev("window.__fleet.cfg.peace = %s" % ("true" if peace else "false"))      # 砲撃を止めるかどうか（前の検査の設定を残さない）
    time.sleep(0.4)


def dist(st, side, a, b):
    p = {x["name"]: x for x in st[side]}
    return round(((p[a]["x"] - p[b]["x"]) ** 2 + (p[a]["z"] - p[b]["z"]) ** 2) ** 0.5)


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    out["load_errs"] = state()["errs"]
    out["models_loaded"] = ev("Object.keys(window.SHIP_MODELS).length")

    # --- 編成と一覧 ---
    go12(peace=True)
    st = state()
    out["divisions"] = [{"id": d["id"], "name": d["name"], "ai": d["ai"], "ahead": d["ahead"], "ships": d["line"], "max_kn": d["maxKn"]} for d in st["divs"]]
    out["panel"] = {"own_rows": ev("document.querySelectorAll('#ownList .ship').length"), "foe_rows": ev("document.querySelectorAll('#foeList .ship').length"),
                    "own_heads": ev("[...document.querySelectorAll('#ownList .div .t')].map(e=>e.textContent).join('/')"),
                    "foe_heads": ev("[...document.querySelectorAll('#foeList .div .t')].map(e=>e.textContent).join('/')"),
                    "own_height": ev("Math.round(document.getElementById('own').getBoundingClientRect().height)"), "foe_height": ev("Math.round(document.getElementById('foe').getBoundingClientRect().height)"),
                    "window_h": ev("innerHeight"), "counts": [ev("document.getElementById('ownCount').textContent"), ev("document.getElementById('foeCount').textContent")]}
    shot("game_12v12_start.png")

    # --- 隊の動き（砲撃なし）: ロシアの先頭の隊が向きを変えても、後ろの隊が1本の列で続く。日本の第二戦隊は自分で動く ---
    ev("window.__fleet.advance(45)")
    st = state()
    out["after_900s"] = {"ru_tail_to_next_lead_m": [dist(st, "ru", "オリョール", "オスリャービャ"), dist(st, "ru", "アドミラル・ナヒーモフ", "インペラートル・ニコライ1世")],
                         "ru_lead_courses": [x["course"] for x in st["ru"] if x["name"] in ("クニャージ・スヴォーロフ", "オスリャービャ", "インペラートル・ニコライ1世")],
                         "jp2_lead": [(x["course"], x["kn"]) for x in st["jp"] if x["name"] == "出雲"][0],
                         "jp1_lead": [(x["course"], x["kn"]) for x in st["jp"] if x["name"] == "三笠"][0]}

    # --- 第一戦隊が全部沈むと、第二戦隊へ指示が移る ---
    for i in range(6):
        ev("window.__fleet.sink('jp', %d)" % i)
    st = state()
    ev("window.__fleet.advance(0.5)")
    st = state()
    before = st["fleet"]["jp"]["order"]
    ev("window.__fleet.course(%d)" % ((before + 100) % 360))
    st2 = state()
    out["takeover"] = {"commanding": st["fleet"]["jp"]["name"], "ai": st["fleet"]["jp"]["ai"], "order_before": before, "order_after": st2["fleet"]["jp"]["order"], "ended": st2["ended"]}

    # --- 決着まで（砲撃あり） ---
    go12()
    log = []
    for t in range(900):
        ev(BROADSIDE)
        if t == 60:
            shot("game_12v12_mid.png")
        if t % 60 == 59:
            st = state()
            log.append([t + 1, sum(1 for x in st["jp"] if x["alive"]), sum(1 for x in st["ru"] if x["alive"])])
        if t % 10 == 9 and state()["ended"]:
            break
    st = state()
    out["battle"] = {"real_s": t + 1, "ended": st["ended"], "alive_every_60s": log,
                     "jp": [(x["name"], round(x["hp"])) for x in st["jp"]], "ru": [(x["name"], round(x["hp"])) for x in st["ru"]],
                     "result": ev("document.getElementById('resultTitle').textContent")}
    out["errs"] = st["errs"]
    print(json.dumps(out, ensure_ascii=False, indent=1))
finally:
    POOL.shutdown()
