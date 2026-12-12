import { alignSeries, fontUrl, loadFont, loadRenderer } from '../dist/browser/renderer.js';
import type { BarChartConfig, BarRenderer, BarSeriesOptions, ChartConfig, Layout, MixedBarChartConfig, MixedBarRenderer, Renderer, RenderTarget, SeriesOptions, ViewRanges } from '../dist/browser/renderer.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type MethodReturns<Keys extends keyof Renderer> = { [K in Keys]: ReturnType<Renderer[K]> }[Keys];

type ValueExports = Assert<Equal<
  keyof typeof import('../dist/browser/renderer.js'),
  'alignSeries' | 'fontUrl' | 'loadFont' | 'loadRenderer'
>>;
type VoidMethod = 'destroy' | 'prepare' | 'create' | 'apply' | 'draw';
type BooleanMethod = 'setData' | 'setSize' | 'setSeriesVisible' | 'setView' | 'setXRange' | 'resetXRange';
type Readout = {
  layout: Layout | null;
  plotBox: { left: number; top: number; width: number; height: number } | null;
  viewRanges: { x_range: { min: number; max: number }; y_range: { min: number; max: number } } | null;
  xValToPos: number | null;
  nearestXSample: [number, number] | null;
  nearestSeriesSample: [number, number, number] | null;
  sampleAt: [number, (number | null | undefined)[]] | null;
  range: { min: number; max: number } | null;
};
type Methods = Assert<Equal<keyof Renderer, VoidMethod | BooleanMethod | keyof Readout>>;
type VoidReturns = Assert<Equal<MethodReturns<VoidMethod>, void>>;
type BooleanReturns = Assert<Equal<MethodReturns<BooleanMethod>, boolean>>;
type ReadoutReturns = Assert<Equal<{ [K in keyof Readout]: ReturnType<Renderer[K]> }, Readout>>;
type LayoutShape = Assert<Equal<keyof Layout, 'plot' | 'x_range' | 'y_range' | 'x_ticks' | 'y_ticks' | 'paths'>>;
type ViewRangesSignature = Assert<Equal<Renderer['viewRanges'], () => ViewRanges | null>>;
type ChartSeries = Assert<Equal<ChartConfig['series'], readonly SeriesOptions[]>>;
type LegacyPrepare = (config: ChartConfig, canvas: HTMLCanvasElement) => void;
type PrepareSignature = Assert<Equal<Renderer['prepare'], LegacyPrepare>>;
type BarPrepareConfig = Assert<Equal<Parameters<BarRenderer['prepare']>, Parameters<LegacyPrepare>>>;
type LoaderRenderer = Awaited<ReturnType<typeof loadRenderer>>;
type LoaderReadout = Assert<Equal<LoaderRenderer['xPosToVal'], (positionCss: number) => number | null>>;
type LoaderYValToPos = Assert<Equal<LoaderRenderer['yValToPos'], (value: number) => number | null>>;
type LoaderYPosToVal = Assert<Equal<LoaderRenderer['yPosToVal'], (positionCss: number) => number | null>>;
type MixedBarMethods = Assert<Equal<keyof MixedBarRenderer, keyof BarRenderer>>;
interface LegacyBarSeriesOptions {
  color: string;
  width: number;
  spanGaps?: boolean | undefined;
  showIsolatedPoints?: boolean;
  pathStyle: 'bars';
  barWidthX: number;
  fill?: string;
}
type BarSeriesKeys = Assert<Equal<keyof BarSeriesOptions, keyof LegacyBarSeriesOptions>>;
type BarSeriesFields = Assert<Equal<Pick<BarSeriesOptions, keyof LegacyBarSeriesOptions>, LegacyBarSeriesOptions>>;
type LegacyBarChartConfig = Omit<ChartConfig, 'series'> & { series: readonly [LegacyBarSeriesOptions] };
type LegacyBarRenderer = Omit<Renderer, 'prepare'> & {
  prepare(config: LegacyBarChartConfig, canvas: HTMLCanvasElement): void;
  prepare(config: ChartConfig, canvas: HTMLCanvasElement): void;
};

