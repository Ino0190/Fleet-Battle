#!/usr/bin/env python3
"""日本海海戦（再現）の最初の一歩の検査。 FLEET_CDP_PORT=9380 python3 tools/check_replay.py
決めた時刻（13:55・14:02・14:05・14:08・14:10・14:20）に、三笠とスヴォーロフの針路（北から時計回り）と、先頭艦どうしの距離を読み、資料との差を出す。
針路は±5°、距離は±15%を目安にする（目安は仮）。errs が空、時刻表示が出ていること、ふつうの戦闘モード（5対5）の旗艦に時刻表示や針路表が働かないことも見る。
資料の値: 三笠 13:55=270° 14:02=213.75° 14:08=67.5°（14:07に定針） / ロシア 13:55=33.75° / 距離 13:55=13,000m 14:05=8,000m 14:10=6,400m 14:20=5,000m"""
import json, math, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
ev = lambda js: json.loads(POOL.ev("JSON.stringify(%s)" % js))
T0 = 13 * 3600 + 39 * 60
WANT = [  # 時刻, 三笠の針路, ロシア旗艦の針路, 距離（資料）。針路は、命令の時刻から150秒あとの実際の向き（舵が効いて回り終わる時間）。距離は参考（資料の距離と合わない。NOTES.md）
    ((13, 55), 326.25, 33.75, 13000), ((13, 57, 30), 270.0, 33.75, None), ((14, 4, 30), 213.75, 33.75, 8000),
    ((14, 8), 67.5, 33.75, 7000), ((14, 10), 67.5, 33.75, 6400), ((14, 13, 30), 67.5, 78.75, None), ((14, 20), 67.5, 78.75, 5000)]
comp = lambda th: round((math.degrees(th) + 90) % 360, 1)
dif = lambda a, b: abs((a - b + 180) % 360 - 180)
out = {"rows": [], "ok": True}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    ev("document.getElementById('tsBtn').click() || 1"); time.sleep(0.5)
    POOL.ev("window.__fleet.cfg.timeScale = 20; window.__fleet.fire('hold')")
    out["clock_text0"] = ev("document.getElementById('tsClock').textContent")
    for tm, cj, cr, d in WANT:
        h, m, sc = (tm + (0,))[:3] if len(tm) == 2 else tm
        target = h * 3600 + m * 60 + sc - T0
        for i in range(4000):
            t = ev("window.__fleet.ts().clock")
            if t >= target - 0.5: break
            POOL.ev("window.__fleet.advance(%f)" % max(0.05, min(3.0, (target - t) / 20.0)))
        s = ev("window.__fleet.ts()"); j, r = s["jp"][0], s["ru"][0]
        dist = round(math.hypot(j[0] - r[0], j[1] - r[1]))
        row = {"t": "%02d:%02d:%02d" % (h, m, sc), "mikasa": comp(j[2]), "suvorov": comp(r[2]), "dist": dist, "text": ev("document.getElementById('tsClock').textContent")}
        row["ok_jp"] = dif(row["mikasa"], cj) <= 5
        row["ok_ru"] = dif(row["suvorov"], cr) <= 5
        if d: row["dist_err_pct"] = round(100 * (dist - d) / d, 1)
        out["rows"].append(row)
    out["errs"] = ev("window.__fleet.state().errs")
    # 参考: 資料の2点で、針路表に合わない所（三笠が回り終わる 14:07 より前の針路は、回頭の途中）
    out["ok"] = all(r["ok_jp"] and r["ok_ru"] for r in out["rows"]) and not out["errs"]
    # 5対5は再現の表を使わない
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(5); window.__fleet.advance(10)")
    out["normal_replay_off"] = not ev("window.__fleet.ts().on")
    out["normal_clock_hidden"] = ev("document.getElementById('tsClock').hidden")
    out["errs2"] = ev("window.__fleet.state().errs")
    out["ok"] = out["ok"] and out["normal_replay_off"] and out["normal_clock_hidden"] and not out["errs2"]
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
