export type RenderTarget = 'js' | 'wasm-gc';

export interface AxisOptions {
  title: string;
  size: number;
  titleSize: number;
  spacing: number;
  fontSize: number;
  /** Show the whole axis and reserve its space. Defaults to true. */
  show?: boolean;
  /** Show this axis's grid guides. Defaults to true. */
  grid?: { show?: boolean };
  /** Configure the plot-edge border for this axis (X bottom, Y left). */
  border?: {
    /** Defaults to false. */
    show?: boolean;
    /** Color string, using the same formats as series fill. Defaults to rgba(0,0,0,0.07). */
    stroke?: string;
    /**
     * Finite width greater than 0 and at most 128 CSS pixels. Defaults to 2.
     * Explicit widths must be at most 256 device pixels and stay positive after rounding
     * to three decimal places, including for hidden axes and after a DPR change.
     * Use show: true to display the border.
     */
    width?: number;
  };
  ticks?: {
    /** Show this axis's tick marks. Defaults to true. Hidden marks move labels toward the plot. */
    show?: boolean;
    /** Length from 0 to 128 CSS pixels, rounded to device pixels. Defaults to 5. */
    size?: number;
  };
}

export interface SeriesPointsOptions {
  /** Draw visible sample markers. 'auto' uses shared X spacing. Defaults to false. */
  show?: boolean | 'auto';
  /** Positive diameter up to 128 CSS pixels and 256 device pixels. */
  size?: number;
  /** Finite nonnegative spacing threshold in CSS pixels for 'auto'. Defaults to a line-width-derived threshold. */
  space?: number;
}

export interface SeriesOptions {
  color: string;
  /** CSS stroke width. Zero omits the connecting line. Bars require a positive value. */
  width: number;
  spanGaps?: boolean | undefined;
  pathStyle?: 'linear' | 'stepAfter' | 'stepBefore' | undefined;
  /** Positive CSS pixel lengths of the line and gap, respectively. */
  dash?: readonly [on: number, off: number];
  showIsolatedPoints?: boolean;
  points?: SeriesPointsOptions;
  /** Solid fill from the series path to the Y baseline. `stepAfter` holds the left value and `stepBefore` holds the right. */
  fill?: string;
  /** Finite baseline in data Y units for the area fill. Defaults to zero. */
  fillTo?: number;
}

export interface BarSeriesOptions extends Omit<SeriesOptions, 'pathStyle' | 'points' | 'fillTo' | 'dash'> {
  pathStyle: 'bars';
  /** Required fixed width in data X units. Must be finite and positive. */
  barWidthX: number;
  /** Fill color. Defaults to the series color. */
  fill?: string;
}

/** A pair of explicit bounds, or null for automatic bounds. */
export type ViewDomain = readonly [min: number, max: number] | null;

/** A sample in a prepared operation, which is serialized as JSON. */
export type ScriptSample = number | null | { kind: 'undefined' };

/** A sample passed to setData or returned by sampleAt. */
export type RuntimeSample = number | null | undefined;

/** A JavaScript numeric typed array to copy into the renderer. */
export type NumericTypedArray =
  | Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array
  | Int32Array | Uint32Array | Float32Array | Float64Array
  | (typeof globalThis extends { Float16Array: { prototype: infer View } } ? View : never);

export interface UnalignedSeries {
  readonly x: readonly number[] | NumericTypedArray;
  readonly y: readonly RuntimeSample[] | NumericTypedArray;
}

export interface AlignedSeries {
  x: number[];
  series: RuntimeSample[][];
}

/**
 * Align up to 64 independently sampled series at their sorted timestamps.
 * X values must be finite and strictly increasing. Absent timestamps become
 * undefined; null and zero remain unchanged. The owned result includes at
 * most 1,000,000 cells (including X). Invalid input or excess size throws.
 */
export function alignSeries(inputs: readonly UnalignedSeries[]): AlignedSeries;

export type ChartOperation =
  | { kind: 'data'; x: readonly number[]; series: readonly (readonly ScriptSample[])[] }
  | { kind: 'view'; x: ViewDomain; y: ViewDomain }
  | { kind: 'resize'; width: number; height: number };