const canvas = document.querySelector('#chart');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Canvas #chart is required.');
const url: string = fontUrl;
new FontFace('Chart', await loadFont());
const fontSource: BufferSource = await loadFont();
const font: Uint8Array = await loadFont();
const legacyLoadRenderer: (target: RenderTarget, font: Uint8Array) => Promise<Renderer> = loadRenderer;
const legacyRendererPromise: Promise<Renderer> = loadRenderer('js', font);
const renderer = await loadRenderer('wasm-gc', font);
const legacyMixedBarPromise: Promise<MixedBarRenderer> = loadRenderer('wasm-gc', font);
const { xPosToVal, yValToPos, yPosToVal, ...legacyMixedBarMock } = renderer;
const mixedBarMock: MixedBarRenderer = legacyMixedBarMock;
const xValue: number | null = xPosToVal(12.5);
// @ts-expect-error Positions must be numeric primitives.
xPosToVal('12.5');
const yPosition: number | null = yValToPos(12.5);
const yValue: number | null = yPosToVal(12.5);
// @ts-expect-error Values must be numeric primitives.
yValToPos('12.5');
// @ts-expect-error Positions must be numeric primitives.
yPosToVal('12.5');
const axis = { size: 36, titleSize: 0, spacing: 50, fontSize: 12, title: '' };
const x = [0, 1, 2] as const;
const bounds = [0.5, 1.5] as const;
const config = {
  width: 480, height: 240, dpr: 1,
  xAxis: axis,
  yAxis: axis,
  yAutoRange: 'tickAware',
  autoYFromCrossingSegments: true,
  hideOverlappingXLabels: true,
  xLabelFormat: 'utcUnixSeconds',
  series: [{ color: '#005adc', width: 2, spanGaps: false, pathStyle: 'stepAfter', showIsolatedPoints: true }],
  operations: [
    { kind: 'data', x, series: [[1, { kind: 'undefined' }, null]] },
    { kind: 'view', x: bounds, y: null },
    { kind: 'resize', width: 500, height: 250 },
  ],
} as const satisfies ChartConfig;
renderer.prepare(config, canvas);
renderer.prepare({ ...config, xLabelFormat: 'utcUnixSecondsDateTime' }, canvas);
renderer.prepare({ ...config, utcTimeTicks: true }, canvas);
// @ts-expect-error A present utcTimeTicks must be boolean.
renderer.prepare({ ...config, utcTimeTicks: undefined }, canvas);
const legacyConfig: ChartConfig = config;
const legacySeries: readonly SeriesOptions[] = legacyConfig.series;
const legacyPrepare: LegacyPrepare = renderer.prepare;
legacyPrepare({ ...legacyConfig, series: legacySeries }, canvas);
const legacyAdapter: Renderer = {
  ...renderer,
  prepare(config: ChartConfig, canvas: HTMLCanvasElement) {
    legacyPrepare(config, canvas);
  },
};
legacyAdapter.prepare(legacyConfig, canvas);
renderer.prepare({
  ...config, xAxis: { ...axis, grid: { show: false } }, yAxis: { ...axis, grid: {} },
}, canvas);
// @ts-expect-error An explicitly present grid must be an object.
renderer.prepare({ ...config, xAxis: { ...axis, grid: undefined } }, canvas);
// @ts-expect-error An explicitly present show must be a boolean.
renderer.prepare({ ...config, yAxis: { ...axis, grid: { show: undefined } } }, canvas);
// @ts-expect-error Strings are not Boolean grid flags.
renderer.prepare({ ...config, xAxis: { ...axis, grid: { show: 'false' } } }, canvas);

