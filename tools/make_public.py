#!/usr/bin/env python3
"""GitHub に置く用の一式を、別のフォルダに組む（push はしない）。

  python3 tools/make_public.py [出力フォルダ] [commit]

- 出力フォルダの既定は、このリポジトリの隣の FleetBattle-public。commit の既定は HEAD。
- 中身は作業フォルダからではなく、指定した commit から取り出す（作業中の書きかけのファイルを混ぜないため）。
- 入れる物: ゲームを動かすのに要る物（index.html、game.js、sound.js、vendor/、ships/*.js、research/commanders.js）、
  作り方を読むための物（tools/ と NOTES.md）、README.md とその絵（docs/）。README の文は、下の README を直す（README.md だけ直すと、次に組んだとき消える）。
- 入れない物: shots/（確認用の絵）、ships/*.obj と *.cadkit.json、ref/（資料の写真。ライセンスを1枚ずつ確かめていない）、
  research/ の資料（commanders.js 以外）、sound_test.html。
- game.js・tools/・NOTES.md にある作業用の絶対パス（/Users/…/KiroProjects/）は、取り出した写しの中だけで消す。
- 出力フォルダの ships/・vendor/・research/・tools/ にある、今回の一式に無いファイルは消す（前に組んだ古い形を残さないため）。
  出力フォルダの直下にあるほかの物（.git、LICENSE など）には触らない。
"""
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1]).expanduser().resolve() if len(sys.argv) > 1 else REPO.parent / "FleetBattle-public"
REV = sys.argv[2] if len(sys.argv) > 2 else "HEAD"

ROOT_FILES = {"index.html", "game.js", "sound.js", "NOTES.md"}
OWNED_DIRS = ("ships", "vendor", "research", "tools")


def git(*args):
    return subprocess.run(["git", "-C", str(REPO), *args], check=True, capture_output=True).stdout


def wanted(path):
    if "__pycache__" in path:      # Python の一時ファイル。作業用の絶対パスが入っていて、scrub でも消せない
        return False
    if path in ROOT_FILES or path == "research/commanders.js":
        return True
    if path.startswith("vendor/") or path.startswith("tools/") or path.startswith("docs/"):
        return True
    return path.startswith("ships/") and path.endswith(".js")


def scrub(path, data):
    """公開する写しからだけ消す物。今は game.js・tools/・NOTES.md にある作業用の絶対パス"""
    if not (path in ("game.js", "NOTES.md") or path.startswith("tools/")):
        return data
    text = data.decode("utf-8")
    text = re.sub(r"/Users/[^/\s]+/Documents/KiroProjects/", "", text)
    return text.encode("utf-8")


# 公開先（GitHub のリポジトリ Ino0190/Fleet-Battle の GitHub Pages）
PAGES_URL = "https://ino0190.github.io/Fleet-Battle/"

README = """# 艦隊戦（試作）

日露戦争の日本海海戦（1905年5月27日）に出た軍艦18種類を3Dで作り、艦隊に針路を指示して戦ったり、艦を近くから眺めたりするブラウザゲームの試作です。

![砲戦中の日本艦隊。先頭は三笠、奥がロシア艦隊](docs/screenshot.jpg)

## 遊ぶ

**[▶ ブラウザで遊ぶ]({pages})**

スマホでも遊べます。手元で動かすときは、この一式をダウンロードして `index.html` をブラウザで開きます。ビルドやサーバーは要りません。

- **艦隊戦**: 1隻対1隻、5隻対5隻、12隻対12隻。日本とロシアのどちらでも指揮できます。
- **日本海海戦（再現）**: 実際の海戦の流れを見ます。
- **艦を眺める**: 1隻ずつ近くから見ます。艦橋にも立てます。

## 操作

砲は、敵が射程と射界に入ると自動で撃ちます。艦の横を敵に向けると、多くの砲で撃てます。

| したいこと | マウス・指 | キー |
|---|---|---|
| 針路を変える | 海を押す | A・D（左右へ15度） |
| 速さを変える | 画面のボタン | W・S |
| 逐次回頭と一斉回頭の切り替え | 画面のボタン | Q |
| 見回す | ドラッグ | |
| 寄る・引く | ホイール、つまむ | |
| 1隻を近くから見る | 一覧の艦を押す | Esc で戻る |
| 艦橋で歩く・双眼鏡 | 双眼鏡はボタン | 矢印・B |
| 音の入・切 | 画面のボタン | M |

## 中身

- `index.html`、`game.js`、`sound.js`: ゲーム本体。音は外のファイルを使わず、その場で作っています。
- `ships/`: 軍艦18種類の形。`<形>.js` が戦闘で使う簡易版、`<形>_detail.js` が「艦を眺める」や艦橋に立つときに重ねる詳細版です。
- `research/commanders.js`: 艦橋に立つ指揮官の名前。
- `vendor/three.min.js`: three.js（MIT License。`vendor/three-LICENSE.txt`）。
- `vendor/plperson.js`: 人の形。

## 作り方を読むための物

- `tools/shipyard.py`: 軍艦の形を作って `ships/` へ書き出す道具。`tools/ship_defs.py` が、艦ごとの寸法と位置の表です。
- `tools/check_*.py`、`tools/shots_*.py` など: 動きの検査と、確認用の絵を撮る道具。
- `NOTES.md`: 何をどの資料から読んで決めたか、どれが仮の値か、直した経緯の記録。

`tools/shipyard.py` は、この一式に入っていない自作の3D CAD（CadKit）とその接続部（kits-mcp）を呼び出します。そのため、この一式だけでは形を作り直せません。資料の写真や図も入れていません。

## 形と数値について

軍艦の形は、当時の写真や図面を見ながら自作の3D CAD で作りました。寸法や位置には、写真の目分量で決めた仮の値が多く含まれます。史料として使える正確さはありません。
"""


def main():
    rev = git("rev-parse", "--short", REV).decode().strip()
    files = [p for p in git("ls-tree", "-r", "--name-only", REV).decode().splitlines() if wanted(p)]
    total = 0
    for p in files:
        data = scrub(p, git("show", f"{REV}:{p}"))
        dst = OUT / p
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(data)
        total += len(data)
    (OUT / "README.md").write_text(README.format(pages=PAGES_URL), encoding="utf-8")
    removed = []
    keep = set(files)
    for d in OWNED_DIRS:
        base = OUT / d
        if not base.is_dir():
            continue
        for f in sorted(base.rglob("*")):
            if f.is_file() and f.relative_to(OUT).as_posix() not in keep:
                f.unlink()
                removed.append(f.relative_to(OUT).as_posix())
    print(f"out: {OUT}")
    print(f"commit: {rev}")
    print(f"files: {len(files)} + README.md, {total / 1e6:.2f} MB")
    if removed:
        print("removed stale: " + ", ".join(removed))


if __name__ == "__main__":
    main()