export interface ChartConfig {
  width: number;
  height: number;
  dpr: number;
  xAxis: AxisOptions;
  yAxis: AxisOptions;
  series: readonly SeriesOptions[];
  yAutoRange?: 'padded' | 'tickAware' | undefined;
  autoYFromCrossingSegments?: boolean;
  hideOverlappingXLabels?: boolean;
  /** Draw increasing numeric Y values downward. The default is false. */
  reverseY?: boolean;
  /** Align Unix-second X ticks to UTC minute/hour boundaries. The default is false. */
  utcTimeTicks?: boolean;
  xLabelFormat?: 'numeric' | 'utcUnixSeconds' | 'utcUnixSecondsDateTime';
  operations: readonly ChartOperation[];
}

export interface BarChartConfig extends Omit<ChartConfig, 'series'> {
  series: readonly [BarSeriesOptions];
}

export interface MixedBarSeriesOptions extends Pick<BarSeriesOptions, 'color' | 'width' | 'pathStyle' | 'barWidthX' | 'fill'> {
  dash?: never;
  fillTo?: never;
  points?: never;
  showIsolatedPoints?: never;
  spanGaps?: never;
}

export interface MixedLineSeriesOptions extends SeriesOptions {
  barWidthX?: never;
}

type MixedSeriesOptions = MixedBarSeriesOptions | MixedLineSeriesOptions;

// Generic tuple inference retains extra keys, including unsupported options
// on a series object passed through a variable.
type ExtraKeys<Value, Options> = Value extends unknown ? Exclude<keyof Value, keyof Options> : never;

type ExtraLineKeys<Line extends MixedLineSeriesOptions> = Line extends unknown
  ? ExtraKeys<Line, MixedLineSeriesOptions> | ExtraKeys<Line['points'], SeriesPointsOptions>
  : never;

// Infer option keys without requiring a generic preset's full type to resolve.
type CheckedOptions<Options, Keys extends PropertyKey> = Options & {
  [Key in Keys]?: Key extends keyof Options ? unknown : never;
};

type CheckedLine<LineKeys extends PropertyKey, PointKeys extends PropertyKey> =
  CheckedOptions<MixedLineSeriesOptions, LineKeys> & { points?: CheckedOptions<SeriesPointsOptions, PointKeys> };

type CheckedMixedOption<BarKeys extends PropertyKey, LineKeys extends PropertyKey, PointKeys extends PropertyKey> =
  CheckedOptions<MixedBarSeriesOptions, BarKeys> | CheckedLine<LineKeys, PointKeys>;

type AtLeastTwo<Option> = readonly [Option, Option, ...Option[]];

type RequiredTupleIndexes<Styles extends readonly unknown[]> = {
  [Index in keyof Styles & `${number}`]: Styles extends Record<Index, unknown> ? Index : never;
}[keyof Styles & `${number}`];

// Build one shape per required position using only tuple indexes. This lets
// TypeScript check a generic indexed preset against the line options directly.
type OneBarAtAnyIndex<Styles extends readonly unknown[]> = Styles extends unknown ? {
  [BarIndex in RequiredTupleIndexes<Styles>]: {
    [Index in keyof Styles]: Index extends BarIndex ? MixedBarSeriesOptions : MixedLineSeriesOptions;
  };
}[RequiredTupleIndexes<Styles>] : never;

type ValidMixedSeries<Styles extends readonly MixedSeriesOptions[], SeenBar extends boolean = false> =
  Styles extends readonly [infer Head extends MixedSeriesOptions, ...infer Tail extends readonly MixedSeriesOptions[]]
    ? [Head] extends [MixedBarSeriesOptions]
      ? SeenBar extends true
        ? false
        : ExtraKeys<Head, MixedBarSeriesOptions> extends never ? ValidMixedSeries<Tail, true> : false
      : [Head] extends [MixedLineSeriesOptions]
        ? ExtraLineKeys<Head> extends never
          ? ValidMixedSeries<Tail, SeenBar>
          : false
        : false
    : [Styles[number]] extends [MixedLineSeriesOptions]
      ? ExtraLineKeys<Styles[number]> extends never ? SeenBar : false
      : false;

/** One fixed-width bar series and one or more line series in back-to-front tuple order. */
export type MixedBarChartConfig<Styles extends readonly MixedSeriesOptions[]> =
  Omit<ChartConfig, 'series'> & {
    series: Styles extends AtLeastTwo<MixedSeriesOptions>
      ? ValidMixedSeries<Styles> extends true ? Styles : never
      : never;
  };

