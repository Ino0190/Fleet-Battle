#!/usr/bin/env python3
"""research/commanders.json（艦長・将旗・幕僚の資料）を、ゲームが <script> で読める research/commanders.js（window.COMMANDERS）に書き出す。
file:// で開くと fetch で JSON を読めないため。資料を直したら、これを流し直す。 python3 tools/make_commanders_js.py"""
import json
from pathlib import Path
R = Path(__file__).resolve().parent.parent / "research"
d = json.loads((R / "commanders.json").read_text(encoding="utf-8"))
(R / "commanders.js").write_text("// tools/make_commanders_js.py が research/commanders.json から作る。手で直さない\nwindow.COMMANDERS = " + json.dumps(d, ensure_ascii=False) + ";\n", encoding="utf-8")
print(len(d), "隻")