renderer.prepare({
  ...config, xAxis: { ...axis, border: { show: true, stroke: '#ff000080', width: 1 } },
  yAxis: { ...axis, border: { stroke: 'transparent', width: 2.5 } },
}, canvas);
// @ts-expect-error An explicitly present border must be an object.
renderer.prepare({ ...config, xAxis: { ...axis, border: undefined } }, canvas);
// @ts-expect-error An explicitly present border flag must be boolean.
renderer.prepare({ ...config, yAxis: { ...axis, border: { show: undefined } } }, canvas);
// @ts-expect-error Strings are not boolean border flags.
renderer.prepare({ ...config, xAxis: { ...axis, border: { show: 'false' } } }, canvas);
// @ts-expect-error An explicitly present border stroke must be a string.
renderer.prepare({ ...config, xAxis: { ...axis, border: { stroke: undefined } } }, canvas);
// @ts-expect-error Null is not a border stroke.
renderer.prepare({ ...config, yAxis: { ...axis, border: { stroke: null } } }, canvas);
// @ts-expect-error An explicitly present border width must be a number.
renderer.prepare({ ...config, xAxis: { ...axis, border: { width: undefined } } }, canvas);
// @ts-expect-error A string is not a numeric border width.
renderer.prepare({ ...config, yAxis: { ...axis, border: { width: '2' } } }, canvas);
renderer.prepare({
  ...config, xAxis: { ...axis, ticks: { show: false } }, yAxis: { ...axis, ticks: {} },
}, canvas);
// @ts-expect-error An explicitly present ticks option must be an object.
renderer.prepare({ ...config, xAxis: { ...axis, ticks: undefined } }, canvas);
// @ts-expect-error An explicitly present show must be a boolean.
renderer.prepare({ ...config, yAxis: { ...axis, ticks: { show: undefined } } }, canvas);
// @ts-expect-error Strings are rejected as tick flags.
renderer.prepare({ ...config, xAxis: { ...axis, ticks: { show: 'false' } } }, canvas);
renderer.prepare({
  ...config, xAxis: { ...axis, ticks: { show: true, size: 2.5 } }, yAxis: { ...axis, ticks: { size: 0 } },
}, canvas);
// @ts-expect-error An explicitly present tick size must be a number.
renderer.prepare({ ...config, xAxis: { ...axis, ticks: { size: undefined } } }, canvas);
// @ts-expect-error A string is rejected as a tick size.
renderer.prepare({ ...config, yAxis: { ...axis, ticks: { size: '5' } } }, canvas);
renderer.create();
renderer.apply(0);
if (renderer.setView(bounds, [0, 4])) renderer.draw();
renderer.setView(null, null);
renderer.setData(x, [[1, undefined, null]] as const, { preserveView: true });
const typedX = new Float64Array([0, 1, 2, 3]).subarray(1);
const typedY = new Float32Array([1, 2, 3]);
renderer.setData(typedX, [typedY, [1, undefined, null]] as const, { preserveView: true });
renderer.setData(x, [new Int16Array([1, 2, 3]), new Uint8ClampedArray([4, 5, 6])]);
// @ts-expect-error The outer collection still holds columns in a normal array.
renderer.setData(typedX, typedY);
// @ts-expect-error BigInt typed arrays are not numeric columns.
renderer.setData(new BigInt64Array(3), [typedY]);
// @ts-expect-error DataView is not a numeric column.
renderer.setData(typedX, [new DataView(new ArrayBuffer(24))]);
// @ts-expect-error Prepared operations still use JSON arrays, not typed arrays.
renderer.prepare({ ...config, operations: [{ kind: 'data', x: typedX, series: [[0, 1, 2]] }] }, canvas);
renderer.setData(x, [[1, undefined, null]], { source: 'cached' });
const cached = { source: 'cached' };
renderer.setData(x, [[1, undefined, null]], cached);
interface CachedOptions {
  source: string;
}
interface CachedViewOptions extends CachedOptions {
  preserveView: boolean;
}
const cachedOptions: CachedOptions = { source: 'cached' };
const cachedViewOptions: CachedViewOptions = { source: 'cached', preserveView: true };
renderer.setData(x, [[1, undefined, null]], cachedOptions);
renderer.setData(x, [[1, undefined, null]], cachedViewOptions);
const metadata = Symbol('metadata');
renderer.setData(x, [[1, undefined, null]], { ...cached, preserveView: true, [metadata]: { hits: 1 } });
renderer.setSize(480, 240);
renderer.setSize(480, 240, 2);

