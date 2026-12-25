# 艦隊戦（試作）

日露戦争の日本海海戦（1905年5月27日）に出た軍艦を3Dで作り、艦隊に針路を指示して戦ったり、艦を近くから眺めたりするブラウザゲームの試作です。

## 動かし方

次のページを開くと、そのまま遊べます。

https://ino0190.github.io/Fleet-Battle/

手元で動かすときは、この一式をダウンロードして `index.html` をブラウザで開きます。ビルドやサーバーは要りません。

## 中身

- `index.html`、`game.js`、`sound.js`: ゲーム本体。音は外のファイルを使わず、その場で作っています。
- `ships/`: 軍艦18種類の形。`<形>.js` が戦闘で使う簡易版、`<形>_detail.js` が近くで眺めるときに重ねる詳細版です。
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

この一式は commit c543933 から組みました。
