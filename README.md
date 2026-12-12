# uPlot.mbt

MoonBit の直線・階段線チャートです。共通の描画コードが RGBA8 を生成し、ブラウザでは JS と WasmGC の Canvas、native では PNG に出力します。

## 実行

GitHub Actions の [Verify](.github/workflows/verify.yml) は、プルリクエストと `main` への push で、Ubuntu 24.04 x64、MoonBit 0.1.20261126、Node.js 26.14.0 を使って実行します。
ローカルではリポジトリ直下で実行します。

```sh
moon update
npm ci
npx playwright install chromium
moon run scripts/uplot.mbtx -- verify
```

| コマンド | 操作 |
| --- | --- |
| `moon run scripts/uplot.mbtx -- demo` | JS と WasmGC をビルドし、`http://127.0.0.1:8000/` でデモを起動します。2 系列の値の確認、データ更新、X 表示範囲の指定とリセット、描画ターゲットの切り替えができます。 |
| `moon run scripts/uplot.mbtx -- verify` | 3ターゲットの型検査とテスト、整形、公開 API、レンダラーの回帰テスト、静的バンドルの移設と TypeScript 型検査、固定 upstream との幾何・画像比較、デモ操作、欠損回帰の検出を確認します。比較画像は `test-results/uplot/` に出力します。 |
| `moon run scripts/uplot.mbtx -- record` | 固定 upstream を実行し、`fixtures/expected.json` とマニフェストの収録情報を更新します。 |
| `moon run scripts/uplot.mbtx -- bench` | JS・WasmGC と固定版 uPlot の公開 API で、1,000・10,000 点のデータ更新と X 表示範囲の更新を計測します。DPR 1・2 で各処理をウォームアップ 5 回、測定 30 回実行し、環境情報、中央値、p95 を JSON Lines で出力します。 |

ベンチは 640×360 CSS px のチャートで、全域表示になる 2 組のデータと、同じデータ上の同じ幅を持つ 2 つの X 範囲を、別々の処理として交互に切り替えます。
各処理について、同期処理が戻るまでの `apiCall` と、Canvas の画素を読み出せるまでの `frameReady` を記録します。
JS・WasmGC の `apiCall` は公開 setter の検証・レイアウト再計算と、データ更新時のコピー・JSON・UTF-8・ブリッジ転送を含みます。描画はその後に `draw()` で 1 回行います。
固定 upstream の `apiCall` は `setData(next, true)` または `setScale('x', range)` を `batch()` 内で呼ぶ時間で、同期描画 1 回も含みます。API 部分だけの数字としては直接比較できません。
`frameReady` は処理開始から描画後に同じ CSS 座標で Canvas の 1×1 画素を 1 回読み出すまでの合計です。
入力配列の生成、フォントの読み込み、レンダラー生成、サンプル値・軸範囲・表示点・描画の変化の検証は計測区間外です。値は同じハーネスと実行環境での計測結果であり、アプリの絶対的な描画性能や画面への表示完了時間を表すものではありません。

## ブラウザ向け静的バンドル

MoonBit と Node.js を使い、リポジトリ直下で実行します。初回は MoonBit の依存関係を `moon update` で準備してください。

```sh
moon run scripts/uplot.mbtx -- build-browser
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist/browser
```

`http://127.0.0.1:8000/` でデモを開けます。ビルドは `dist/browser/` を作り直します。
別の場所で使うには、ディレクトリ内の構成を保って任意の URL プレフィックスに配置します。
例えば `/examples/a/charts/` に配置すると、デモは `/examples/a/charts/index.html` で開けます。
メインデモの Show reference series チェックボックスで参照系列の表示を切り替えられます。非表示中もサンプルで参照値を確認できます。
同じディレクトリの `responsive.html` は、親要素の幅と端末の画素比（DPR）に追従する独立したサンプルです。Generate new data ボタンで 2 系列の生成データに差し替え、Show reference series チェックボックスで参照系列の表示を切り替えられます。Stop resizing ボタンで監視を終了できます。
サーバーでは `.js` を `text/javascript`、`.css` を `text/css` で配信してください。WasmGC を選ぶには対応ブラウザが必要です。
`.wasm` にはパラメーターなしの `application/wasm` を推奨します。この MIME タイプならストリーミングでコンパイルできます。`application/octet-stream` や `Content-Type` がない場合などは、ダウンロード完了後にコンパイルします。
ビルド済みファイルは静的ホストだけで動き、`licenses/` に Cousine の SIL Open Font License などの配布時の通知を同梱しています。
TypeScript プロジェクトで使う場合は、`dist/browser/` をプロジェクト内にコピーし、同梱の `renderer.d.ts` を `renderer.js` と同じディレクトリに置いたまま、以下と同じように `renderer.js` をインポートします。

例えば `/examples/a/view.html` から同じレンダラーを使えます。

```html
<canvas id="chart" aria-label="Measurements"></canvas>
<script type="module">
  import { loadFont, loadRenderer } from './charts/renderer.js';

  const canvas = document.querySelector('#chart');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Canvas #chart is required.');
  const renderer = await loadRenderer('wasm-gc', await loadFont()); // or 'js'
  const axis = { size: 36, titleSize: 0, spacing: 50, fontSize: 12 };
  renderer.prepare({
    width: 480, height: 240, dpr: 1,
    xAxis: { ...axis, title: '' },
    yAxis: { ...axis, title: '' },
    series: [{ color: '#005adc', width: 2 }],
    operations: [{ kind: 'data', x: [0, 1, 2], series: [[1, 3, 2]] }],
  }, canvas);
  renderer.create();
  renderer.apply(0);
  if (renderer.setView([0.5, 1.5], [0, 4])) renderer.draw();
</script>
```

### 軸ごとのグリッド線

ブラウザ、静的バンドル、native の JSON 設定では、`xAxis.grid.show: false` で縦のグリッド線を、`yAxis.grid.show: false` で横のグリッド線を非表示にできます。
`grid` または `show` を省略すると表示されます。`grid: {}` も同じです。
`grid` を指定するときはオブジェクト、`show` を指定するときは真偽値が必要です。明示的な `null` や JavaScript の `undefined` は拒否されます。
設定はサイズ、データ、表示範囲、系列の表示状態を更新しても維持されます。目盛線、ラベル、描画領域は従来どおりです。

### 軸ごとの境界線