const layout = renderer.layout();
if (layout) {
  layout.plot.left = 0;
  layout.x_range.min = 0;
  layout.y_range.max = 4;
  layout.x_ticks.push({ value: 1, label: '1', position: 2 });
  layout.y_ticks.push({ value: 2, label: '2', position: 1 });
  layout.paths.push([[{ x: 0, y: 1 }]]);
}
const nearest = renderer.nearestXSample(20);
const actual = renderer.nearestSeriesSample(0, 20, 12);
if (actual) actual[2] = 0;
// @ts-expect-error The CSS-pixel tolerance is required.
renderer.nearestSeriesSample(0, 20);
// @ts-expect-error Series indexes must be numbers.
renderer.nearestSeriesSample('0', 20, 12);
const ranges = renderer.viewRanges();
if (ranges) {
  ranges.x_range.min = 0;
  ranges.y_range.max = 4;
  // @ts-expect-error View ranges carry only axis bounds.
  ranges.plot;
}
if (nearest) nearest[0] = 0;
const sample = renderer.sampleAt(0);
if (sample) sample[1].push(null, undefined, 3);

// @ts-expect-error The static bundle has two renderer targets.
await loadRenderer('wasm', font);
// @ts-expect-error Both domain arguments are required.
renderer.setView(bounds);
// @ts-expect-error Domains are pairs.
renderer.setView([1, 2, 3], null);
// @ts-expect-error Prepared data only accepts the exact JSON gap tag.
renderer.prepare({ ...config, operations: [{ kind: 'data', x, series: [[{ kind: 'gap' }]] }] }, canvas);
// @ts-expect-error Crossing Auto Y accepts only booleans when present.
renderer.prepare({ ...config, autoYFromCrossingSegments: 'true' }, canvas);
// @ts-expect-error Present undefined is rejected by prepare.
renderer.prepare({ ...config, autoYFromCrossingSegments: undefined }, canvas);
// @ts-expect-error X label overlap suppression accepts only booleans when present.
renderer.prepare({ ...config, hideOverlappingXLabels: 'true' }, canvas);
// @ts-expect-error Present undefined is rejected by prepare.
renderer.prepare({ ...config, hideOverlappingXLabels: undefined }, canvas);
renderer.prepare({ ...config, xLabelFormat: 'numeric' }, canvas);
renderer.prepare({ ...config, xAxis: { ...axis, show: false }, yAxis: { ...axis, show: true } }, canvas);
// @ts-expect-error A present axis show option must be boolean.
renderer.prepare({ ...config, xAxis: { ...axis, show: 'false' } }, canvas);
// @ts-expect-error Present undefined on an axis is rejected by prepare.
renderer.prepare({ ...config, yAxis: { ...axis, show: undefined } }, canvas);
renderer.prepare({ ...config, reverseY: true }, canvas);
renderer.prepare({ ...config, reverseY: false }, canvas);
// @ts-expect-error Only a boolean can choose Y orientation.
renderer.prepare({ ...config, reverseY: -1 }, canvas);
// @ts-expect-error Present undefined is rejected by prepare.
renderer.prepare({ ...config, reverseY: undefined }, canvas);
// @ts-expect-error Only named X label formats are accepted.
renderer.prepare({ ...config, xLabelFormat: 'UTC' }, canvas);
// @ts-expect-error A present xLabelFormat must name a format.
renderer.prepare({ ...config, xLabelFormat: undefined }, canvas);
// @ts-expect-error X label formats are strings.
renderer.prepare({ ...config, xLabelFormat: true }, canvas);
// @ts-expect-error Prepared data uses a JSON gap marker.
renderer.prepare({ ...config, operations: [{ kind: 'data', x, series: [[undefined]] }] }, canvas);
// @ts-expect-error Live data uses JavaScript undefined.
renderer.setData(x, [[{ kind: 'undefined' }]]);
// @ts-expect-error A present preserveView value must be boolean.
renderer.setData(x, [[1, 2, 3]], { preserveView: undefined });
// @ts-expect-error Extra metadata does not relax the preserveView type.
renderer.setData(x, [[1, 2, 3]], { ...cached, preserveView: 'true' });
// @ts-expect-error Readonly arrays are not valid options.
renderer.setData(x, [[1, 2, 3]], ['cached'] as const);
// @ts-expect-error Functions are not valid options.
renderer.setData(x, [[1, 2, 3]], () => true);
// @ts-expect-error A present showIsolatedPoints value must be boolean.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, showIsolatedPoints: undefined }] }, canvas);
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, fill: '#11c6d277' }] }, canvas);
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 0, pathStyle: 'stepBefore',
  fill: '#11c6d277', points: { show: true } }] }, canvas);
