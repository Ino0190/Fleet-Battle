#!/usr/bin/env python3
"""砲声を鳴らさずに書き出して、数と絵で比べる（headless Chrome は --mute-audio のまま）。 FLEET_CDP_PORT=9380 python3 tools/measure_gunsound.py
比べるもの: 前の主砲・前の副砲（直す前の作り）、主砲30cm・25cm・20cm、副砲15cm、遠い主砲（こもり0.3）、主砲12門が0.1秒おき、副砲12門が0.1秒おき。
表: 立ち上がり（最大の10%->90% ms）、最大、-60dB まで減る秒、100Hz未満・100〜1000Hz・1000Hz超の力の割合（%）、±1 を超えた標本の数。絵: shots/sound_wave.png"""
import json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9380")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
CASES = [("old_main", "main", {"old": True}), ("old_sec", "sec", {"old": True}), ("main30", "main", {"cal": 30}), ("main25", "main", {"cal": 25}),
         ("main20", "main", {"cal": 20}), ("sec15", "sec", {"cal": 15}), ("main30_far", "main", {"cal": 30, "muffle": 0.3, "gain": 0.3}),
         ("main30_x12", "main", {"cal": 30, "n": 12, "every": 0.1, "secs": 5}), ("sec15_x12", "sec", {"cal": 15, "n": 12, "every": 0.1, "secs": 5})]
JS = """(async()=>{const out={};for(const [name,type,o] of %s){const d=await FleetSound.renderRaw(type,o);const m=FleetSound.measure(d);
 const env=[];for(let i=0;i<d.length;i+=441){let a=0;for(let j=0;j<441&&i+j<d.length;j++)a=Math.max(a,Math.abs(d[i+j]));env.push(+a.toFixed(4))}
 const N=8192,sp=[];for(let b=0;b<48;b++){const f=20*Math.pow(1000,b/47);let re=0,im=0;for(let i=0;i<N*8;i+=2){const x=d[i]||0,ph=2*Math.PI*f*i/44100;re+=x*Math.cos(ph);im-=x*Math.sin(ph)}sp.push([+f.toFixed(1),+Math.sqrt(re*re+im*im).toFixed(3)])}
 out[name]={m,env,sp}}window.__gs2=out})().catch(e=>{window.__gs2={err:String(e)}})"""
try:
    POOL.open("file://" + str(PROJ / "sound_test.html"), "typeof window.FleetSound==='object'", 60)
    POOL.ev("window.__gs2=null;" + JS % json.dumps(CASES))
    for _ in range(240):
        time.sleep(0.5)
        r = json.loads(POOL.ev("JSON.stringify(window.__gs2)"))
        if r is not None: break
    if "err" in r: print(r); sys.exit(1)
    print(json.dumps({k: v["m"] for k, v in r.items()}, ensure_ascii=False, indent=1))
    from PIL import Image, ImageDraw
    names = ["old_main", "main30", "main20", "old_sec", "sec15", "main30_x12"]
    W, H = 600, 180; im = Image.new("RGB", (W * 2, H * len(names)), "white"); dr = ImageDraw.Draw(im)
    import math
    for i, n in enumerate(names):
        e = r[n]["env"]; y0 = i * H
        dr.text((6, y0 + 4), n + "  wave (0-4s, |x| max per 10ms)", fill="black")
        for x in range(len(e)):
            px = int(x / len(e) * (W - 10)) + 5; h = int(min(1.2, e[x]) / 1.2 * (H - 30))
            dr.line([(px, y0 + H - 8), (px, y0 + H - 8 - h)], fill=(40, 70, 160))
        dr.line([(5, y0 + H - 8 - int((H - 30) / 1.2)), (W - 5, y0 + H - 8 - int((H - 30) / 1.2))], fill=(220, 0, 0))
        sp = r[n]["sp"]; mx = max(v for _, v in sp) or 1
        dr.text((W + 6, y0 + 4), n + "  spectrum 20Hz-20kHz (log), dB", fill="black")
        pts = []
        for j, (f, v) in enumerate(sp):
            db = 20 * math.log10(max(v, 1e-6) / mx); px = W + 5 + int(j / (len(sp) - 1) * (W - 10)); py = y0 + 20 + int(min(60, -db) / 60 * (H - 30)); pts.append((px, py))
        dr.line(pts, fill=(160, 60, 40), width=2)
        for fm in (100, 1000):
            px = W + 5 + int(math.log(fm / 20) / math.log(1000) * (W - 10)); dr.line([(px, y0 + 18), (px, y0 + H - 8)], fill=(150, 150, 150))
    im.save(PROJ / "shots" / "sound_wave.png")
finally:
    POOL.shutdown()