ブラウザ、静的バンドル、native の JSON 設定では、`xAxis.border.show: true` で描画領域の下辺を、`yAxis.border.show: true` で左辺を描画します。
`xAxis.border.width` と `yAxis.border.width` で軸ごとに線幅を指定でき、省略時は 2 CSS px です。
明示する線幅は 0 より大きく 128 CSS px 以下の有限数で、DPR を掛けた値は 256 以下、かつ小数第 3 位に丸めた後も正である必要があります。非表示の軸も検証し、この条件を満たさない DPR へのリサイズは反映しません。
`xAxis.border.stroke` と `yAxis.border.stroke` で軸ごとに色を指定でき、省略時は `rgba(0,0,0,0.07)` です。
色の形式は系列の `fill` と同じで、アルファ付きの色や `transparent` も使えます。
`border.show` の既定値は `false` なので、色や線幅だけを指定した場合も境界線は非表示です。
グリッド線と目盛線の表示設定から独立し、軸に `show: false` を指定するとその境界線も消えます。境界線の設定で描画領域の寸法は変わりません。
`border` にはオブジェクト、`show` には真偽値、`stroke` には有効な色文字列が必要です。明示的な `null` や JavaScript の `undefined` は拒否されます。
ブラウザでは設定をコピーし、コピーを検証してから反映します。
MoonBit では `Chart::set_border_strokes` で色を、`Chart::set_border_widths` で線幅を設定できます。`None` を渡すとその軸の設定が既定値に戻ります。無効な線幅を渡すと `false` を返し、両軸の線幅が維持されます。

### 異なる時刻で採った系列をそろえる

別々の時刻で計測した折れ線を同じグラフに描くには、ブラウザの `renderer.js` から
`alignSeries` を使い、戻り値を既存の `setData` に渡します。

```js
import { alignSeries } from './renderer.js';

const { x, series } = alignSeries([
  { x: [0, 2, 4, 6], y: [0, null, 4, 6] },
  { x: [1, 4, 5], y: [10, 40, 50] },
]);
renderer.setData(x, series);
```

X は時刻の昇順の和集合です。未採取は `undefined`（描画時に飛ばす）、
観測行に明示した欠測は `null`（通常は線を切る）で、0 は実測値のまま残ります。
補間は行いません。MoonBit では `align_series([{ x, values: y }, ...])` を使い、戻り値の
`x` と `series` を `Chart::set_data` に渡せます。それぞれ `Undefined`、`Null`、`Value(0)` に対応します。

1 入力につき X/Y 各 1 列で、長さは同じでなければなりません。X は有限で重複のない厳密な昇順、
Y は有限な数値・明示した `null`・`undefined` のいずれかです。ブラウザでは数値型付き配列も使えます。
最大 64 系列、出力の X と全 Y を合わせて 1,000,000 セルまでです。不正な値や上限超過はエラーとなり、
入力を変更せず、新しい配列を返します。これは uPlot の `join` の全モードではなく、欠測の扱いを変更する
オプションや多列の入力には対応しません。

### 軸ごとの目盛線

ブラウザ、静的バンドル、native の JSON 設定では、`xAxis.ticks.size` と `yAxis.ticks.size` で、短い目盛線の長さを軸ごとに指定できます。
長さは 0〜128 CSS px の有限な数値で、小数も指定できます。省略時は 5 CSS px です。
描画時に DPR を掛けて整数ピクセルに丸め、その長さを目盛線とラベルのオフセットに使います。描画領域の位置と大きさは変わりません。
`size: 0` または `show: false` では、目盛線を描かず、ラベルを目盛線の長さがゼロの位置に描きます。
`ticks` を指定するときはオブジェクト、`show` を指定するときは真偽値が必要です。`show` の省略時は `true` になり、明示的な `null` や JavaScript の `undefined` は拒否されます。
`grid.show` とは独立して指定でき、DPR、サイズ、データ、表示範囲、系列の表示状態を更新しても設定を維持します。

### 系列の塗りつぶし

ブラウザ、静的バンドル、native の JSON 設定では、系列に `"fill": "#11c6d277"` のような色文字列を指定すると、系列の線と Y の基準値の間を単色で塗りつぶします。
`"fillTo": 50` のように、データの Y 単位で系列ごとに有限の基準値を指定できます。既定値は 0 です。
`linear` は点間を直線で結び、`stepAfter` は区間の左の値、`stepBefore` は右の値を区間全体で保ちます。
色には線色と同じ形式を使えます。アルファ付きの色や `"transparent"` も指定できます。
省略時は塗りつぶしを行いません。色として解釈できない文字列や、明示的な `null`、JavaScript の `undefined` など、文字列以外の値は拒否します。

線が基準値をまたぐ場合は、基準値の上下それぞれで線との間を塗ります。
`undefined` のサンプルは飛ばし、`null` で区間を分けます。`spanGaps: true` の系列では `null` の前後もつなぎます。
幅のない区間は塗りません。塗りは XY の表示範囲でクリップされ、Y の自動範囲には影響しません。
線が表示範囲の上下に外れていても、線と基準値の間が表示範囲と重なれば塗りが見えます。
系列ごとに塗りを線の直前に描画し、系列の描画順を維持します。

### 破線の系列

折れ線・ステップ線の系列に `dash: [6, 4]` を指定すると、線6・空白4の破線になります
（長さはCSSピクセル、両方とも有限の正数で、有効な周期を持つ組み合わせ）。たとえばモノクロでも実測線と管理値を区別できます。
ピン留めしたuPlot本体の破線はバッキングピクセル単位ですが、ここではDPRに関係なく同じ見た目の間隔を保ちます。
破線の位置はひと続きの線に沿って進み、表示範囲で切り取られてもリセットされません。
`spanGaps` でつながない `null` では先頭から描き直します。
点・塗り・棒には適用しません。極端に細かいなど、描画量の上限を超える破線は実線で表示します。
画面外の線分が数値精度に対して極端に長い場合は、破線の位置に丸め誤差が出ることがあります。
MoonBit API は `Chart::new_with_options(..., line_dashes=[None, Some({ on: 6, off: 4 })])` です。

### 固定幅の棒グラフ

ブラウザ、静的バンドル、native の JSON 設定で使えます。まず棒だけの設定を示します。
TypeScript では、`loadRenderer()` が返すレンダラーの `prepare()` に、`series` に `BarSeriesOptions` を 1 要素だけ持つ `BarChartConfig` を渡せます。

```json
{"color":"#005adc","width":2,"pathStyle":"bars","barWidthX":1.25}
```

`barWidthX` は X 軸のデータ単位で指定する有限の正数です。棒は各 X を中心とし、左右に幅の半分ずつ広がります。
すべての X で左右の端が有限かつ中心と異なる必要があります。重複する X や、隣り合う棒の区間の重なりはエラーになります。端が接する区間は指定できます。
端のずれが隣接する浮動小数点数 1 個分で、中心間隔と指定幅の差が丸め誤差の範囲内なら、前の棒の右端を共通の境界にします。計算上の中心間隔が指定幅と等しいときも共通の境界を使います。補正量と中心間隔の誤差は指定幅の 2⁻¹⁸ 以下に制限し、実際の隙間は保持します。
塗りには `color` を使い、`fill` を指定するとその色を使います。`width` は正数で指定する必須項目で、棒の描画には使いません。

