"""鑑賞画面で全艦の副砲を左右に動かし、模型の支点と表示の可動端を照合する。"""
import json
import os
from pathlib import Path

os.environ.setdefault("FLEET_CDP_PORT", "9386")
import shipyard

pool = shipyard._ch.POOL
page = Path(__file__).resolve().parents[1] / "index.html"
check = """(() => {
  const app = window.__fleet;
  const keys = Array.from(document.querySelectorAll('#galleryList button[data-key]'), b => b.dataset.key);
  let mounts = 0, samples = 0;
  if (!keys.length) throw new Error('艦の一覧が空');
  for (const key of keys) {
    app.look(key);
    app.cfg.timeScale = 0;
    const ship = app.view.focus;
    const joints = [];
    for (const [i, joint] of ship.guns.entries()) joints.push([joint, ship.model.weapons.guns[i], true]);
    for (const [i, joint] of ship.turrets.entries()) {
      if (!joint.main) joints.push([joint, ship.model.weapons.turrets[i], false]);
    }
    mounts += joints.length;
    for (const fraction of [-0.12, 0, 0.5, 1, 1.12]) {
      for (const [joint, data, fixed] of joints) {
        const [min, max] = ship.model.mountPoses[data.part].yaw;
        const input = (min + fraction * (max - min)) * Math.PI / 180;
        if (fixed) joint.aim = joint.side * input;
        else joint.a = input;
      }
      app.advance(0.001);
      for (const [joint, data, fixed] of joints) {
        const { yaw: [min, max], pivot } = ship.model.mountPoses[data.part];
        const expected = (min + Math.max(0, Math.min(1, fraction)) * (max - min)) * Math.PI / 180;
        const actual = -joint.mesh.rotation.y * (fixed ? joint.side : 1) - (fixed ? 0 : joint.rest);
        const offset = Math.hypot(joint.mesh.position.x - pivot[0], joint.mesh.position.z - pivot[1]);
        if (!Number.isFinite(actual + expected + offset) || Math.abs(actual - expected) > 1e-5 || offset > 1e-5)
          throw new Error(key + '/' + data.part + ' 支点または表示角の不一致');
        samples++;
      }
    }
  }
  return { ships: keys.length, mounts, samples, errors: app.state().errs };
})()"""
if __name__ == "__main__":
    try:
        pool.open(page.as_uri(), "typeof window.__fleet==='object'", 90)
        result = json.loads(pool.ev("JSON.stringify(" + check + ")", timeout=180))
        print(json.dumps(result, ensure_ascii=False))
        if result["errors"]:
            raise SystemExit(1)
    finally:
        pool.shutdown()
