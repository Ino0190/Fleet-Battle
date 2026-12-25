#!/usr/bin/env python3
"""眺めるモードで、艦の上の好きな前後の位置を中心にして、横から寄って撮る（艦橋など、艦の真ん中から外れた所を写真と見比べる用）。
python3 tools/shots_part.py <艦のキー> <前後の位置 m（艦の中心から前がプラス。bridge と書くと羅針艦橋の床の位置）> [タグ]
環境変数:
  PART_DIST（カメラまでの距離 m。既定 160。艦は画面で shipScale 倍に大きく描くので、その分も含めた距離）
  PART_AZ（真横から艦首の側へ回す角度 度。既定 30。写真の多くは艦首寄りの斜めから撮っている）
  PART_EL（見下ろす角度 度。既定 6）
  PART_SIDE（1 で右舷、-1 で左舷から。既定 1）
  PART_Y（見る点の高さ。水面からの m で、艦の大きさの倍率は道具の中で掛ける。付けないと game.js の決まりの高さ。"bridge" なら艦橋の床の高さ）
  PART_RAISE（1 にすると、カメラも見る点と同じだけ上げる。game.js のカメラの高さは水面から dist*sin(el) で決まり、見る点の高さを足さないので、
             見張り台（28m）のような高い所を見おろすには、この値で距離と角度を道具の中で直す。PART_DIST と PART_EL は見る点からの距離と見おろす角度になる。既定 0 で、今までどおり）
  PART_DETAIL（0 にすると、眺めるモードで重ねる詳細版と人を隠し、戦いで使う簡易版の形だけを写す。既定 1）
game.js は触らずに、window.__fleet.view の lock（見る点を固定する確認用の値）を、艦の位置と向きに合わせて少しずつ書き換えて追いかける。
撮った絵: shots/part_<艦>_<タグ>.png"""
import base64, json, math, os, sys, time
from pathlib import Path
os.environ.setdefault("FLEET_CDP_PORT", "9379")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shipyard as sy
POOL = sy._ch.POOL
PROJ = Path(__file__).resolve().parent.parent
key, at = sys.argv[1], sys.argv[2]
tag = sys.argv[3] if len(sys.argv) > 3 else "part"
dist, daz, el, side = float(os.environ.get("PART_DIST", 160)), float(os.environ.get("PART_AZ", 30)), float(os.environ.get("PART_EL", 6)), float(os.environ.get("PART_SIDE", 1))
py = os.environ.get("PART_Y")
detail_ = 0 if os.environ.get("PART_DETAIL", "1") == "0" else 1
raise_ = 1 if os.environ.get("PART_RAISE", "0") not in ("", "0") else 0
try:
    POOL.open("file://" + str(PROJ / "index.html"), "typeof window.__fleet==='object'", 90)
    time.sleep(1.5)
    POOL.ev("document.body.insertAdjacentHTML('beforeend','<style>#gallery,#facts,#viewBack,#viewBar,.tag{display:none!important}</style>')")
    POOL.ev("window.__fleet.look(%s)" % json.dumps(key))
    time.sleep(3)
    # 艦の向き th は、前向きが (cos th, sin th)。真横のカメラは、そこから90°回した向きにいる
    js = """(()=>{const v=window.__fleet.view, at=%s, D=%f, daz=%f, el=%f, side=%f, py=%s, raise_=%d, detail_=%d, DEG=Math.PI/180;
      clearInterval(window.__partT);
      const go=()=>{const s=v.focus; if(!s) return; const c=window.__fleet.cfg, sc=((typeof c==='function'?c():c)||{}).shipScale||3;
        const fx=(at==='bridge'? s.model.bridge.x : +at)*sc;
        const x=s.x+Math.cos(s.th)*fx, z=s.z+Math.sin(s.th)*fx;
        v.lock={x:x,z:z,dist:D}; if(py!==null) v.lock.y=(py==='bridge'? s.model.bridge.y : +py)*sc; v.el=el*DEG;
        if(raise_ && v.lock.y!==undefined){ const hh=D*Math.cos(el*DEG), hy=v.lock.y+D*Math.sin(el*DEG); v.lock.dist=Math.hypot(hh,hy); v.el=Math.atan2(hy,hh); }   // カメラを見る点の上へ
        if(!detail_ && s.detail) for(const o of s.detail) o.visible=false;   // 簡易版だけを写す
        const n=Math.atan2(side*Math.cos(s.th), -side*Math.sin(s.th));      // 横の向き（camera = t + dist*(sin az, cos az)）
        v.az=n - side*daz*DEG; };
      go(); window.__partT=setInterval(go,16); return 1})()""" % (json.dumps(at), dist, daz, el, side, json.dumps(py), raise_, detail_)
    POOL.ev(js)
    time.sleep(2.0)
    r = POOL.call("Page.captureScreenshot", {"format": "png"})
    p = PROJ / "shots" / f"part_{key}_{tag}.png"
    p.write_bytes(base64.b64decode(r["data"]))
    st = json.loads(POOL.ev("JSON.stringify({e:window.__fleet.state().errs})"))
    print(json.dumps({"key": key, "shot": str(p), "errs": st["e"]}, ensure_ascii=False))
finally:
    POOL.shutdown()
