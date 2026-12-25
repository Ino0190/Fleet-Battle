#!/usr/bin/env python3
"""砲声の波形を、鳴らさずに計算して、数で確かめる。 python3 tools/check_gunsound.py
headless Chrome は音を出さない設定なので、耳では聞けない。見るのは、音程のはっきりさ（pitch。太鼓のように音程があると1に近い）、
余韻の長さ（tail_s。-30dB まで弱まる時間）、立ち上がりの鋭さ（bright）。比べる相手として、前の主砲の音（old_main）も同じ方法で計算する。"""
import json, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9378")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
OLD = """(async()=>{const sr=44100,c=new OfflineAudioContext(1,sr*4,sr),nb=c.createBuffer(1,sr*2,sr),d=nb.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
const N=(t,dur,o)=>{const s=c.createBufferSource();s.buffer=nb;s.loop=true;const f=c.createBiquadFilter();f.type=o.type||'lowpass';f.frequency.setValueAtTime(o.f0,t);f.frequency.exponentialRampToValueAtTime(o.f1,t+dur);
const g=c.createGain();g.gain.setValueAtTime(0.0001,t);g.gain.linearRampToValueAtTime(o.peak,t+0.004);g.gain.exponentialRampToValueAtTime(0.0001,t+dur);s.connect(f);f.connect(g);g.connect(c.destination);s.start(t);s.stop(t+dur+0.05)};
const o=c.createOscillator();o.frequency.setValueAtTime(95,0.02);o.frequency.exponentialRampToValueAtTime(32,0.72);const g=c.createGain();g.gain.setValueAtTime(0.0001,0.02);g.gain.linearRampToValueAtTime(1.1,0.024);g.gain.exponentialRampToValueAtTime(0.0001,0.72);o.connect(g);g.connect(c.destination);o.start(0.02);o.stop(0.8);
N(0.02,0.09,{type:'highpass',f0:2000,f1:900,peak:0.5});N(0.02,1.5,{f0:1020,f1:50,peak:1});
return FleetSound.features((await c.startRendering()).getChannelData(0),sr)})()"""
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.FleetSound==='object'", 60)
    POOL.ev("window.__gs=null;Promise.all([FleetSound.render('main'),FleetSound.render('main',0.3),FleetSound.render('sec'),FleetSound.render('hit')," + OLD.replace("\n", "") + "]).then(r=>{window.__gs=r}).catch(e=>{window.__gs={err:String(e)}})")
    for _ in range(60):
        time.sleep(0.5)
        r = json.loads(POOL.ev("JSON.stringify(window.__gs)"))
        if r is not None:
            break
    print(json.dumps(dict(zip(["main", "main_far", "sec", "hit", "old_main"], r)) if isinstance(r, list) else r, ensure_ascii=False))
finally:
    POOL.shutdown()
