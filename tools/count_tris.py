#!/usr/bin/env python3
"""ships/<形>.js の三角形の数を数える（部品ごとの合計）。引数にフォルダを渡すとそこを数える。 python3 tools/count_tris.py [フォルダ]"""
import json, sys
from pathlib import Path
d = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / "ships"
tot = {}
for f in sorted(d.glob("*.js")):
    if f.stem.endswith("_detail"):
        continue
    t = f.read_text(encoding="utf-8")
    m = json.loads(t[t.index("=", t.index("SHIP_MODELS[") + 10) + 1:].strip().rstrip(";"))
    n = sum(len(p["role"]) for p in m["parts"].values())
    tot[f.stem] = n
    print(f.stem, n)
print("合計", sum(tot.values()))