棒は Y=0 から値までを単色で塗り、XY の表示範囲でクリップします。中心が表示範囲外でも、範囲内にかかる部分は描画します。
`null`、`undefined`、0 の行は描画を省きます。積み上げ、グループ化、角丸、輪郭、自動幅の設定はありません。
X の自動範囲は最初と最後の X から幅の半分ずつ外に広げます。Y の自動範囲には、表示中の系列で X の表示範囲と正の幅で交わる棒の値と 0 を含めます。対象の棒がなければ `[0, 100]` です。
明示範囲と `preserveView` は通常どおり使えます。不正な設定やデータ更新は直前の状態を保持します。
ブラウザで棒グラフの `prepare()` が検証エラーになると、表示中のチャート、前回の準備済み設定、既存 Canvas の寸法と画素が保持されます。渡された新しい Canvas では、エラーまでに 2D コンテキストが取得されている場合があります。
設定内の `resize` は `prepare()` 時に設定の DPR でバッキング寸法の上限を検証し、`apply()` 時にも現在の DPR で検証します。
棒グラフでは孤立点や単一点の丸は描きません。`layout().paths` は常に `[[]]` です。`sampleAt()` などの読み取りでは元のサンプルを返します。

### 実績の棒と目標の折れ線

固定幅の棒 1 系列と、折れ線や階段線を 1 系列以上、同じ X・Y 軸に描画できます。棒は `series` のどの位置にも指定でき、系列は宣言順に重なります。次の例では、目標を示す赤い階段線の上に実績の青い棒を重ね、手前に緑の予測線を描きます。

```ts
import type { MixedBarChartConfig } from './renderer.js';

const series = [
  { color: '#dc3000', width: 3, pathStyle: 'stepAfter' },
  { color: '#1471da', width: 2, pathStyle: 'bars', barWidthX: 0.6 },
  { color: '#008000', width: 3, pathStyle: 'linear' },
] as const;
const axis = { title: '', size: 40, titleSize: 0, spacing: 50, fontSize: 12 };
const config: MixedBarChartConfig<typeof series> = {
  width: 400, height: 200, dpr: 1, xAxis: axis, yAxis: axis, series,
  operations: [
    { kind: 'data', x: [1, 2, 3, 4], series: [[8, 8, 10, 10], [4, 9, 12, 6], [3, 4, 5, 6]] },
    { kind: 'view', x: [0.5, 4.5], y: [0, 14] },
  ],
};
renderer.prepare(config, canvas);
renderer.create();
renderer.apply(0);
renderer.apply(1);
renderer.draw();
```

混在時の棒には `color`、`width`、`pathStyle: 'bars'`、`barWidthX` を指定します。`fill` を指定すると棒の塗り色を上書きできます。線系列の `pathStyle` は `linear`（既定）、`stepAfter`、`stepBefore` から選べます。複数の棒系列、グループ化、積み上げ、自動幅、別々の Y 軸には対応していません。

`alignSeries` で別々の時刻に採取した棒と折れ線をそろえられます。混在時は棒の値が `undefined` の行を棒の区間検証と端の計算から除外し、共有 X と折れ線のデータはそのまま使います。`null` と 0 は描画を省き、棒の区間は確保します。

Y の自動範囲には、表示中の棒で X の表示範囲にかかる値と 0、および表示中の折れ線が自動範囲に使う値を含めます。棒を非表示にすると折れ線の規則で X・Y の自動範囲を計算します。`layout().paths` では棒の位置が空配列になり、折れ線のパスは対応する系列の位置に入ります。

### 線系列のサンプル点

ブラウザ、静的バンドル、native の JSON 設定では、`linear`、`stepAfter`、`stepBefore` の系列に `"points": {"show": true}` または `"points": {"show": "auto"}` を指定できます。

```json
{"color":"#005adc77","width":0,"points":{"show":true,"size":12}}
```

`width: 0` はサンプルを結ぶ線だけを省きます。塗り、丸、表示範囲、パスの座標と元サンプルの読み取りには、通常の線系列と同じ設定が適用されます。
表示中の系列について、X と Y の両方が現在の表示範囲内にある有限の元サンプルに丸を描きます。範囲の端と値 0 を含みます。丸のうちプロットからはみ出す部分はクリップします。
丸には系列色を使います。`size` を省略した場合の半径は 3 CSS px で、バッキングストア上の最小半径は 1.5 px です。系列ごとに塗りと線の後で描き、重複や重なりのある丸はまとめて 1 回合成します。
`size` は有限の正の数で、CSS px 単位の直径を指定します。上限は 128 CSS px かつ DPR 適用後の 256 デバイス px です。直径は線幅やズームに依存しません。小さい直径はラスタライズで見えない場合があります。
`null`、`undefined`、補間位置には丸を描きません。`spanGaps` は線の接続にだけ作用します。
`show: "auto"` は、選んだ共通 X の端点間の距離をしきい値で割った値が、行間隔の数以上なら点を表示します。判定には Y が欠損した行も含みます。`points.space` には有限の非負数を CSS px 単位で指定できます。`+0` のときは端点の距離が正なら点を表示し、端点が一致すれば自動表示しません。IEEE 754 の `-0` は、固定 upstream と同じく自動表示しません。省略時のしきい値は、線幅を最低 1 CSS px として `3 + 2 × 線幅` を小数第 3 位に丸めた値の 2 倍です。線幅 1 CSS px 以下で 10 CSS px、2 CSS px で 14 CSS px になります。ズームやリサイズで再判定します。`points.size` はしきい値に影響しません。端点の距離は、固定 upstream と同じく DPR 適用後に半デバイスピクセルへ丸めた描画領域から求めるため、判定の境界では DPR によって表示が変わることがあります。
狭い表示範囲では、固定 upstream と同じ端点選択により、範囲外の隣接行が判定に入ることがあります。この場合も丸を描くのは中心が表示範囲内にある行です。固定 upstream は線幅から求めた値を小数第 3 位まで丸めるため、端数を含む線幅では判定の境界が異なる場合があります。
全点表示を有効にすると、その系列の `showIsolatedPoints` による丸は全点表示に含まれます。共通 X が 1 行の場合は、`show: true` と `size` の両方を指定するとその直径を使い、それ以外は従来の単一点描画を使います。

`points` の `show` は真偽値または `"auto"` を取り、既定値は `false` です。真偽値を指定しても `space` の検証は行います。明示的な `null`、`undefined`、配列、フィールドの型や範囲の違反、未知のフィールドはエラーです。ブラウザの `prepare()` が拒否した場合は、表示中のチャートと前回の準備済み設定を保持します。混在チャートでは線系列だけが `points` に対応します。単独の棒系列では旧来の `points` メタデータは無視され、`points.size` と `points.space` はエラーになります。
MoonBit では `chart.set_series_points(index, true)` で従来の直径、`chart.set_series_points_with_size(index, true, 12)` で指定した直径を使います。自動判定は `chart.set_series_points_mode(index, ByDensity)` で指定でき、`size=12` を添えると直径も指定できます。`chart.set_series_points_mode_with_space(index, ByDensity, 10.25, size=12)` でしきい値も指定できます。`set_series_points_mode` で再設定すると線幅に基づくしきい値に戻ります。無効な指定で `false` が返った場合はそれまでの点設定を保持します。

### ブラウザと native の孤立点