renderer.prepare({ ...config, series: [
  { color: '#005adc', width: 2, pathStyle: 'stepAfter', fill: '#11c6d277', fillTo: 50 },
  { color: '#005adc', width: 2, pathStyle: 'stepBefore', fill: '#11c6d277', fillTo: -50 },
  { color: '#005adc', width: 0, fillTo: 10 },
] }, canvas);
// @ts-expect-error An explicitly present baseline must be a number.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 0, fillTo: undefined }] }, canvas);
// @ts-expect-error Null is not a baseline.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 0, fillTo: null }] }, canvas);
// @ts-expect-error Numeric strings are rejected.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 0, fillTo: '50' }] }, canvas);
// @ts-expect-error Boxed numbers are rejected.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 0, fillTo: new Number(50) }] }, canvas);
const bar = { color: '#005adc', width: 2, pathStyle: 'bars', barWidthX: 1.25 } as const;
const barConfig: BarChartConfig = { ...config, series: [bar] as const };
const legacyBarConfig: LegacyBarChartConfig = { ...config, series: [bar] };
const legacyBarMock: LegacyBarRenderer = {
  ...renderer,
  prepare(config: ChartConfig | LegacyBarChartConfig, canvas: HTMLCanvasElement) {},
};
const barMock: BarRenderer = legacyBarMock;
barMock.prepare(legacyBarConfig, canvas);
legacyBarMock.prepare(barConfig, canvas);
const legacyBarLoader: (target: RenderTarget, font: Uint8Array) => Promise<LegacyBarRenderer> = loadRenderer;
(await legacyBarLoader('js', font)).prepare(legacyBarConfig, canvas);
renderer.prepare({ ...config, series: [
  { color: '#005adc', width: 2, points: {} },
  { color: '#005adc', width: 2, pathStyle: 'stepAfter', points: { show: true } },
  { color: '#005adc', width: 2, pathStyle: 'stepBefore', points: { show: false } },
  { color: '#005adc', width: 3.5, points: { show: true, size: 14.5 } },
  { color: '#005adc', width: 1, pathStyle: 'stepAfter', points: { show: 'auto', size: 15, space: 10.25 } },
  { color: '#005adc', width: 1, points: { space: 0 } },
] }, canvas);
// @ts-expect-error A present points option must be an object.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, points: undefined }] }, canvas);
// @ts-expect-error Omit an unset show value.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, points: { show: undefined } }] }, canvas);
// @ts-expect-error Only the literal 'auto' is accepted as a string.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, points: { show: 'always' } }] }, canvas);
// @ts-expect-error Point size must be a number.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, points: { size: '12' } }] }, canvas);
// @ts-expect-error Omit an unset custom size.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, points: { size: undefined } }] }, canvas);
// @ts-expect-error Point spacing must be a number.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, points: { space: '10' } }] }, canvas);
// @ts-expect-error Omit an unset point spacing threshold.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, points: { space: undefined } }] }, canvas);
// @ts-expect-error Point radius is fixed.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, points: { show: true, radius: 3 } }] }, canvas);
// @ts-expect-error Bars do not expose line point settings.
renderer.prepare({ ...config, series: [{ ...bar, points: { show: true } }] }, canvas);
// @ts-expect-error Single bars do not expose point spacing.
renderer.prepare({ ...config, series: [{ ...bar, points: { space: 0 } }] }, canvas);
// @ts-expect-error Bars do not expose the line area baseline.
renderer.prepare({ ...config, series: [{ ...bar, fillTo: 50 }] }, canvas);
renderer.prepare(barConfig, canvas);
renderer.prepare({ ...config, series: [bar] }, canvas);
// @ts-expect-error The legacy adapter still accepts only ChartConfig.
legacyAdapter.prepare(barConfig, canvas);
// @ts-expect-error Fixed-width bars require barWidthX.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, pathStyle: 'bars' }] }, canvas);
// @ts-expect-error Bar width must be numeric.
renderer.prepare({ ...config, series: [{ ...bar, barWidthX: '1.25' }] }, canvas);
// @ts-expect-error A chart can contain only one bar series.
renderer.prepare({ ...config, series: [bar, bar] }, canvas);
const targetLine = { color: 'black', width: 1, pathStyle: 'linear' } as const;
const mixedStyles = [targetLine, { ...bar, fill: '#369' }] as const;
const mixedConfig: MixedBarChartConfig<typeof mixedStyles> = { ...config, series: mixedStyles };
renderer.prepare(mixedConfig, canvas);
renderer.prepare({ ...config, series: [bar, targetLine] }, canvas);
renderer.prepare({ ...config, series: [targetLine, bar] }, canvas);
const preparePair = (series: readonly [typeof bar, SeriesOptions] | readonly [SeriesOptions, typeof bar]) => {
  renderer.prepare({ ...config, series }, canvas);
};
preparePair([bar, targetLine]);
preparePair([targetLine, bar]);
renderer.prepare({ ...config, series: [targetLine, targetLine, targetLine] }, canvas);
const prepareTarget = <P extends 'stepBefore' | 'stepAfter'>(pathStyle: P) => {
  renderer.prepare({ ...config, series: [bar, { color: 'red', width: 3, pathStyle }] }, canvas);
  renderer.prepare({ ...config, series: [{ color: 'red', width: 3, pathStyle }, bar] }, canvas);
};
prepareTarget('stepBefore');
prepareTarget('stepAfter');
const linePresets = {
  target: { color: 'red', width: 2, pathStyle: 'stepAfter' },
  forecast: { color: 'green', width: 1, pathStyle: 'linear', points: { show: 'auto', size: 12, space: 10.25 } },
} as const;
const preparePreset = <K extends keyof typeof linePresets>(key: K) => {
  renderer.prepare({ ...config, series: [bar, linePresets[key]] }, canvas);
  renderer.prepare({ ...config, series: [linePresets[key], bar] }, canvas);
  renderer.prepare({ ...config, series: [bar, linePresets[key], linePresets.forecast] }, canvas);
  renderer.prepare({ ...config, series: [linePresets[key], bar, linePresets.forecast] }, canvas);
  renderer.prepare({ ...config, series: [linePresets[key], linePresets.forecast, bar] }, canvas);
  renderer.prepare({ ...config, series: [linePresets[key], linePresets.forecast, bar, linePresets[key]] }, canvas);
  // @ts-expect-error Adding a generic line does not allow a second bar.
  renderer.prepare({ ...config, series: [linePresets[key], bar, linePresets.forecast, bar] }, canvas);
};
preparePreset('target');
preparePreset('forecast');
const forecast = { color: 'green', width: 3, pathStyle: 'linear' } as const;
const forecasts: readonly SeriesOptions[] = [forecast];
renderer.prepare({ ...config, series: [targetLine, bar, ...forecasts] }, canvas);
renderer.prepare({ ...config, series: [bar, targetLine, ...forecasts] }, canvas);
const forecastStyles = [targetLine, bar, ...forecasts] as const;
const forecastConfig: MixedBarChartConfig<typeof forecastStyles> = { ...config, series: forecastStyles };
renderer.prepare(forecastConfig, canvas);
const presetTail: readonly (typeof linePresets)[keyof typeof linePresets][] = [linePresets.forecast];
renderer.prepare({ ...config, series: [targetLine, bar, ...presetTail] }, canvas);
renderer.prepare({ ...config, series: [bar, targetLine, ...presetTail] }, canvas);
const extraBars = [bar];
// @ts-expect-error An array spread cannot add another bar after the fixed bar.
renderer.prepare({ ...config, series: [targetLine, bar, ...extraBars] }, canvas);
// @ts-expect-error A bar in the first position also forbids another bar in the spread.
renderer.prepare({ ...config, series: [bar, targetLine, ...extraBars] }, canvas);
const possibleBars: readonly (SeriesOptions | BarSeriesOptions)[] = [forecast, bar];
// @ts-expect-error The variadic tail may not contain another bar.
renderer.prepare({ ...config, series: [targetLine, bar, ...possibleBars] }, canvas);
const forecastsWithScale: readonly (SeriesOptions & { scale: string })[] = [{ ...forecast, scale: 'y2' }];
// @ts-expect-error Line options in a variadic tail still cannot specify a second scale.
renderer.prepare({ ...config, series: [targetLine, bar, ...forecastsWithScale] }, canvas);
// @ts-expect-error The fixed prefix must guarantee at least one companion.
renderer.prepare({ ...config, series: [bar, ...forecasts] }, canvas);
// @ts-expect-error A mixed chart accepts only supported line paths.
renderer.prepare({ ...config, series: [bar, { ...targetLine, pathStyle: 'spline' }] }, canvas);
// @ts-expect-error A mixed bar requires a numeric width.
renderer.prepare({ ...config, series: [{ ...bar, barWidthX: '1.25' }, targetLine] }, canvas);
const offsetBar = { ...bar, barOffsetX: 0.5 };
// @ts-expect-error Mixed bars do not support an X offset, even on a named object.
renderer.prepare({ ...config, series: [offsetBar, targetLine] }, canvas);
// @ts-expect-error Named bar options are checked in either order.
renderer.prepare({ ...config, series: [targetLine, offsetBar] }, canvas);
const scaledLine = { ...targetLine, scale: 'y2' };
// @ts-expect-error Named lines cannot use a second Y scale.
renderer.prepare({ ...config, series: [bar, scaledLine] }, canvas);
// @ts-expect-error Named line options are checked in either order.
renderer.prepare({ ...config, series: [scaledLine, bar] }, canvas);
const radiusLine = { ...targetLine, points: { show: true, radius: 2 } };
// @ts-expect-error Named point options cannot set a radius.
renderer.prepare({ ...config, series: [bar, radiusLine] }, canvas);
// @ts-expect-error Named point options are checked in either order.
renderer.prepare({ ...config, series: [radiusLine, bar] }, canvas);
const presetsWithRadius = { ...linePresets, invalid: radiusLine };
const presetsWithScale = { ...linePresets, invalid: scaledLine };
const rejectInvalidPresets = <R extends keyof typeof presetsWithRadius, S extends keyof typeof presetsWithScale>(
  radiusKey: R,
  scaleKey: S,
) => {
  // @ts-expect-error Every possible preset must use the fixed point radius.
  renderer.prepare({ ...config, series: [bar, presetsWithRadius[radiusKey], linePresets.forecast] }, canvas);
  // @ts-expect-error Every possible preset must use the shared Y scale.
  renderer.prepare({ ...config, series: [linePresets.forecast, presetsWithScale[scaleKey], bar] }, canvas);
};
void rejectInvalidPresets;
const radiusTail: readonly (typeof targetLine | typeof radiusLine)[] = [targetLine, radiusLine];
// @ts-expect-error Each member of a line tail must use supported point options.
renderer.prepare({ ...config, series: [targetLine, bar, ...radiusTail] }, canvas);
// @ts-expect-error Tail point options are checked in either order.
renderer.prepare({ ...config, series: [bar, targetLine, ...radiusTail] }, canvas);
const steppedTarget = { ...targetLine, pathStyle: 'stepAfter' } as const;
const multilineStyles = [steppedTarget, bar, forecast] as const;
const multilineConfig: MixedBarChartConfig<typeof multilineStyles> = { ...config, series: multilineStyles };
renderer.prepare(multilineConfig, canvas);
renderer.prepare({ ...config, series: [bar, steppedTarget, forecast] }, canvas);
renderer.prepare({ ...config, series: [steppedTarget, bar, forecast] }, canvas);
renderer.prepare({ ...config, series: [steppedTarget, forecast, bar] }, canvas);
renderer.prepare({ ...config, series: [steppedTarget, forecast, bar, { ...forecast, pathStyle: 'stepBefore' }] }, canvas);
for (const pathStyle of ['stepAfter', 'stepBefore'] as const) {
  const stepped = { ...targetLine, pathStyle };
  renderer.prepare({ ...config, series: [bar, stepped] }, canvas);
  renderer.prepare({ ...config, series: [stepped, bar] }, canvas);
}
// @ts-expect-error A stepped line cannot specify a bar width.
renderer.prepare({ ...config, series: [bar, { ...targetLine, pathStyle: 'stepAfter', barWidthX: .6 }] }, canvas);
renderer.prepare({ ...config, series: [{ ...bar, fill: 'red' }, targetLine] }, canvas);
renderer.prepare({ ...config, series: [targetLine, { ...bar, fill: 'red' }] }, canvas);
// @ts-expect-error Mixed bars do not support stacking.
renderer.prepare({ ...config, series: [{ ...bar, stacked: true }, targetLine] }, canvas);
// @ts-expect-error Mixed charts share a single Y scale.
renderer.prepare({ ...config, series: [bar, { ...targetLine, scale: 'y2' }] }, canvas);
// @ts-expect-error The point option accepts a diameter, not a radius.
renderer.prepare({ ...config, series: [bar, { ...targetLine, points: { show: true, radius: 22 } }] }, canvas);
// @ts-expect-error Only the mixed line accepts a custom point size.
renderer.prepare({ ...config, series: [{ ...bar, points: { size: 12 } }, targetLine] }, canvas);
// @ts-expect-error Mixed bars do not expose point spacing.
renderer.prepare({ ...config, series: [{ ...bar, points: { space: 10 } }, targetLine] }, canvas);
// @ts-expect-error A bar at any index excludes other bar series.
renderer.prepare({ ...config, series: [targetLine, bar, bar] }, canvas);
// @ts-expect-error A mixed tuple must still contain one bar.
const linesOnly: MixedBarChartConfig<readonly [typeof forecast, typeof targetLine]> = { ...config, series: [forecast, targetLine] };
void linesOnly;
// @ts-expect-error Unsupported fields cannot slip through generic tuple inference.
renderer.prepare({ ...config, series: [targetLine, bar, { ...forecast, scale: 'y2' }] }, canvas);
const unsupportedBar = { ...bar, stacked: true };
// @ts-expect-error Unsupported bar options remain invalid on a named object.
renderer.prepare({ ...config, series: [targetLine, unsupportedBar, forecast] }, canvas);
// @ts-expect-error A present fill must be a string.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, fill: undefined }] }, canvas);
// @ts-expect-error Null is not a fill color.
renderer.prepare({ ...config, series: [{ color: '#005adc', width: 2, fill: null }] }, canvas);
// @ts-expect-error Readouts can be null.
renderer.plotBox().width;
// @ts-expect-error Readouts can be null.
renderer.viewRanges().x_range;
// @ts-expect-error The renderer borrows a native HTML canvas.
renderer.prepare(config, new OffscreenCanvas(480, 240));
renderer.destroy();

const dashedLine: SeriesOptions = { color: '#222222', width: 2, dash: [6, 4] as const };
renderer.prepare({ ...config, series: [dashedLine] }, canvas);
// @ts-expect-error Only two dash lengths are supported.
const invalidDash: SeriesOptions = { color: '#222222', width: 2, dash: [6, 4, 2] };
void invalidDash;
// @ts-expect-error Bars do not support dash.
const dashedBar: BarSeriesOptions = { ...bar, dash: [6, 4] };
void dashedBar;

const aligned = alignSeries([
  { x: new Float64Array([0, 2]), y: [0, null] },
  { x: [1, 2] as const, y: new Int16Array([1, 2]) },
] as const);
type AlignedOutput = Assert<Equal<typeof aligned, { x: number[]; series: (number | null | undefined)[][] }>>;
const acceptsAligned = (renderer: Renderer) => renderer.setData(aligned.x, aligned.series);
// @ts-expect-error independent X is numeric, not string
alignSeries([{ x: ['0'], y: [0] }]);
// @ts-expect-error BigInt views are not numeric columns
alignSeries([{ x: [0], y: new BigInt64Array(1) }]);
