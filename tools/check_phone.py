#!/usr/bin/env python3
"""スマホの幅で、両艦隊が画面（パネルに隠れない範囲）に入っているかと、パネルどうしの重なりを調べる。
  FLEET_CDP_PORT=9378 python3 tools/check_phone.py [タグ] [隻数]   -> JSON と shots/phone_<タグ>_<幅>x<高さ>.png
  調べる大きさ: 412x780（縦）、860x360（横）。5隻対5隻（第2引数で変える）で始めて 20 秒進めたところ。
  12隻対12隻では、井内さんの隊と、いちばん近い敵の隊だけを画面に入れる作りなので、全艦は入らない（ok は false になる）"""
import base64, json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
TAG = sys.argv[1] if len(sys.argv) > 1 else "x"
N = sys.argv[2] if len(sys.argv) > 2 else "5"      # 隻数（始めの画面の data-n）
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
def snap(n): (PROJ / "shots" / n).write_bytes(base64.b64decode(POOL.call("Page.captureScreenshot", {"format": "png"})["data"]))
# 見えているパネルどうしの重なり（面積 px2）。開いたときだけ出るシートは、閉じた状態で調べる
OVER = '''(()=>{const ids=['own','foe','range','cmd','helm','tune','soundBtn','setBtn','gallery','facts','viewBar'];const bs=[];for(const id of ids){const e=document.getElementById(id);if(!e||e.hidden)continue;const cs=getComputedStyle(e);if(cs.display==='none'||cs.visibility==='hidden')continue;const b=e.getBoundingClientRect();if(b.width<2||b.height<2)continue;bs.push([id,b]);}
 const out=[];for(let i=0;i<bs.length;i++)for(let j=i+1;j<bs.length;j++){const a=bs[i][1],b=bs[j][1];const w=Math.min(a.right,b.right)-Math.max(a.left,b.left),h=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);if(w>2&&h>2&&!document.getElementById(bs[i][0]).contains(document.getElementById(bs[j][0]))&&!document.getElementById(bs[j][0]).contains(document.getElementById(bs[i][0])))out.push([bs[i][0],bs[j][0],Math.round(w*h)]);}
 return {shown:bs.map(q=>q[0]),over:out}})()'''
out = {"sizes": {}}
try:
    for w, h in ((412, 780), (860, 360)):
        POOL.open("about:blank", "true", 30)      # 先に頁を開いてから大きさを決め、その大きさで読み込み直す
        POOL.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": True})
        POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
        ev("(document.querySelector('#sizeSeg button[data-n=\"%s\"]') || {click(){}}).click() || 1" % N); time.sleep(0.2)
        ev("document.getElementById('goBtn').click() || 1"); time.sleep(1.0)
        POOL.ev("window.__fleet.advance(20)"); time.sleep(2.5)
        sc = ev("window.__fleet.screen()")
        a = sc["area"]
        inside = lambda p: p[2] == 1 and a["l"] - 2 <= p[0] <= a["r"] + 2 and a["t"] - 2 <= p[1] <= a["b"] + 2
        res = {"phone": sc["phone"], "area": a, "jp_in": sum(1 for p in sc["jp"] if inside(p)), "jp": len(sc["jp"]),
               "ru_in": sum(1 for p in sc["ru"] if inside(p)), "ru": len(sc["ru"]), "panels": ev(OVER)}
        res["ok"] = bool(sc["phone"]) and res["jp_in"] == res["jp"] and res["ru_in"] == res["ru"] and not res["panels"]["over"]
        out["sizes"]["%dx%d" % (w, h)] = res
        snap("phone_%s_%dx%d.png" % (TAG, w, h))
        POOL.call("Emulation.clearDeviceMetricsOverride", {})
    out["errs"] = ev("window.__fleet.state().errs")
    out["ok"] = all(v["ok"] for v in out["sizes"].values()) and not out["errs"]
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