ブラウザ、静的バンドル、native の JSON 設定では、系列に `"showIsolatedPoints": true` を指定すると、孤立点を系列色の丸で表示します。
省略時は `false` です。
指定する値は真偽値に限り、ブラウザと native のどちらもそれ以外の値を拒否します。
たとえば、次の系列設定で有効になります。

```json
{"color":"#005adc","width":2,"showIsolatedPoints":true}
```

共通 X に 2 行以上あり、系列が表示中で、`spanGaps` が無効な場合に適用します。
系列全体を `null` で区切り、`undefined` を飛ばします。
残った区間に有限値がちょうど 1 個あり、少なくとも片側が `null` に接していれば、その値が**孤立点**です。
`[0, null]`、`[null, 0, null]`、`[0, null, 1]` では数値の位置に丸が付きます。
`[0, undefined, 1]` は折れ線になり、`[undefined, 0]` には丸が付きません。

孤立点はズームやクリップ前のデータで判定します。
丸の中心が現在の X と Y の範囲内にあれば、範囲の端も含めて描画し、丸が範囲からはみ出す部分はクリップします。
半径は 3 CSS px、バッキングストア上で最低 1.5 px です。
共通 X が 1 行だけの場合は、設定にかかわらず従来どおり表示範囲内の有限値を丸で描画します。