export interface SetDataOptions {
  preserveView?: boolean;
  readonly [key: string | symbol]: unknown;
}

export interface Range {
  min: number;
  max: number;
}

export interface RangeOptions extends Range {
  padding: number;
  zeroAffinity: boolean;
}

export interface ViewRanges {
  x_range: Range;
  y_range: Range;
}

export interface PlotBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface PositionedTick {
  value: number;
  label: string;
  position: number;
}

export interface Layout {
  plot: PlotBox;
  x_range: Range;
  y_range: Range;
  x_ticks: PositionedTick[];
  y_ticks: PositionedTick[];
  paths: Point[][][];
}

export interface Renderer {
  destroy(): void;
  /** Borrow a canvas and copy the configuration. */
  prepare(config: ChartConfig, canvas: HTMLCanvasElement): void;
  create(): void;
  apply(index: number): void;
  setData<Options extends object = SetDataOptions>(
    x: readonly number[] | NumericTypedArray,
    series: readonly (readonly RuntimeSample[] | NumericTypedArray)[],
    options?: Options & Pick<SetDataOptions, 'preserveView'> &
      (Options extends readonly unknown[] | Function ? never : unknown),
  ): boolean;
  setSize(width: number, height: number, dpr?: number): boolean;
  setSeriesVisible(index: number, visible: boolean): boolean;
  setView(x: ViewDomain, y: ViewDomain): boolean;
  setXRange(min: number, max: number): boolean;
  resetXRange(): boolean;
  draw(): void;
  layout(): Layout | null;
  plotBox(): PlotBox | null;
  viewRanges(): ViewRanges | null;
  xValToPos(value: number): number | null;
  nearestXSample(positionCss: number): [index: number, x: number] | null;
  /** Nearest actual sample in the current X view, within a nonnegative CSS-pixel distance. */
  nearestSeriesSample(
    seriesIndex: number, positionCss: number, maxDistanceCss: number,
  ): [index: number, x: number, y: number] | null;
  sampleAt(index: number): [x: number, samples: RuntimeSample[]] | null;
  range(options: RangeOptions): Range | null;
}

export interface BarRenderer extends Renderer {
  /** Borrow a canvas and copy the bar chart configuration. */
  prepare(config: BarChartConfig, canvas: HTMLCanvasElement): void;
  prepare(config: ChartConfig, canvas: HTMLCanvasElement): void;
}

export interface MixedBarRenderer extends BarRenderer {
  /** Borrow a canvas and copy the mixed chart configuration. */
  prepare<const Styles extends readonly MixedSeriesOptions[]>(
    config: MixedBarChartConfig<Styles> & { series: Styles },
    canvas: HTMLCanvasElement,
  ): void;
  prepare<
    const Styles extends readonly unknown[],
    BarKeys extends PropertyKey = never,
    LineKeys extends PropertyKey = never,
    PointKeys extends PropertyKey = never,
  >(
    config: Omit<ChartConfig, 'series'> & {
      series: AtLeastTwo<CheckedMixedOption<BarKeys, LineKeys, PointKeys>>
        & Styles
        & (number extends Styles['length'] ? never : OneBarAtAnyIndex<NoInfer<Styles>>);
    },
    canvas: HTMLCanvasElement,
  ): void;
  prepare(config: BarChartConfig, canvas: HTMLCanvasElement): void;
  prepare(config: ChartConfig, canvas: HTMLCanvasElement): void;
}

export const fontUrl: string;
export function loadFont(): Promise<Uint8Array & { readonly buffer: ArrayBuffer }>;
export function loadRenderer(target: RenderTarget, font: Uint8Array): Promise<MixedBarRenderer & {
  /**
   * Convert a plot-relative CSS X offset to an X value, extrapolating outside the plot.
   * Returns null for non-finite inputs or results, before create, or after destroy.
   */
  xPosToVal(positionCss: number): number | null;
  /**
   * Convert a Y value to a CSS offset measured downward from the plot's top.
   * Honors reverseY and extrapolates. Returns null if the chart is missing or the input or result is non-finite.
   */
  yValToPos(value: number): number | null;
  /** Inverse of yValToPos, with the same units, extrapolation, and null behavior. */
  yPosToVal(positionCss: number): number | null;
}>;
