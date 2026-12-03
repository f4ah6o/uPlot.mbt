# uPlot.mbt

MoonBit の線形折れ線チャートです。共通の描画コードが RGBA8 を生成し、ブラウザでは JS と WasmGC の Canvas、native では PNG に出力します。

## 実行

MoonBit 0.1.20261126 と Node.js 26 で確認しています。リポジトリ直下で実行します。

```sh
npm ci
npx playwright install chromium
moon run scripts/uplot.mbtx -- verify
```

| コマンド | 操作 |
| --- | --- |
| `moon run scripts/uplot.mbtx -- demo` | JS と WasmGC をビルドし、`http://127.0.0.1:8000/` でデモを起動します。データ更新、ズーム、描画ターゲットを切り替えられます。 |
| `moon run scripts/uplot.mbtx -- verify` | 3ターゲットの型検査とテスト、整形、公開 API、固定 upstream との幾何・画像比較、デモ操作、欠損回帰の検出を確認します。比較画像は `test-results/uplot/` に出力します。 |
| `moon run scripts/uplot.mbtx -- record` | 固定 upstream を実行し、`fixtures/expected.json` とマニフェストの収録情報を更新します。 |
| `moon run scripts/uplot.mbtx -- bench` | 1,000 点で生成・データ更新・表示範囲更新を計測します。DPR 1・2、ウォームアップ 5 回、測定 30 回です。Canvas の 1 画素を読み出せるまでを対象に、中央値と p95 をミリ秒で出力します。 |

## MoonBit API

`Chart::new` に CSS サイズ、DPR、X・Y 軸、系列の色と線幅、フォントのバイト列を渡します。`Chart::set_data` は昇順の共通 X と各系列の `Sample` を受け取り、両軸を自動範囲へ戻します。`Null` は線を分割し、`Undefined` は点を飛ばします。

`Chart::set_view` の `Auto` と `Explicit` は軸ごとに指定できます。Y の自動範囲は X の表示区間内にある数値を使います。区間内に数値がなければ `[0, 100]` を使います。不正なデータや範囲を渡した更新はエラーになり、直前のチャートを保持します。

`Chart::layout` は範囲、実ピクセル単位の描画領域・目盛位置、クリップ済みの折れ線を返します。`Chart::draw` は白背景の `Canvas` を返します。native ではそのまま `Canvas::to_png()` を呼び出せます。型と引数の一覧は [pkg.generated.mbti](pkg.generated.mbti) にあります。

## upstream との互換範囲

Y の自動範囲は固定 SHA の数値引数版 `rangeNum(min, max, 0.1, true)` を使います。upstream 既定の tick-aware Y 自動範囲と、DPR に応じた高密度点の間引きは移植範囲外です。狭い X 範囲では区間内の数値だけを Y の計算対象とするため、upstream が範囲外の最近傍点を含めた場合に差が出ます。upstream は複数点を含むデータで幅が `1e-16` 未満の明示範囲を無視します。MoonBit では両端と幅が有限で正なら扱えます。画像比較では upstream の `pxAlign` を `0` に設定します。フォントの字形ラスタライズと線のアンチエイリアスには Chromium との差があります。

固定 SHA、取得元、ハッシュ、Chromium の版は [manifests/oracle.json](manifests/oracle.json) を参照してください。upstream の MIT 表示は [vendor/uplot/LICENSE](vendor/uplot/LICENSE)、Cousine の OFL は [vendor/cousine/OFL.txt](vendor/cousine/OFL.txt) にあります。
