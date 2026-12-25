#!/usr/bin/env python3
"""艦を眺めるモードを headless Chrome で確かめる。 python3 tools/check_view.py [all]

見ること:
  - 出撃の画面の「艦を眺める」で入り、戦いの表示が消えて、艦の一覧と要目が出るか
  - 詳細版（ships/<形>_detail.js）が読み込まれて、艦に重なるか。一覧で艦を替えられるか
  - 日本海海戦の主力24隻が、隊列の順（第一戦隊・第二戦隊、ロシアの第一〜第三戦艦隊）に並んで進んでいるか。相手の列が横6,000m前後にいるか
  - 一覧で別の艦を選んでも艦隊が並べ直されず（時計が戻らない）、詳細版は24隻すべてに付き、艦橋の人は注目している艦にだけ付くか
  - 「戻る」で出撃の画面に戻り、そのあと普通の戦いが始められるか
all を付けると、24隻すべてを順に開いて、どの艦を見ていても24隻すべてに詳細版が付いているか・艦橋の人が前の艦から外れるかを見る。
専用の Chrome は 9378 番（音なし）で、終わったら閉じる。
"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy  # 接続部を借りる

PROJ = Path(__file__).resolve().parent.parent
POOL = sy._ch.POOL
ALL = len(sys.argv) > 1 and sys.argv[1] == "all"


def ev(expr):
    return POOL.ev(expr)


def click(sel_expr):
    r = json.loads(ev("(()=>{const r=(%s).getBoundingClientRect();return JSON.stringify([r.left+r.width/2,r.top+r.height/2])})()" % sel_expr))
    for t in ("mousePressed", "mouseReleased"):
        POOL.call("Input.dispatchMouseEvent", {"type": t, "x": int(r[0]), "y": int(r[1]), "button": "left", "clickCount": 1})


def shot(name):
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    (PROJ / "shots" / name).write_bytes(base64.b64decode(r["data"]))


def shown(i):
    return ev("getComputedStyle(document.getElementById('%s')).display !== 'none'" % i)


def detail():
    return json.loads(ev("JSON.stringify(window.__fleet.detail())"))


out = {}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    click("document.getElementById('viewBtn')")
    # 眺めるモードに入って、注目する艦が決まるまで待つ（重いときは2.5秒では足りず、まだ艦が無いまま読んで例外で止まることがあった）
    for _ in range(60):
        time.sleep(0.5)
        if ev("!!(window.__fleet.view.focus && window.__fleet.view.focus.detailed)"): break
    time.sleep(1.0)
    out["enter"] = {"detail": detail(), "shown": {i: shown(i) for i in ("gallery", "facts", "viewBack", "own", "foe", "helm", "range", "tune")},
                    "facts": ev("document.getElementById('factName').textContent + ' | ' + [...document.querySelectorAll('.fr')].map(r=>r.textContent).join(' | ')"),
                    "gallery": ev("document.querySelectorAll('#galleryList button').length")}
    d0 = out["enter"]["detail"]
    out["fleet"] = {"ships": d0["ships"], "order_ok": [n for n, _ in d0["divs"]] == ["第一戦隊", "第二戦隊", "第一戦艦隊", "第二戦艦隊", "第三戦艦隊"],
                    "foe_near_m": d0["foeNear"], "foe_far_m": d0["foeFar"], "moving": d0["moving"], "detailed_ships": d0["detailedShips"], "crew_ships": d0["crewShips"],
                    "gallery_headers": ev("[...document.querySelectorAll('#galleryList .gh')].map(h=>h.textContent)")}
    clock0 = json.loads(ev("JSON.stringify(window.__fleet.state().clock)"))
    shot("view_mikasa.png")
    ev("(()=>{const v=window.__fleet.view; v.zoom=0.42; v.el=0.2; v.az+=0.35})()")
    time.sleep(1.2)
    shot("view_mikasa_near.png")
    click("[...document.querySelectorAll('#galleryList button')].find(b=>b.textContent==='クニャージ・スヴォーロフ')")
    time.sleep(2.5)
    out["switch"] = {"detail": detail(), "facts": ev("document.getElementById('factName').textContent + ' | ' + [...document.querySelectorAll('.fr')].map(r=>r.textContent).join(' | ')"),
                     "on": ev("document.querySelector('#galleryList button.on').textContent")}
    clock1 = json.loads(ev("JSON.stringify(window.__fleet.state().clock)"))
    d1 = out["switch"]["detail"]
    out["switch"]["fleet_kept"] = clock1 >= clock0 and d1["ships"] == 24      # 艦隊を並べ直すと、時計が0に戻る
    # 細部（詳細版）は24隻すべてに付き、艦橋の人は注目している艦にだけ付く
    out["switch"]["all_detailed_crew_on_focus"] = d1["detailedShips"] == d1["ships"] == 24 and d1["crewShips"] == 1 and d1["focus"] == "suvorov"
    shot("view_suvorov.png")
    if ALL:
        res = {}
        n = ev("document.querySelectorAll('#galleryList button').length")
        for i in range(n):
            ev("document.querySelectorAll('#galleryList button')[%d].click()" % i)
            time.sleep(1.6)
            for _ in range(20):      # 詳細版の読み込みが遅いときは、注目する艦に付くまで待つ
                if ev("!!(window.__fleet.view.focus && window.__fleet.view.focus.detailed)"): break
                time.sleep(0.3)
            d = detail()
            res[ev("document.querySelectorAll('#galleryList button')[%d].textContent" % i)] = [d["detailed"], d["objects"], d["flags"]]
            if d["detailedShips"] != d["ships"] or d["crewShips"] > 1:
                out.setdefault("detail_leak", []).append([i, d["focus"], d["detailedShips"], d["crewShips"]])
        out["all"] = res
        out["not_detailed"] = [k for k, v in res.items() if not v[0]]
        out["clock_kept"] = json.loads(ev("JSON.stringify(window.__fleet.state().clock)")) >= clock1
    click("document.getElementById('viewBack')")
    time.sleep(0.6)
    out["back"] = {"start_card": ev("!document.getElementById('start').hidden"), "viewing": ev("document.body.classList.contains('viewing')"), "own": shown("own")}
    ev("document.querySelector('#sizeSeg [data-n=\"5\"]').click(); document.getElementById('goBtn').click()")
    time.sleep(0.4)
    ev("window.__fleet.advance(20)")
    st = json.loads(ev("JSON.stringify(window.__fleet.state())"))
    out["battle_after"] = {"jp": len(st["jp"]), "ru": len(st["ru"]), "min_hp": min(x["hp"] for x in st["jp"] + st["ru"]), "time_scale": ev("window.__fleet.cfg.timeScale"), "peace": ev("window.__fleet.cfg.peace")}
    out["errs"] = st["errs"]
    print(json.dumps(out, ensure_ascii=False, indent=1))
finally:
    POOL.shutdown()