固定 upstream の [`demos/points.js`（2cf3fca2）](https://github.com/leeoniya/uPlot/blob/2cf3fca2d05ae2336f7a8a669a803db518b25690/demos/points.js) は、表示範囲内で丸めたギャップ境界から点を選びます。
Verify では、両側を `null` で囲んだ点の選択と中心位置を固定版で確認します。
この実装は系列全体の行を使うため、固定 upstream のフィルターが選ばない末尾ギャップだけの例（`[3, null]`）でも点を描画します。

### X 表示区間をまたぐ線分からの Y 自動範囲

ブラウザと native のチャート設定で `"autoYFromCrossingSegments": true` を指定すると、X 表示区間をまたぐ線分から Y の自動範囲を求められます。
設定値は真偽値で、省略時は `false` です。
区間の両端を含め、表示中のいずれかの系列に有限の Y 値が 1 個でもあれば、従来どおり区間内の値だけで自動範囲を求めます。

区間内に有限値がないときは、左端より手前の点から右端より先の点へつながる線分を対象にします。
接続の判定では `undefined` を飛ばし、`null` では系列の `spanGaps` が有効な場合に限り前後をつなぎます。
範囲計算には元のサンプル値を使います。直線は両端の Y、`stepAfter` は左端の Y、`stepBefore` は右端の Y を採用します。
区間の境界で補間した値は範囲計算の対象外です。

採用した値は既存の `padded` または `tickAware` に渡します。
たとえば、X が `[0, 100]`、Y が `[1000, 2000]` の直線を X の `[25, 75]` にズームすると、`padded` では Y が `[900, 2100]` になります。
設定が無効か対象の線分がなければ、区間内に値がないときの自動範囲は `[0, 100]` です。
明示的な Y 範囲が優先されます。

固定 upstream は `closestIdx` で範囲計算の対象行を選ぶため、選ばれる値が一致するケースで比較できます。
たとえば同じ直線を X の `[10, 20]` にズームすると、固定 upstream の `padded` 比較設定は左側の点だけを使い、Y は `[0, 2000]` になります。

### 重なる X 軸ラベルの非表示

ブラウザ（JS・WasmGC）の `ChartConfig` と native の JSON 設定では、トップレベルに `"hideOverlappingXLabels": true` を指定できます。
設定値は真偽値で、省略時は `false` です。

既存の端ラベルの配置を決めた後、X 軸の目盛を左から右へ順にたどります。
キャンバス内に見える最初のラベルを描画し、以後は直前に描画したラベルの右端から 1 バッキングピクセル以上の空きがあるラベルを描画します。
判定には、キャンバス内で描画用マスクのアルファ値が 0 より大きい最初と最後の列を使います。該当する列がないラベルは間隔に影響しません。
この順序では右端のラベルも省略される場合があります。
目盛とグリッド線、Y 軸ラベルは従来どおりです。`layout().x_ticks` は文字を省略した目盛も返します。

### X 軸の UTC 時刻ラベル

ブラウザ（JS・WasmGC）の `ChartConfig` と native の JSON 設定では、トップレベルの `"xLabelFormat": "utcUnixSeconds"` で、Unix 秒の X 目盛を UTC の `HH:mm:ss` で表示できます。
`"numeric"` または省略時は従来の数値表示です。

表示中の X 範囲の幅が 86,400 秒未満で、生成済みの X 目盛がすべて安全な整数（絶対値が 9,007,199,254,740,991 以下）の場合に時刻表示を使います。
範囲の端が小数でも、目盛が整数なら時刻表示になります。
この時刻のみの書式では、範囲の幅が 86,400 秒以上、または小数や安全整数の範囲外の目盛が一つでもある場合は、X 軸全体を従来の数値書式で表示します。

UTC の深夜では `23:59:59` から `00:00:00` に進みます。日付を含めたい場合は `"xLabelFormat": "utcUnixSecondsDateTime"` を使うと、UTC の `YYYY-MM-DD HH:mm:ss` で表示できます。
この書式には表示範囲の日数制限はありません。すべての目盛が整数の Unix 秒で、UTC の年が 0000〜9999 の範囲（グレゴリオ暦）にある場合に適用し、それ以外は X 軸全体を数値表示に戻します。小数秒を切り捨てて時刻表示することはありません。
日付付きラベルは長いため、小さなグラフでは `hideOverlappingXLabels: true` が役立ちます。
`hideOverlappingXLabels` を有効にすると、整形後のラベルで重なりを判定します。書式の指定だけでは目盛値と配置は変わりません。

### X 軸の UTC 分・時間目盛

Unix 秒の X 軸を UTC の正分・正時に揃えるには、ブラウザと native の JSON 設定で `"utcTimeTicks": true` を指定します。MoonBit では `Chart::new_with_options(..., utc_time_ticks=true)` を使います。既定値は `false` です。

表示範囲とプロットの CSS ピクセル幅から、`xAxis.spacing` 以上の間隔を確保できる最小の刻みを選びます。
候補は 1、5、10、15、30 分と、1、2、3、4、6、8、12 時間です。
UTC の深夜に揃う整数の Unix 秒に目盛とグリッド線を置き、同じ目盛値を `HH:mm:ss` で表示します。
`xLabelFormat: "utcUnixSecondsDateTime"` を併用すると日付付きになります。

表示範囲の幅が 60 秒以上 86,400 秒未満で、範囲全体が UTC 年 0000〜9999 に収まる場合に適用します。
範囲外や、幅と間隔の条件を満たす刻みがない場合は、従来の数値目盛と指定された `xLabelFormat` に戻ります。

たとえば X 範囲が `[0, 280.1]`、間隔が 60 CSS px、プロット幅が 280.1 CSS px のときは、`[0, 60, 120, 180, 240]` に UTC 目盛を置きます。
プロット幅がその直下の表現可能な値なら、数値目盛 `[0, 100, 200]` に戻ります。
固定版の upstream uPlot は両方の幅で 5 分刻みを選ぶため、この範囲では `0` の時刻目盛だけを表示します。

### スパークライン向けの軸の非表示

ブラウザと Native の JSON 設定では `xAxis.show: false` / `yAxis.show: false`、
MoonBit では `Chart::new_with_options(..., x_axis_visible=false, y_axis_visible=false)` で軸を個別に隠せます。
隠した軸はタイトル・ラベル・目盛線・グリッドを描かず、軸に割いていた領域もグラフに戻します。外側の余白は各辺 12 CSS px 残ります。
省略または `true` なら従来どおり表示します。範囲の計算・座標変換・データ参照は非表示でも使えます。

### Y 軸の上下反転

正の深度を下向きに表示するには、ブラウザのチャート設定で `reverseY: true`、MoonBit では
`Chart::new_with_options(..., reverse_y=true)` を使います。既定は従来どおり上向きです。
軸を反転してもデータ値、目盛値、範囲は変わりません。`setView()` の Y 範囲は引き続き `[min, max]` の昇順で指定します。
線・ステップ・点・塗りと棒のゼロ基準は、すべて同じ Y 軸に従います。

### ブラウザのデータ差し替え

JS と WasmGC の両方で、`create()` 後に `renderer.setData(x, series)` を呼べます。
共通の `x` は有限の数値を昇順で並べた配列です。同じ X を複数回指定できます。
`series` は設定と同じ系列数の配列で、各系列に `x` と同じ数のサンプルを入れます。
サンプルは有限の数値（`0` を含む）、線を分割する `null`、点を飛ばす明示的な `undefined` のいずれかです。
配列の各要素は自身のデータプロパティとして指定してください。疎配列の穴、継承した要素、アクセサーは無効です。
ブラウザの `setData()` では、`x` と各系列に `Float64Array` や `Float32Array` などの数値 TypedArray も渡せます。
`subarray()` で切り出した範囲をそのまま渡せます。TypedArray の列は有限の数値のみで、欠損を含む列には通常の配列を使ってください。
`series` 自体は通常の配列です。BigInt の TypedArray や `DataView` は受け付けません。
空にするには `x` と全系列に、空配列または空の数値 TypedArray を渡します。

表示範囲を指定したままデータを差し替えるには、`renderer.setData(x, series, { preserveView: true })` を使います。
明示範囲を指定した軸はその範囲を維持します。自動範囲の X は新しい X 全体から、自動範囲の Y は X の表示範囲内にある表示中の系列の数値から再計算します。
空データの自動 X と、表示範囲に数値がない場合の自動 Y には、従来どおり 0〜100 が適用されます。

第 3 引数は省略、`undefined`、または配列以外のオブジェクトを指定できます。
オブジェクト自身の `preserveView` がない場合、またはその値が `false` の場合は、省略時と同じく両軸が自動範囲に戻ります。
継承されたプロパティと他のキーは無視します。`preserveView` は真偽値のデータプロパティとして指定し、アクセサーや真偽値以外の値は無効です。
無効なオプションはサンプル配列を読み取る前に `false` を返します。

`true` が返ると、渡したデータのコピーを保持します。
Canvas の CSS 寸法、バッキング寸法、DPR は維持され、最新データは明示的な `draw()` で表示されます。
無効な入力やレイアウトの計算失敗では `false` を返し、直前のデータ、レイアウト、画素を保持します。

```js
if (renderer.setData([0, 1, 2, 3, 4], [[0, undefined, 3, null, 4]], { preserveView: true })) {
  renderer.draw();
}
```

### ブラウザの系列表示

JS と WasmGC の `renderer.setSeriesVisible(index, visible)` は、0 始まりの系列番号とプリミティブな真偽値を受け取り、変更を反映した場合に `true` を返します。
数値の整数を系列番号に指定してください。文字列などからの型変換は行いません。
`create()` 前、範囲外の番号、無効な引数、現在と同じ表示状態、レイアウトの計算失敗では `false` を返し、直前の状態を保ちます。
無効な引数と変更のない呼び出しではレイアウトや描画バッファを確保しません。
Canvas の寸法・DPR と画素はそのままで、変更後の描画には `draw()` を呼びます。

非表示の系列は `layout().paths` の同じ位置に空配列を持ちます。`sampleAt` は非表示の系列も含めて元の順序で値を返し、`nearestXSample` の検索対象は共通 X のままです。
X と明示 Y は保持され、自動 Y は現在の X 表示範囲内にある表示中の系列の数値だけで再計算されます。
対象の数値がなければ、全系列を非表示にした場合も含めて自動 Y は 0〜100 になります。
データ差し替え、サイズ・表示範囲の変更、`apply()` は系列の表示状態を引き継ぎます。`create()` で新しいチャートを作成すると全系列が表示されます。

スマートフォンではメインデモの描画領域をタップすると、近くの行の値を表示して選択を保てます。前後のサンプルボタンで、その行から移動できます。
軸をタップしたり、指でスクロールしたりしても選択は変わりません。

### 系列ごとの最近傍サンプル

JS と WasmGC の `renderer.nearestSeriesSample(seriesIndex, positionCss, maxDistanceCss)` は、指定した系列（0 始まり）の
実測値を `[行番号, x, y]` で返します。 `positionCss` はプロット左端からの CSS px で、`xValToPos()` と同じ単位です。
現在の X 表示範囲（両端を含む）にある数値だけを対象に、指定範囲内（距離の上限を含む）で水平距離が最小の値を選びます。
同距離や同じ画面位置では最も小さい有効な行番号を選びます。 `null` と `undefined` は飛ばし、0 は有効です。補間は行いません。
Y の表示範囲や系列の表示・非表示は検索に影響しません。無効な引数、描画領域外の座標、該当なしの場合は `null` です。

たとえば `renderer.nearestSeriesSample(1, renderer.xValToPos(20), 18)` で、第2系列の表示範囲内にある実測値だけを 18 CSS px 以内で探せます。
初回だけ指定系列のデータを調べ、後続の検索は索引で絞り込みます。索引はデータ差し替えの成功時に破棄します。
`sampleAt()` や `nearestXSample()` の挙動、描画結果には影響しません。

### ブラウザのサイズ変更

JS と WasmGC の両方で、`create()` 後に `renderer.setSize(width, height, dpr?)` を呼べます。
幅と高さには、コンストラクターと同じく小数を含む有限の正の CSS px を指定します。
DPR には有限の正の数値を指定します。省略または `undefined` の場合は、現在の DPR を使います。
Canvas のバッキング寸法は CSS 寸法に DPR を掛けて丸めます。
ブラウザ版の現在の上限は、丸めた幅・高さそれぞれ 32,768 px です。
DPR を掛けた幅と高さの積は、丸める前と後の両方で 16,777,216 px 以下に収めます。
この上限を超えると、`prepare()` とスクリプトの `resize` 操作を実行する `apply()` は `RangeError` を送出します。
CSS 寸法か DPR の変更に成功すると `true` を返し、データ、系列の表示状態、各軸の明示範囲を保持したまま、描画領域、自動範囲、目盛を再計算します。
丸めたバッキング寸法が同じ場合も、CSS 寸法か DPR が変われば反映します。Canvas は寸法の代入でクリアされ、表示には `draw()` を呼びます。
`create()` 前、Canvas への反映が完了した CSS 寸法と DPR を再指定した場合、引数が無効な場合、バッファ確保やレイアウトの失敗では `false` を返します。この場合はレンダラーの状態と Canvas の寸法・画素を保持します。
借用した Canvas の寸法 setter が例外を投げる場合、例外は呼び出し元に伝わり、ホストで実行済みの代入が残ることがあります。コアのサイズと DPR、描画バッファは反映済みの新しい値を使います。
setter を復旧した後、同じ寸法と DPR を再指定すると Canvas に反映できます。
スクリプトの `resize` も現在の DPR を使います。`prepare()` が成功すると、次の `create()` で新しいチャートを作るまでサイズ変更や描画は無効です。`create()` は最後に `prepare()` で指定した寸法と DPR を使います。

レスポンシブ表示では、Canvas の寸法から独立した親要素を監視します。
[同梱サンプル](demo/responsive.html)では、親要素の幅をページのレイアウトで、高さを CSS で指定しています。
親要素の寸法に加えて、別の画素密度の画面へ移動した際などの DPR 変更も監視します。DPR だけ変わる場合は CSS の寸法を維持し、描画解像度だけを更新します。

```js
const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
  if (width > 0 && height > 0 && renderer.setSize(width, height, devicePixelRatio)) renderer.draw();
});
observer.observe(host);
// コンポーネントのアンマウント時に呼びます。
function unmount() {
  observer.disconnect();
  renderer.destroy();
}
```

### 描画領域の取得

JS と WasmGC の `renderer.plotBox()` は、現在の描画領域を `{ left, top, width, height }` で返します。
原点は Canvas の左上で、4 値の単位はバッキングストアの px です。小数も保持します。
`create()` 前、再度 `prepare()` に成功してから次の `create()` までの間、および `destroy()` 後は `null` を返します。
戻り値を書き換えてもチャートには影響しません。
目盛、点、系列の数にかかわらず 4 値だけを取得し、Canvas や DOM への書き込みは行いません。

次の例では、Canvas の表示寸法に合わせてバッキング px をビューポート上の CSS px に変換します。

```js
const plot = renderer.plotBox();
if (plot) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = rect.width / canvas.width;
  const scaleY = rect.height / canvas.height;
  const overlayRect = {
    left: rect.left + plot.left * scaleX,
    top: rect.top + plot.top * scaleY,
    width: plot.width * scaleX,
    height: plot.height * scaleY,
  };
  // overlayRect をビューポート基準のオーバーレイ配置に使います。
}
```

### 表示範囲の取得

JS と WasmGC の `renderer.viewRanges()` は、現在のレイアウトで確定した X・Y の範囲を `{ x_range: { min, max }, y_range: { min, max } }` で返します。
明示指定や自動計算の結果は受理された操作の直後から取得でき、次の `draw()` を待つ必要はありません。
値はデータの単位です。バッキングストア上の描画領域には `plotBox()`、プロット内の X 方向の CSS px への変換には `xValToPos()` を使います。
`range(options)` は引数から範囲を計算する別のヘルパーです。
`create()` 前、再度 `prepare()` に成功してから次の `create()` までの間、および `destroy()` 後は `null` を返します。
毎回新しいオブジェクトを返し、戻り値を書き換えてもチャートには影響しません。
取得するのは 4 値だけで、Canvas への描画は行いません。

### ブラウザレンダラーの破棄

JS と WasmGC の `renderer.destroy()` は、レンダラーが保持する Canvas、描画コンテキスト、描画バッファ、設定、チャート、フォント、描画バックエンドへの参照を解放します。
`prepare()` や `create()` の前、操作が失敗した後にも呼べます。繰り返し呼んでも結果は同じです。
Canvas の画素・寸法・スタイルには触れません。DOM からの取り外しや再利用、監視やイベントリスナーの解除はホスト側で行います。
入力の評価や Canvas のラッパーが同期的に破棄した場合、レンダラーは以降の状態反映や Canvas への書き込みを中止します。呼び出し済みのホスト側コードの処理は、そのコードが管理します。

破棄後の `prepare()`、`create()`、`apply()`、`draw()` は何もせず `undefined` を返します。
`setSize()`、`setData()`、`setView()`、`setXRange()`、`resetXRange()`、`setSeriesVisible()` は `false` を返します。
`layout()`、`plotBox()`、`viewRanges()`、`xValToPos()`、`nearestXSample()`、`nearestSeriesSample()`、`sampleAt()`、`range()` は `null` を返します。チャートの状態を使わない `range()` にも同じ規則が適用されます。
再描画するには `loadRenderer()` で新しいインスタンスを作成してください。同じ Canvas を渡せます。

## MoonBit API

`Chart::new` に CSS サイズ、DPR、X・Y 軸、系列の色と線幅、フォントのバイト列を渡します。`Chart::set_data` は昇順の共通 X と各系列の `Sample` を受け取り、両軸を自動範囲へ戻します。`Null` は線を分割し、`Undefined` は点を飛ばします。
`Chart::set_data_preserving_view` は、各軸に指定した明示範囲を維持し、自動範囲を新しいデータから再計算します。
`Chart::view_ranges()` は、現在のレイアウトの `x_range` と `y_range` を `ViewRanges` として返します。
`Chart::nearest_series_sample(index, position_css, max_distance_css)` はブラウザ版と同じ規則で実測値を返します。
`chart.set_grid_visibility(x=false, y=true)` は、次の描画から縦のグリッド線を隠し、横のグリッド線を表示します。生成直後は両方とも表示します。
`chart.set_border_visibility(x=true, y=false)` は、次の描画から下辺の境界線だけを表示します。生成直後は両方とも非表示です。
`chart.set_tick_visibility(x=false, y=true)` は、次の描画から X 軸の短い目盛線を隠して X 軸のラベルを描画領域に近づけ、Y 軸の目盛線を表示します。生成直後は両方とも表示します。
`chart.set_tick_sizes(x=2.5, y=8)` は、次の描画から各軸の目盛線の長さを CSS px で指定します。省略した引数は 5 になり、無効な値を渡すと両軸の設定を保持して `false` を返します。

`Chart::new_with_options` には同じ引数に加え、`y_auto_range`、`span_gaps`、`path_styles`、`show_isolated_points`、`auto_y_from_crossing_segments`、`hide_overlapping_x_labels`、`x_label_format`、`utc_time_ticks`、`fills` を指定できます。

- `y_auto_range=YAutoRange::Padded` が既定です。固定 upstream の `rangeNum(min, max, 0.1, true)` を使います。
- `y_auto_range=YAutoRange::TickAware` は、描画領域の CSS 高と基準間隔 50 CSS px を使い、固定 upstream の `rangeY` で Y の上下限と目盛を同時に決めます。
- `span_gaps=[true, false]` は、2 系列のうち先頭の系列だけで `Null` の前後の数値を結びます。空配列は全系列で `false` です。空でない配列は系列数と長さをそろえます。
- `path_styles` には系列ごとに `PathStyle::Linear`、`PathStyle::StepAfter`、`PathStyle::StepBefore` を指定できます。`StepAfter` は次のサンプルの X で、`StepBefore` は前のサンプルの X で値を切り替えます。空配列は全系列で `Linear` です。空でない配列の長さが系列数と異なる場合は `InvalidSeries` になります。
- `fills` には系列ごとの `Color?` を並べます。空配列または各スロットの `None` は塗りなしです。空でない配列の長さが系列数と異なる場合は `InvalidSeries` になります。
- `show_isolated_points=[true, false]` は先頭の系列で孤立点を描画します。空配列は全系列で `false` です。空でない配列の長さが系列数と異なる場合は `InvalidSeries` になります。
- `auto_y_from_crossing_segments=true` は、[X 表示区間をまたぐ線分からの Y 自動範囲](#x-表示区間をまたぐ線分からの-y-自動範囲)を有効にします。既定値は `false` です。
- `hide_overlapping_x_labels=true` は、[重なる X 軸ラベルの非表示](#重なる-x-軸ラベルの非表示)を有効にします。既定値は `false` です。
- `x_label_format` の `XLabelFormat::UtcUnixSeconds` と `XLabelFormat::UtcUnixSecondsDateTime` は、[X 軸の UTC 時刻ラベル](#x-軸の-utc-時刻ラベル)を有効にします。既定値は `XLabelFormat::Numeric` です。

`Chart::enable_bars(width)` は、単一系列のチャートを[固定幅の棒グラフ](#固定幅の棒グラフ)に切り替えます。既にデータがあれば、現在の表示範囲の指定でレイアウトを計算し直します。
2 つの線系列のうち 1 系列を棒に切り替えるには `Chart::enable_series_bars(index, width)` を使います。系列番号は 0 始まりで、幅の単位は X のデータ単位です。棒に切り替える系列のパスは `Linear`（既定）とし、もう一方の系列には `StepAfter` や `StepBefore` も指定できます。

`Chart::set_series_fill_to(index, baseline)` は、折れ線・階段線の塗りの基準値を変更します。既定値は 0 です。
棒系列に対して呼び出した場合、系列番号が範囲外の場合、基準値が有限でない場合は、チャートの状態を変更せずに `InvalidSeries` を送出します。
基準値を設定した折れ線を `Chart::enable_bars(width)` で切り替えると、棒は Y = 0 を起点に描画されます。

`Chart::set_view` の `Auto` と `Explicit` は軸ごとに指定できます。
Y の自動範囲には、X の表示区間内にある表示中の系列の数値を使います。
区間内の数値も、設定で有効にした線分から採用できる値もなければ `[0, 100]` を使います。
この空の自動範囲と明示範囲の目盛には、Y 軸の `spacing` を使います。
チャートの生成時に指定したオプションは、データ更新やズーム後も有効です。
不正なデータや範囲を渡した更新はエラーになり、直前のチャートを保持します。
`TickAware` で目盛を構成できない数値範囲は `InvalidRange`、目盛の区間数が 100,000 を超える場合は `InvalidAxis` になります。

`Chart::set_series_visible(index, visible)` は 0 始まりの `Int32` と `Bool` を受け取り、状態が変われば `true` を返します。
範囲外、変更なし、またはレイアウトを計算できない場合は `false` を返し、直前の状態を保ちます。範囲外または変更なしの場合は新しいレイアウトを確保しません。
描画は `Chart::draw` で行います。系列の表示状態はデータ、サイズ、表示範囲を更新しても維持され、新しいチャートでは全系列が表示されます。

`Chart::set_size(width, height)` は現在の DPR を使い、CSS px でサイズを変更します。
`Chart::set_size_with_dpr(width, height, dpr)` は CSS サイズと DPR を同時に変更します。次に `Chart::set_size` を呼ぶと、更新後の DPR が使われます。
どちらもデータと各軸に指定した `Auto` または `Explicit` を引き継ぎます。
新しい描画領域に合わせて目盛と折れ線を更新します。
サイズの検証にはコンストラクターと同じ制約を使い、サイズやレイアウトのエラーが起きた場合は直前の描画を保持します。
サイズ変更後は `Chart::draw` が新しい寸法の Canvas を返します。

`Chart::val_to_pos` と `Chart::pos_to_val` は、現在の表示範囲を使って `ScaleAxis::X` または `ScaleAxis::Y` の値と座標を相互に変換します。
既定では描画領域の左上を原点とする CSS px を使い、`canvas=true` では Canvas の左上を原点とする実ピクセルを使います。
小数 DPR でも、Canvas 座標との変換には `Chart::layout` が返す描画領域の位置と寸法を使います。
Y 座標は画面下向きに増え、表示範囲外の値や座標は外挿します。

`Chart::nearest_x_sample(position_css)` は描画領域の左端からの CSS px を受け取り、現在の X 表示範囲内で画面上の X 距離が最小となる共通 X のインデックスと値を返します。
描画領域の左右端と X 表示範囲の両端を含みます。
CSS 座標が一致する場合や、異なる CSS 座標までの距離が等しい場合は、対象となる最小のインデックスを選びます。
座標が非有限または描画領域外の場合と、表示範囲にサンプルがない場合は `None` を返します。
系列が `Null` や `Undefined` の点も選択対象です。
検索は二分探索で行い、計算量は O(log n) です。

`Chart::sample_at(index)` は、0 始まりのデータ行番号から `Some((x, samples))` を返します。
`samples` は系列の設定順に並ぶ新しい `Array[Sample]` です。
現在の表示範囲にかかわらず、受理したデータの値を `Value`、`Null`、`Undefined` のまま返します。
負の番号、範囲外の番号、空のデータには `None` を返します。

デモでは描画領域にポインターを置くと、選択された行の X と Measured・Reference の両系列の値を表示します。
欠損は `gap (null)` と `gap (undefined)` で区別し、その行の値を表示します。
最初の操作では、Next sample が表示範囲の先頭、Previous sample が末尾を選びます。
以降は表示範囲内を入力順に移動し、欠損や同じ X の点も一つずつ選びます。端に達するとその方向のボタンは無効になります。
ボタンで選んだ値は、ポインターが描画領域を離れると再表示されます。データ更新時と、X 表示範囲の変更で選択点が範囲外に出たときは、選択と読み上げ用のテキストを消去します。選択点が範囲内なら、選択を保持します。

`Chart::layout` は範囲、実ピクセル単位の描画領域・目盛位置、クリップ済みの折れ線を返します。`Chart::draw` は白背景の `Canvas` を返します。native ではそのまま `Canvas::to_png()` を呼び出せます。型と引数の一覧は [pkg.generated.mbti](pkg.generated.mbti) にあります。

## ブラウザのサンプル取得と X 表示範囲

JS と WasmGC の `loadRenderer()` が返すインスタンスでは、`xPosToVal(positionCss)` で描画領域の左端からの CSS ピクセル距離を、現在の X 軸の値に変換できます。
データ点の間も線形に変換し、描画領域の外では外挿します。例えば、X の表示範囲が 10〜30 なら、描画領域の中央は 20 です。
ブラウザ上の絶対座標やデバイスピクセルではなく、描画領域内の相対位置を渡します。再描画は行いません。
チャートが未生成か破棄済みの場合、または引数や計算結果が有限な数値でない場合は `null` を返します。

`loadRenderer()` の `yValToPos(value)` と `yPosToVal(positionCss)` は、現在の Y 軸の値と、描画領域の上端から下向きに測った CSS ピクセル位置を相互に変換します。
`reverseY: true` では最小値が上端になります。範囲外は線形に外挿し、再描画は行いません。チャートが存在しない場合や引数・結果が有限な数値でない場合は `null` を返します。

JS と WasmGC の `loadRenderer` が返すインスタンスの `sampleAt(index)` は、新しい `[x, values]` を返します。
`values` の各要素は系列の設定順で、数値、`null`、または JavaScript の `undefined` です。
入力設定で `Undefined` を指定するときは `{ kind: 'undefined' }` を使います。
チャートが未生成、空、または行番号が無効な場合は `null` を返します。行番号は 0 以上かつ符号付き 32 ビット整数の範囲内にある JavaScript の数値を受け付けます。
現在の表示範囲にかかわらず取得でき、Canvas は再描画されません。

JS と WasmGC の `loadRenderer` が返すインスタンスでは、`create()` 後に `renderer.setView(x, y)` で両軸の表示範囲を一度に指定できます。
各軸に `[min, max]` または自動範囲を表す `null` を指定します。X を明示して Y を自動にする場合など、軸ごとに指定できます。
範囲には通常の JavaScript 配列を使い、有限の数値を厳密な昇順で 2 個指定します。幅も有限である必要があります。疎配列、アクセサー、`undefined`、引数の省略は無効です。
自動 X は共通 X 全体を使い、自動 Y は X の表示範囲内にある表示中の系列の数値を使います。範囲内に数値がなければ自動 Y は 0〜100 です。
`true` が返ると、新しい範囲は `layout()` と座標検索にすぐ反映され、Canvas の画素は次の `draw()` で更新されます。
無効な入力やレイアウトの計算失敗では `false` が返り、両軸の範囲、レイアウト、Canvas の寸法と画素、検索結果が保たれます。

`setXRange(min, max)` で X の範囲を指定し、`resetXRange()` で自動範囲に戻せます。
どちらも Y を自動に設定し、受理すると `true` を返します。新しい範囲は `layout()` と座標検索にすぐ反映され、Canvas には次の `draw()` で反映されます。
有限の数値でない端点、幅が正でない範囲、幅のオーバーフロー、レイアウトを作れない範囲では `false` を返し、それまでのデータと表示を保持します。範囲内にサンプルがない場合も、有効な X 範囲は指定できます。

デモでは Minimum X と Maximum X を入力し、Apply X range または入力欄で Enter を押します。入力に問題があればフォーム内に理由が表示されます。
プロット内でマウスの左ボタンを押し、横に 5 CSS ピクセル以上ドラッグして離すと、選んだ X 範囲にズームします。
ドラッグ中は選択範囲だけを重ねて表示し、プロットの外に出た端点は左右の端に揃えます。Esc でキャンセルできます。
確定した範囲は入力欄にも反映されます。キーボードやタッチでは X range フォームを使えます。
Reset X range と Update data は X を自動範囲に戻し、入力欄を空にします。描画ターゲットの切り替え時は、適用済みの範囲を引き継ぎ、入力欄も適用済みの状態に戻ります。

## upstream との互換範囲

固定 upstream との比較では、DPR 1 と 2 で、データ更新、ズーム、明示 Y への切り替え、自動 Y への復帰を確認します。
ブラウザ API で指定した X の範囲と自動範囲へのリセットは、固定 upstream の `setScale('x', …)` と比較します。比較する Y は、両者が同じデータ点を対象にする範囲に限ります。
`setView` でサンプル間を表示したときの両軸と線分の位置を固定 upstream と比較します。DPR 1、2、1.25 で、同じ範囲を設定済みの操作で適用したときと画素が一致することも確認します。
データ差し替え後の明示範囲の保持は、表示区間に対応するインデックスが同じケースで固定 upstream の `setData(next, false)` と比較します。
自動 Y の再計算を比較するときは、固定 upstream に明示 X と自動 Y を再指定し、両者で表示対象の点を揃えます。
デモのマウスドラッグで確定した X の端点は、プロット内の位置の割合を揃えて固定 upstream の横ドラッグと比較します。
明示的に X・Y をズームした状態と、`TickAware` で Y を自動設定した状態でのサイズ変更を `uPlot.setSize` と比較します。
固定 upstream と MoonBit はどちらもサイズ変更時に明示範囲を保持し、`TickAware` の自動 Y 範囲を新しい描画領域の高さに合わせて計算します。
共通 X の検索は、線形 X 軸の描画領域内で、表示範囲内の一意のサンプルが最近傍になる場合に、固定 upstream の `posToIdx` と比較します。
2 系列のサンプル取得は、その条件で選んだインデックスと、固定 upstream の `data` にある各系列の値を比較します。
upstream の `posToIdx` は内部のインデックス範囲で検索し、プロット外の座標でも端のインデックスを返すことがあります。
共通 X が `[0, 2, 4, 6, 8]` のとき、ズーム範囲 `[0.25, 7.75]` の両端では、どちらも表示範囲内の X `2` と `6` を選びます。
範囲 `[4.25, 5.75]` にはサンプルがなく、upstream は両端で範囲外の X `4` と `6` を選び、MoonBit は `None` を返します。
重複する X では、先頭が選ばれない場合もあります。
MoonBit は表示範囲内のサンプルに限定し、プロット外では `None`、重複した X では対象となる先頭のインデックスを返します。
直線と両方向の階段線を含むチャートでは、初回描画、欠損をまたぐ階段線、データ更新、X・Y のズームを比較します。
狭い X 範囲では区間内の数値だけを Y の計算対象とするため、upstream が範囲外の最近傍点を含めた場合に差が出ます。
複数点を含むデータで幅が `1e-16` 未満の明示範囲は、upstream では無視されます。
MoonBit では両端と幅が有限で、幅が正なら扱えます。
画像比較では upstream の `pxAlign` を `0` に設定します。
フォントの字形ラスタライズと線のアンチエイリアスには Chromium との差があります。
upstream は DPR に応じて高密度な点を間引きます。MoonBit はすべての点を折れ線の計算に使います。

固定 SHA、取得元、ハッシュ、Chromium の版は [manifests/oracle.json](manifests/oracle.json) を参照してください。upstream の MIT 表示は [vendor/uplot/LICENSE](vendor/uplot/LICENSE)、Cousine の OFL は [vendor/cousine/OFL.txt](vendor/cousine/OFL.txt) にあります。
