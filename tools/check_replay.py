#!/usr/bin/env python3
"""日本海海戦（再現）の最初の一歩の検査。 FLEET_CDP_PORT=9380 python3 tools/check_replay.py
決めた時刻（13:55・14:02・14:05・14:08・14:10・14:20）に、三笠とスヴォーロフの針路（北から時計回り）と、先頭艦どうしの距離を読み、資料との差を出す。
針路は±5°、距離は 14:10 までを±15%で見る（目安は仮）。14:20 の距離は参考（14:11 より後の針路の資料がまだ無く、合わない）。errs が空、時刻表示が出ていること、ふつうの戦闘モード（5対5）の旗艦に時刻表示や針路表が働かないことも見る。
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
WANT = [  # 時刻, 三笠の針路, ロシア旗艦の針路, 距離（資料）。針路は、命令の時刻から150秒あとの実際の向き（舵が効いて回り終わる時間）。距離は 14:10 までを合否に入れる
    ((13, 55), 326.25, 33.75, 13000), ((13, 57, 30), 270.0, 33.75, None), ((14, 4, 30), 213.75, 33.75, 8000),
    ((14, 8), 67.5, 33.75, 7000), ((14, 10), 67.5, 33.75, 6400), ((14, 13, 30), 67.5, 45.0, None), ((14, 20), 67.5, 45.0, 5000),
    ((14, 32, 30), 67.5, 45.0, None), ((14, 36, 45), 90.0, 45.0, None), ((14, 39, 30), 90.0, 90.0, None), ((14, 44, 45), 112.5, 90.0, None), ((14, 47, 30), 112.5, 112.5, None), ((14, 49), 112.5, 112.5, None), ((14, 57), 112.5, None, None), ((15, 0), None, None, None), ((15, 2, 30), 22.5, 0.0, None), ((15, 9, 30), 292.5, None, None), ((15, 12), None, None, None), ((15, 14, 30), 292.5, None, None)]      # 14:20 の距離（資料 5,000m）は、資料の針路・速力の範囲では合わせられない（NOTES.md）。参考として出す
comp = lambda th: round((math.degrees(th) + 90) % 360, 1)
dif = lambda a, b: abs((a - b + 180) % 360 - 180)
out = {"rows": [], "ok": True}
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    ev("document.getElementById('tsBtn').click() || 1"); time.sleep(0.5)
    POOL.ev("window.__fleet.cfg.timeScale = 20; window.__fleet.fire('hold'); document.getElementById('start').hidden = true")
    out["clock_text0"] = ev("document.getElementById('tsClock').textContent")
    for tm, cj, cr, d in WANT:
        h, m, sc = (tm + (0,))[:3] if len(tm) == 2 else tm
        target = h * 3600 + m * 60 + sc - T0
        for i in range(4000):
            t = ev("window.__fleet.ts().clock")
            if t >= target - 0.5: break
            POOL.ev("window.__fleet.advance(%f)" % max(0.05, min(3.0, (target - t) / 20.0)))
        s = ev("window.__fleet.ts()"); j, r = s["jp"][0], (s["ruLead"] or s["ru"][0])
        dist = round(math.hypot(j[0] - r[0], j[1] - r[1]))
        row = {"t": "%02d:%02d:%02d" % (h, m, sc), "mikasa": comp(j[2]), "suvorov": comp(r[2]), "dist": dist, "text": ev("document.getElementById('tsClock').textContent")}
        row["ok_jp"] = cj is None or dif(row["mikasa"], cj) <= 5
        row["ok_ru"] = cr is None or dif(row["suvorov"], cr) <= 5      # 14:52 より後は、先頭艦（スヴォーロフが故障したあとの次の艦）の針路
        row["ru_lead"] = (s["ruLead"] or [0, 0, 0, ""])[3]; row["jam"] = s["jam"][0]
        row["izumo"] = comp(s["jp"][6][2]); row["ok_izumo"] = ((h, m) < (14, 56) or (h, m) >= (15, 14)) and ((h, m) < (15, 14) or dif(row["izumo"], 292.5) <= 8) or (14, 56) <= (h, m) < (15, 10) and dif(row["izumo"], 112.5) <= 8 or (15, 10) <= (h, m) < (15, 14)
        row["alive"] = [s["alive"]["jp"], s["alive"]["ru"]]; row["nearest_jp"] = s["nearest"]
        if (h, m) == (15, 0): row["ok_alive"] = s["alive"]["jp"] == 12 and s["alive"]["ru"] == 12 and "アレクサンドル3世" in row["ru_lead"]
        if (h, m) == (15, 12): row["ok_alive"] = s["alive"]["jp"] == 12 and s["alive"]["ru"] == 11 and s["alive"]["ruNames"] == ["オスリャービャ"]
        if d: row["dist_err_pct"] = round(100 * (dist - d) / d, 1); row["ok_dist"] = (h, m) > (14, 10) or abs(row["dist_err_pct"]) <= 15
        if (h, m) == (14, 57):      # 14:50 の舵の故障（右回り）。スヴォーロフが生きていれば、故障して針路が 112.5° から大きく右へ回っている。先に沈んでいたら故障は起こさない
            row["suvorov_own"] = comp(s["ru"][0][2]); row["suvorov_alive"] = ev("window.__fleet.state().ru[0].alive"); row["ok_jam"] = (s["jam"][0] and dif(row["suvorov_own"], 112.5) > 20)
        out["rows"].append(row)
    out["errs"] = ev("window.__fleet.state().errs")
    for r in out["rows"]:
        if r["t"] in ("14:05:00", "14:20:00", "14:57:00"): pass
    # 撃ち始め: 再現モードを撃つ設定のまま進め、14:07 までに飛んでいる弾が0、ロシアの弾が 14:08〜14:09 に出て、日本の弾が 14:10〜14:11 に出る
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    ev("document.getElementById('tsBtn').click() || 1"); time.sleep(0.5)
    POOL.ev("window.__fleet.cfg.timeScale = 20")
    first = {"jp": None, "ru": None}; early = 0
    for i in range(4000):
        POOL.ev("window.__fleet.advance(0.1)")
        q = ev("window.__fleet.ts()"); n = q["shells"]
        if q["clock"] < 28 * 60 + 0.0: early = max(early, n["jp"] + n["ru"])      # 14:07（13:39 から 28 分）まで
        for k in ("jp", "ru"):
            if n[k] and first[k] is None: first[k] = round(q["clock"])
        if q["clock"] > 33 * 60: break
    hm = lambda sec: "%02d:%02d:%02d" % ((T0 + sec) // 3600, (T0 + sec) // 60 % 60, (T0 + sec) % 60)
    out["fire"] = {"max_shells_until_14_07": early, "first_ru": first["ru"] and hm(first["ru"]), "first_jp": first["jp"] and hm(first["jp"])}
    out["ok_fire"] = early == 0 and first["ru"] is not None and 28 * 60 + 60 <= first["ru"] <= 30 * 60 + 30 and first["jp"] is not None and 30 * 60 + 60 <= first["jp"] <= 32 * 60 + 30
    # 時刻表示の位置: 1500x913 と 390x844 で、ほかの欄と重ならない（getBoundingClientRect）
    out["clock_rect"] = {}
    for name, (w, h) in {"pc": (1500, 913), "phone": (390, 844)}.items():
        POOL.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": w < 500}); time.sleep(0.6)
        r = ev('''(()=>{const R=id=>{const e=document.getElementById(id);if(!e||e.hidden)return null;const b=e.getBoundingClientRect();return {l:b.left,t:b.top,r:b.right,b:b.bottom}};
          const ids=['tsClock','range','own','foe','helm','soundBtn','tune','bridgeBar','cmd'],o={};for(const i of ids)o[i]=R(i);
          const c=o.tsClock,hit=[];if(c)for(const i of ids){if(i==='tsClock'||i==='range'||!o[i])continue;const q=o[i];if(c.l<q.r&&c.r>q.l&&c.t<q.b&&c.b>q.t)hit.push(i)}
          return {clock:c,hit,inView:!!c&&c.l>=0&&c.r<=innerWidth&&c.t>=0&&c.b<=innerHeight}})()''')
        out["clock_rect"][name] = r
    POOL.call("Emulation.clearDeviceMetricsOverride", {})
    out["ok_clock"] = all(v["inView"] and not v["hit"] for v in out["clock_rect"].values())
    # 14:50 のスヴォーロフの舵の故障（右回り）を確かめる（耐久を保つ細工は要らない: 再現モードは資料に時刻のある艦以外は沈まない）。故障が起き、右へ回り続け、先頭がアレクサンドル3世に移り、その針路が 112.5° のままであること
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    ev("document.getElementById('tsBtn').click() || 1"); time.sleep(0.5)
    POOL.ev("window.__fleet.cfg.timeScale = 20")
    jt = 14 * 3600 + 57 * 60 + 30 - T0
    for i in range(6000):
        POOL.ev("window.__fleet.advance(0.5)")
        if ev("window.__fleet.ts().clock") >= jt: break
    q = ev("window.__fleet.ts()")
    out["jam_test"] = {"jam": q["jam"][0], "suvorov_course": comp(q["ru"][0][2]), "lead": q["ruLead"][3], "lead_course": comp(q["ruLead"][2])}
    out["ok_jam_test"] = bool(q["jam"][0]) and dif(out["jam_test"]["suvorov_course"], 112.5) > 20 and "アレクサンドル3世" in q["ruLead"][3] and dif(out["jam_test"]["lead_course"], 0.0) <= 5
    out["errs3"] = ev("window.__fleet.state().errs")
    # 終わり方と行き来（遊ぶ人と同じ道筋: 始めの画面のボタンを押す）。再現を 15:20 まで流す -> 時間が止まり、結果の欄が出る（題だけ、勝敗の文なし）-> 「もう一度」で始めの画面 -> ふつうの戦闘（5対5）に再現の決まりが残らない -> また始めの画面 -> 再現が 13:39 から正しく始まる -> 艦を眺めるにも残らない
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    click = lambda i: ev("document.getElementById('%s').click() || 1" % i)
    click("tsBtn"); time.sleep(0.5)
    POOL.ev("window.__fleet.cfg.timeScale = 40")
    endT = 15 * 3600 + 20 * 60 - T0
    for i in range(8000):
        t = ev("window.__fleet.ts().clock")
        if t >= endT + 5: break
        POOL.ev("window.__fleet.advance(%f)" % max(0.05, min(3.0, (endT + 5 - t) / 40.0)))
    time.sleep(0.3)
    c1 = ev("window.__fleet.ts().clock"); POOL.ev("window.__fleet.advance(3)"); c2 = ev("window.__fleet.ts().clock")
    out["end"] = {"clock_stopped": abs(c2 - c1) < 0.01, "result_shown": not ev("document.getElementById('result').hidden"), "title": ev("document.getElementById('resultTitle').textContent"), "text_hidden": ev("document.getElementById('resultText').hidden"), "speed_hidden": ev("getComputedStyle(document.getElementById('speedSeg')).display") == "none", "tune_shown": ev("getComputedStyle(document.getElementById('timeSeg')).display") != "none"}
    click("againBtn"); time.sleep(0.3)
    out["end"]["start_back"] = not ev("document.getElementById('start').hidden")
    click("goBtn"); time.sleep(0.5)
    out["after_normal"] = {"replay_off": not ev("window.__fleet.ts().on"), "body_replay": ev("document.body.classList.contains('replay')"), "clock_hidden": ev("document.getElementById('tsClock').hidden"), "speed_shown": ev("getComputedStyle(document.getElementById('speedSeg')).display") != "none", "result_text_shown": not ev("document.getElementById('resultText').hidden")}
    POOL.ev("window.__fleet.cfg.timeScale = 20; window.__fleet.advance(120)")
    out["after_normal"]["floor_off"] = ev("window.__fleet.state().jp.concat(window.__fleet.state().ru).every(q=>q.alive)") is not None
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    click("goBtn"); time.sleep(0.5); POOL.ev("window.__fleet.advance(60)")
    POOL.ev("document.getElementById('result').hidden = false; document.getElementById('againBtn').click()")
    click("tsBtn"); time.sleep(0.5)
    q = ev("window.__fleet.ts()")
    out["replay_after_normal"] = {"on": q["on"], "clock": round(q["clock"], 1), "mikasa_course": comp(q["jp"][0][2]), "alive": [q["alive"]["jp"], q["alive"]["ru"]], "clock_text": ev("document.getElementById('tsClock').textContent"), "body_replay": ev("document.body.classList.contains('replay')")}
    POOL.ev("document.getElementById('result').hidden = true")
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    click("tsBtn"); time.sleep(0.3); POOL.ev("window.__fleet.advance(5)")
    POOL.ev("location.reload()"); time.sleep(0.2)
    out["ok_flow"] = (out["end"]["clock_stopped"] and out["end"]["result_shown"] and out["end"]["title"].startswith("日本海海戦（再現）") and out["end"]["text_hidden"] and out["end"]["speed_hidden"] and out["end"]["tune_shown"] and out["end"]["start_back"]
                      and out["after_normal"]["replay_off"] and not out["after_normal"]["body_replay"] and out["after_normal"]["clock_hidden"] and out["after_normal"]["speed_shown"] and out["after_normal"]["result_text_shown"]
                      and out["replay_after_normal"]["on"] and out["replay_after_normal"]["clock"] < 60 and out["replay_after_normal"]["alive"] == [12, 12] and dif(out["replay_after_normal"]["mikasa_course"], 326.25) <= 5 and out["replay_after_normal"]["clock_text"] == "13:39")
    # 参考: 資料の2点で、針路表に合わない所（三笠が回り終わる 14:07 より前の針路は、回頭の途中）
    out["ok"] = all(r["ok_jp"] and r["ok_ru"] and r.get("ok_dist", True) and r.get("ok_jam", True) and r.get("ok_alive", True) and r.get("ok_izumo", True) for r in out["rows"]) and not out["errs"]
    # 5対5は再現の表を使わない
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90); time.sleep(1.5)
    POOL.ev("document.getElementById('result').hidden = true; window.__fleet.start(5); window.__fleet.advance(10)")
    out["normal_replay_off"] = not ev("window.__fleet.ts().on")
    out["normal_clock_hidden"] = ev("document.getElementById('tsClock').hidden")
    out["errs2"] = ev("window.__fleet.state().errs")
    out["ok"] = out["ok"] and out["normal_replay_off"] and out["normal_clock_hidden"] and not out["errs2"] and out["ok_fire"] and out["ok_clock"] and out["ok_jam_test"] and not out["errs3"] and out["ok_flow"]
finally:
    POOL.shutdown()
print(json.dumps(out, ensure_ascii=False))
