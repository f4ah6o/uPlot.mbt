///|
#derive(Eq)
pub(all) enum Sample {
  Value(Double)
  Null
  Undefined
}

///|
/// CSS-pixel dimensions and spacing for a bottom X axis or left Y axis.
pub(all) struct Axis {
  title : String
  size : Double
  title_size : Double
  spacing : Double
  font_size : Double
}

///|
pub fn Axis::new(title : String, size : Double, spacing : Double) -> Axis {
  { title, size, title_size: 24, spacing, font_size: 12, }
}

///|
pub(all) struct Series {
  color : @canvas.Color
  width : Double
}

///|
/// A two-length line dash pattern in CSS pixels.
pub(all) struct LineDash {
  on : Double
  off : Double
}

///|
fn LineDash::valid(self : LineDash) -> Bool {
  let period = self.on + self.off
  self.on > 0 &&
  self.off > 0 &&
  period.is_finite() &&
  period > self.on &&
  period > self.off
}

///|
/// The geometry used to connect adjacent samples in a series.
pub(all) enum PathStyle {
  Linear
  StepAfter
  StepBefore
}

///|
/// Controls sample markers for a line or stepped series.
#derive(Eq, Debug)
pub(all) enum PointsShow {
  Off
  On
  ByDensity
}

///|
pub(all) enum Domain {
  Auto
  Explicit(Range)
}

///|
/// Control how the automatic Y domain is calculated.
pub(all) enum YAutoRange {
  Padded
  TickAware
}

///|
/// Format positioned X tick labels without changing numeric tick selection.
pub(all) enum XLabelFormat {
  Numeric
  UtcUnixSeconds
  UtcUnixSecondsDateTime
}

///|
#derive(ToJson)
pub(all) struct PlotBox {
  left : Double
  top : Double
  width : Double
  height : Double
}

///|
/// The resolved X and Y bounds in data units.
#derive(Eq, ToJson)
pub(all) struct ViewRanges {
  x_range : Range
  y_range : Range
}

///|
#derive(Eq, ToJson)
pub(all) struct Point {
  x : Double
  y : Double
}

///|
#derive(ToJson)
pub(all) struct PositionedTick {
  value : Double
  label : String
  position : Double
}

///|
/// Positions and clipped paths in backing-store pixels. Each path is a
/// separate polyline and the outer array follows the configured series order.
/// A hidden series has an empty array in its slot. Hidden axes have no ticks.
#derive(ToJson)
pub(all) struct Layout {
  plot : PlotBox
  x_range : Range
  y_range : Range
  x_ticks : Array[PositionedTick]
  y_ticks : Array[PositionedTick]
  paths : Array[Array[Array[Point]]]
}

///|
priv struct ChartSize {
  pixel_width : Int32
  pixel_height : Int32
  plot : PlotBox
  plot_css_width : Double
  plot_css_height : Double
}

///|
pub struct Chart {
  priv mut size : ChartSize
  priv mut dpr : Double
  priv x_axis : Axis
  priv y_axis : Axis
  priv x_axis_visible : Bool
  priv y_axis_visible : Bool
  priv mut x_grid_visible : Bool
  priv mut y_grid_visible : Bool
  priv mut x_border_visible : Bool
  priv mut y_border_visible : Bool
  priv mut x_border_stroke : @canvas.Color?
  priv mut y_border_stroke : @canvas.Color?
  priv mut x_border_width : Double?
  priv mut y_border_width : Double?
  priv mut x_ticks_visible : Bool
  priv mut y_ticks_visible : Bool
  priv mut x_tick_size : Double
  priv mut y_tick_size : Double
  priv series : Array[Series]
  priv mut series_visible : Array[Bool]
  priv reverse_y : Bool
  priv y_auto_range : YAutoRange
  priv auto_y_from_crossing_segments : Bool
  priv hide_overlapping_x_labels : Bool
  priv x_label_format : XLabelFormat
  priv utc_time_ticks : Bool
  priv span_gaps : Array[Bool]
  priv path_styles : Array[PathStyle]
  priv line_dashes : Array[LineDash?]
  priv mut bar_series_index : Int32
  priv mut bar_half_width : Double?
  priv fills : Array[@canvas.Color?]
  priv fill_baselines : Array[Double]
  priv show_isolated_points : Array[Bool]
  priv show_points : Array[PointsShow]
  priv point_sizes : Array[Double?]
  priv point_spaces : Array[Double?]
  priv font : @font.TTFont
  priv mut x : Array[Double]
  priv mut values : Array[Array[Sample]]
  priv series_sample_indices : Array[SampleRows?]
  priv mut x_view : Domain
  priv mut y_view : Domain
  priv mut current : Layout
}

///|
const OUTER_PADDING : Double = 12.0

///|
const TICK_SIZE : Double = 5.0

///|
const TICK_GAP : Double = 4.0

///|
const TITLE_GAP : Double = 4.0

///|
fn Axis::valid(self : Axis) -> Bool {
  self.size.is_finite() &&
  self.size >= 0 &&
  self.title_size.is_finite() &&
  self.title_size >= 0 &&
  self.spacing.is_finite() &&
  self.spacing > 0 &&
  self.font_size.is_finite() &&
  self.font_size > 0
}

///|
fn Axis::extent(self : Axis) -> Double {
  self.size + (if self.title.is_empty() { 0.0 } else { self.title_size })
}

///|
fn validate_axis_dpr(
  x_axis : Axis,
  y_axis : Axis,
  dpr : Double,
) -> Unit raise ChartError {
  guard x_axis.font_size * dpr <= 256 && y_axis.font_size * dpr <= 256 else {
    raise InvalidAxis
  }
}

///|
fn validate_series_dpr(
  series : Array[Series],
  dpr : Double,
) -> Unit raise ChartError {
  for style in series {
    guard style.width.is_finite() &&
      style.width >= 0 &&
      style.width * dpr <= 256 else {
      raise InvalidSeries
    }
  }
}

///|
fn ChartSize::new(
  width : Double,
  height : Double,
  dpr : Double,
  x_axis : Axis,
  y_axis : Axis,
  x_axis_visible~ : Bool,
  y_axis_visible~ : Bool,
) -> ChartSize raise ChartError {
  let left = OUTER_PADDING +
    (if y_axis_visible { y_axis.extent() } else { 0.0 })
  let plot_width = width - left - OUTER_PADDING
  let plot_height = height -
    OUTER_PADDING * 2.0 -
    (if x_axis_visible { x_axis.extent() } else { 0.0 })
  let w = width * dpr
  let h = height * dpr
  let pixel_width = (w + 0.5).floor()
  let pixel_height = (h + 0.5).floor()
  guard width.is_finite() &&
    height.is_finite() &&
    dpr.is_finite() &&
    dpr > 0 &&
    w >= 1 &&
    h >= 1 &&
    w * h <= 16_777_216.0 &&
    pixel_width * pixel_height <= 16_777_216.0 &&
    plot_width > 0 &&
    plot_height > 0 else {
    raise InvalidSize
  }
  {
    pixel_width: pixel_width.to_int(),
    pixel_height: pixel_height.to_int(),
    plot: {
      left: left * dpr,
      top: OUTER_PADDING * dpr,
      width: plot_width * dpr,
      height: plot_height * dpr,
    },
    plot_css_width: plot_width,
    plot_css_height: plot_height,
  }
}

///|
/// Start an empty chart. Sizes are CSS pixels and the TTF is parsed once.
pub fn Chart::new(
  width : Double,
  height : Double,
  dpr : Double,
  x_axis : Axis,
  y_axis : Axis,
  series : Array[Series],
  font_bytes : Bytes,
) -> Chart raise ChartError {
  Chart::new_with_options(
    width, height, dpr, x_axis, y_axis, series, font_bytes,
  )
}

///|
/// Configure the automatic Y range, X labels and per-series drawing options.
/// Empty arrays default to false flags, Linear paths and no fills.
/// Fills extend from the selected path to Y=0 by default.
/// Set reverse_y=true to draw increasing Y values downward without changing bounds.
/// A hidden axis reserves no axis space and draws no labels, ticks or guides.
pub fn Chart::new_with_options(
  width : Double,
  height : Double,
  dpr : Double,
  x_axis : Axis,
  y_axis : Axis,
  series : Array[Series],
  font_bytes : Bytes,
  y_auto_range~ : YAutoRange = Padded,
  span_gaps~ : Array[Bool] = [],
  path_styles~ : Array[PathStyle] = [],
  line_dashes~ : Array[LineDash?] = [],
  show_isolated_points~ : Array[Bool] = [],
  auto_y_from_crossing_segments~ : Bool = false,
  hide_overlapping_x_labels~ : Bool = false,
  x_label_format~ : XLabelFormat = Numeric,
  utc_time_ticks~ : Bool = false,
  fills~ : Array[@canvas.Color?] = [],
  reverse_y~ : Bool = false,
  x_axis_visible~ : Bool = true,
  y_axis_visible~ : Bool = true,
) -> Chart raise ChartError {
  guard x_axis.valid() && y_axis.valid() else { raise InvalidAxis }
  let size = ChartSize::new(
    width,
    height,
    dpr,
    x_axis,
    y_axis,
    x_axis_visible~,
    y_axis_visible~,
  )
  validate_axis_dpr(x_axis, y_axis, dpr)
  guard span_gaps.is_empty() || span_gaps.length() == series.length() else {
    raise InvalidSeries
  }
  guard path_styles.is_empty() || path_styles.length() == series.length() else {
    raise InvalidSeries
  }
  guard (line_dashes.is_empty() || line_dashes.length() == series.length()) &&
    line_dashes.all(dash => {
      dash is None || (dash is Some(value) && value.valid())
    }) else {
    raise InvalidSeries
  }
  guard fills.is_empty() || fills.length() == series.length() else {
    raise InvalidSeries
  }
  guard show_isolated_points.is_empty() ||
    show_isolated_points.length() == series.length() else {
    raise InvalidSeries
  }
  validate_series_dpr(series, dpr)
  guard @font.parse_font(font_bytes) is Some(font) else { raise InvalidFont }
  let values = series.map(_ => [])
  let series_visible = Array::make(series.length(), true)
  let current = build_layout(
    size.plot,
    size.plot_css_width,
    size.plot_css_height,
    x_axis,
    y_axis,
    [],
    values,
    series_visible,
    Auto,
    Auto,
    y_auto_range,
    span_gaps,
    path_styles,
    auto_y_from_crossing_segments,
    x_label_format,
    utc_time_ticks,
    None,
    reverse_y,
    x_axis_visible~,
    y_axis_visible~,
  )
  {
    size,
    dpr,
    x_axis,
    y_axis,
    x_axis_visible,
    y_axis_visible,
    x_grid_visible: true,
    y_grid_visible: true,
    x_border_visible: false,
    y_border_visible: false,
    x_border_stroke: None,
    y_border_stroke: None,
    x_border_width: None,
    y_border_width: None,
    x_ticks_visible: true,
    y_ticks_visible: true,
    x_tick_size: TICK_SIZE,
    y_tick_size: TICK_SIZE,
    series: series.copy(),
    series_visible,
    reverse_y,
    y_auto_range,
    auto_y_from_crossing_segments,
    hide_overlapping_x_labels,
    x_label_format,
    utc_time_ticks,
    span_gaps: span_gaps.copy(),
    path_styles: path_styles.copy(),
    line_dashes: line_dashes.copy(),
    bar_series_index: 0,
    bar_half_width: None,
    fills: fills.copy(),
    fill_baselines: Array::make(series.length(), 0.0),
    show_isolated_points: show_isolated_points.copy(),
    show_points: Array::make(series.length(), Off),
    point_sizes: Array::make(series.length(), None),
    point_spaces: Array::make(series.length(), None),
    font,
    x: [],
    values,
    series_sample_indices: Array::make(series.length(), None),
    x_view: Auto,
    y_view: Auto,
    current,
  }
}

///|
/// Set the finite Y baseline for a line or step series fill.
/// A bar series, invalid series index, or non-finite baseline raises InvalidSeries.
pub fn Chart::set_series_fill_to(
  self : Chart,
  index : Int32,
  baseline : Double,
) -> Unit raise ChartError {
  guard self.bar_width_at(index) is None &&
    index >= 0 &&
    index < self.series.length() &&
    baseline.is_finite() else {
    raise InvalidSeries
  }
  self.fill_baselines[index] = baseline
}

///|
/// Draw one series as centered solid bars of the given width in X units.
/// The fill color overrides the series color when present.
/// Both the series width and the width in X units must be positive.
pub fn Chart::enable_bars(
  self : Chart,
  width : Double,
) -> Unit raise ChartError {
  guard self.series.length() == 1 else { raise InvalidSeries }
  self.configure_bars(0, width)
}

///|
/// Draw one of multiple shared-axis series as centered solid bars of fixed X
/// width. The zero-based bar index must have the default linear path style.
/// Each companion can use a linear or stepped path.
/// The fill color overrides the bar series color when present.
pub fn Chart::enable_series_bars(
  self : Chart,
  index : Int32,
  width : Double,
) -> Unit raise ChartError {
  guard self.series.length() > 1 &&
    self.bar_half_width is None &&
    (self.path_styles.is_empty() || self.path_styles.get(index) is Some(Linear)) &&
    self.show_points.get(index) is Some(Off) &&
    !(self.show_isolated_points.get(index) is Some(true)) &&
    !(self.span_gaps.get(index) is Some(true)) &&
    self.fill_baselines.get(index) is Some(0.0) else {
    raise InvalidSeries
  }
  self.configure_bars(index, width)
}

///|
fn Chart::bar_width_at(self : Chart, index : Int32) -> Double? {
  if self.bar_series_index == index {
    self.bar_half_width
  } else {
    None
  }
}

///|
fn Chart::configure_bars(
  self : Chart,
  index : Int32,
  width : Double,
) -> Unit raise ChartError {
  let half = width / 2.0
  guard self.series.get(index) is Some(style) &&
    style.width > 0 &&
    !(self.show_points.get(index) is Some(ByDensity)) &&
    !(self.point_sizes.get(index) is Some(Some(_))) &&
    !(self.point_spaces.get(index) is Some(Some(_))) &&
    !(self.line_dashes.get(index) is Some(Some(_))) &&
    width.is_finite() &&
    half > 0 else {
    raise InvalidSeries
  }
  self.validate_bar_data(self.x, self.values, index, half)
  let next = self.make_layout(
    self.size,
    self.x,
    self.values,
    self.x_view,
    self.y_view,
    self.series_visible,
    bars=Some((index, half)),
  )
  self.bar_series_index = index
  self.bar_half_width = Some(half)
  self.current = next
}

///|
/// Set visibility of the vertical (X) and horizontal (Y) grid guides.
pub fn Chart::set_grid_visibility(self : Chart, x~ : Bool, y~ : Bool) -> Unit {
  self.x_grid_visible = x
  self.y_grid_visible = y
}

///|
/// Set visibility of the bottom (X) and left (Y) plot borders.
pub fn Chart::set_border_visibility(self : Chart, x~ : Bool, y~ : Bool) -> Unit {
  self.x_border_visible = x
  self.y_border_visible = y
}

///|
/// Set the bottom (X) and left (Y) plot border colors. None restores the default.
pub fn Chart::set_border_strokes(
  self : Chart,
  x~ : @canvas.Color?,
  y~ : @canvas.Color?,
) -> Unit {
  self.x_border_stroke = x
  self.y_border_stroke = y
}

///|
/// Check an explicit border width in CSS pixels at the given DPR.
pub fn valid_axis_border_width(width : Double, dpr : Double) -> Bool {
  let device_width = width * dpr
  width > 0.0 &&
  width <= 128.0 &&
  device_width > 0.0 &&
  device_width <= 256.0 &&
  round_decimal(device_width, 3) > 0.0
}

///|
/// Set the bottom (X) and left (Y) border widths in CSS pixels.
/// None restores 2 CSS pixels. If either explicit width is invalid, both widths
/// are preserved and the method returns false. Visibility and layout are independent.
pub fn Chart::set_border_widths(
  self : Chart,
  x~ : Double?,
  y~ : Double?,
) -> Bool {
  if (x is Some(width) && !valid_axis_border_width(width, self.dpr)) ||
    (y is Some(width) && !valid_axis_border_width(width, self.dpr)) {
    return false
  }
  self.x_border_width = x
  self.y_border_width = y
  true
}

///|
/// Set visibility of the X and Y tick marks and their label offsets.
pub fn Chart::set_tick_visibility(self : Chart, x~ : Bool, y~ : Bool) -> Unit {
  self.x_ticks_visible = x
  self.y_ticks_visible = y
}

///|
/// Set tick lengths in CSS pixels. Each omitted argument defaults to 5.
/// Returns false without changing either length if a value is outside 0–128.
pub fn Chart::set_tick_sizes(
  self : Chart,
  x~ : Double = TICK_SIZE,
  y~ : Double = TICK_SIZE,
) -> Bool {
  guard x >= 0 && x <= 128 && y >= 0 && y <= 128 else { return false }
  self.x_tick_size = x
  self.y_tick_size = y
  true
}

///|
/// Toggle marks for actual samples of a line series using the default size.
/// Returns false for an invalid series index or a bar series.
pub fn Chart::set_series_points(
  self : Chart,
  index : Int32,
  show : Bool,
) -> Bool {
  self.set_series_points_mode(index, if show { On } else { Off })
}

///|
/// Set marks for actual samples of a line series with the given CSS-pixel
/// diameter (up to 128 CSS pixels and 256 device pixels).
/// Invalid options return false and leave the series unchanged.
pub fn Chart::set_series_points_with_size(
  self : Chart,
  index : Int32,
  show : Bool,
  size : Double,
) -> Bool {
  self.set_series_points_mode(index, if show { On } else { Off }, size~)
}

///|
/// Set the marker mode and optional CSS-pixel diameter. ByDensity uses shared X
/// spacing and the line width, clearing any explicit spacing threshold.
/// Invalid options leave the series unchanged.
pub fn Chart::set_series_points_mode(
  self : Chart,
  index : Int32,
  show : PointsShow,
  size? : Double,
) -> Bool {
  self.configure_series_points(index, show, size, None)
}

///|
/// Set the marker mode, explicit finite nonnegative CSS-pixel spacing
/// threshold for ByDensity, and optional CSS-pixel diameter.
/// Invalid options leave the series unchanged.
pub fn Chart::set_series_points_mode_with_space(
  self : Chart,
  index : Int32,
  show : PointsShow,
  space : Double,
  size? : Double,
) -> Bool {
  guard space.is_finite() && space >= 0.0 else { return false }
  self.configure_series_points(index, show, size, Some(space.abs()))
}

///|
fn Chart::configure_series_points(
  self : Chart,
  index : Int32,
  show : PointsShow,
  size : Double?,
  space : Double?,
) -> Bool {
  guard self.bar_width_at(index) is None &&
    index >= 0 &&
    index < self.show_points.length() else {
    return false
  }
  if size is Some(value) && !valid_series_point_size(value, self.dpr) {
    return false
  }
  self.show_points[index] = show
  self.point_sizes[index] = size
  self.point_spaces[index] = space
  true
}

///|
fn valid_series_point_size(size : Double, dpr : Double) -> Bool {
  size > 0.0 && size <= 128.0 && size * dpr <= 256.0
}

///|
/// Replace the data and restore both automatic domains. X must be
/// nondecreasing. The chart owns a copy of the accepted data.
pub fn Chart::set_data(
  self : Chart,
  x : Array[Double],
  values : Array[Array[Sample]],
) -> Unit raise ChartError {
  self.replace_data(x, values, Auto, Auto)
}

///|
/// Replace the data while retaining the requested domains. Automatic domains
/// are recalculated from the replacement data. A rejected update is atomic.
pub fn Chart::set_data_preserving_view(
  self : Chart,
  x : Array[Double],
  values : Array[Array[Sample]],
) -> Unit raise ChartError {
  self.replace_data(x, values, self.x_view, self.y_view)
}

///|
fn Chart::replace_data(
  self : Chart,
  x : Array[Double],
  values : Array[Array[Sample]],
  x_view : Domain,
  y_view : Domain,
) -> Unit raise ChartError {
  guard values.length() == self.series.length() else { raise InvalidData }
  for index, value in x {
    guard value.is_finite() && (index == 0 || x[index - 1] <= value) else {
      raise InvalidData
    }
  }
  for samples in values {
    guard samples.length() == x.length() else { raise InvalidData }
    for sample in samples {
      if sample is Value(value) && !value.is_finite() {
        raise InvalidData
      }
    }
  }
  if self.bar_half_width is Some(half) {
    self.validate_bar_data(x, values, self.bar_series_index, half)
  }
  let next = self.make_layout(
    self.size,
    x,
    values,
    x_view,
    y_view,
    self.series_visible,
  )
  self.x = x.copy()
  self.values = values.map(samples => samples.copy())
  self.series_sample_indices.fill(None)
  self.x_view = x_view
  self.y_view = y_view
  self.current = next
}

///|
/// Read a zero-based raw row in configured series order, regardless of view.
/// The returned array belongs to the caller.
pub fn Chart::sample_at(
  self : Chart,
  index : Int32,
) -> (Double, Array[Sample])? {
  guard index >= 0 && index < self.x.length() else { return None }
  Some((self.x[index], self.values.map(series => series[index])))
}

///|
/// Change both domains atomically. Auto Y gives priority to values inside X.
pub fn Chart::set_view(
  self : Chart,
  x : Domain,
  y : Domain,
) -> Unit raise ChartError {
  let next = self.make_layout(
    self.size,
    self.x,
    self.values,
    x,
    y,
    self.series_visible,
  )
  self.x_view = x
  self.y_view = y
  self.current = next
}

///|
/// Change visibility at a zero-based series index without drawing.
/// Returns true if changed, or false for an out-of-bounds index,
/// an unchanged value, or a rejected layout.
pub fn Chart::set_series_visible(
  self : Chart,
  index : Int32,
  visible : Bool,
) -> Bool {
  guard index >= 0 &&
    index < self.series_visible.length() &&
    self.series_visible[index] != visible else {
    return false
  }
  let series_visible = self.series_visible.copy()
  series_visible[index] = visible
  let next = self.make_layout(
    self.size,
    self.x,
    self.values,
    self.x_view,
    self.y_view,
    series_visible,
  ) catch {
    _ => return false
  }
  self.series_visible = series_visible
  self.current = next
  true
}

///|
/// Resize in CSS pixels using the current DPR, data, and requested domains.
/// A size or layout error leaves the chart unchanged.
pub fn Chart::set_size(
  self : Chart,
  width : Double,
  height : Double,
) -> Unit raise ChartError {
  self.set_size_with_dpr(width, height, self.dpr)
}

///|
/// Resize in CSS pixels and set the DPR, retaining data and requested domains.
/// A size or layout error leaves the chart unchanged.
pub fn Chart::set_size_with_dpr(
  self : Chart,
  width : Double,
  height : Double,
  dpr : Double,
) -> Unit raise ChartError {
  let size = ChartSize::new(
    width,
    height,
    dpr,
    self.x_axis,
    self.y_axis,
    x_axis_visible=self.x_axis_visible,
    y_axis_visible=self.y_axis_visible,
  )
  if dpr != self.dpr {
    validate_axis_dpr(self.x_axis, self.y_axis, dpr)
    if (
        self.x_border_width is Some(width) &&
        !valid_axis_border_width(width, dpr)
      ) ||
      (
        self.y_border_width is Some(width) &&
        !valid_axis_border_width(width, dpr)
      ) {
      raise InvalidAxis
    }
    validate_series_dpr(self.series, dpr)
    for size in self.point_sizes {
      if size is Some(value) && !valid_series_point_size(value, dpr) {
        raise InvalidSeries
      }
    }
  }
  let next = self.make_layout(
    size,
    self.x,
    self.values,
    self.x_view,
    self.y_view,
    self.series_visible,
  )
  self.size = size
  self.dpr = dpr
  self.current = next
}

///|
fn Chart::make_layout(
  self : Chart,
  size : ChartSize,
  x : Array[Double],
  values : Array[Array[Sample]],
  x_view : Domain,
  y_view : Domain,
  series_visible : Array[Bool],
  bars~ : (Int32, Double)? = self.bar_half_width.map(half => {
    (self.bar_series_index, half)
  }),
) -> Layout raise ChartError {
  build_layout(
    size.plot,
    size.plot_css_width,
    size.plot_css_height,
    self.x_axis,
    self.y_axis,
    x,
    values,
    series_visible,
    x_view,
    y_view,
    self.y_auto_range,
    self.span_gaps,
    self.path_styles,
    self.auto_y_from_crossing_segments,
    self.x_label_format,
    self.utc_time_ticks,
    bars,
    self.reverse_y,
    x_axis_visible=self.x_axis_visible,
    y_axis_visible=self.y_axis_visible,
  )
}

///|
/// Return the current plot rectangle in backing-store pixels.
pub fn Chart::plot_box(self : Chart) -> PlotBox {
  self.current.plot
}

///|
/// Read the resolved bounds of the current layout.
pub fn Chart::view_ranges(self : Chart) -> ViewRanges {
  { x_range: self.current.x_range, y_range: self.current.y_range, }
}

///|
/// Return a snapshot that callers may inspect or mutate independently.
pub fn Chart::layout(self : Chart) -> Layout {
  let current = self.current
  {
    ..current,
    x_ticks: current.x_ticks.copy(),
    y_ticks: current.y_ticks.copy(),
    paths: current.paths.map(paths => paths.map(path => path.copy())),
  }
}

///|
fn auto_x(x : Array[Double]) -> Range raise ChartError {
  if x.is_empty() {
    return { min: 0, max: 100, }
  }
  let min = x[0]
  let max = x[x.length() - 1]
  if min == max {
    range_num(min, max, 0.1, true)
  } else {
    { min, max, }
  }
}

///|
fn bar_contact_limit(half : Double) -> Double {
  // Bound the correction to 2^-18 of the width (under 4 ppm), independent
  // of the origin. This still allows decimal steps on Unix-second axes.
  half / 131072.0
}

///|
fn bar_contact_spacing(
  previous : Double,
  center : Double,
  half : Double,
) -> Bool {
  let width = half * 2.0
  let scale = max_num(width, max_num(previous.abs(), center.abs()))
  let spacing_error = (center - previous - width).abs()
  spacing_error <= min_num(bar_contact_limit(half), scale * (2.0 * EPSILON))
}

///|
fn bar_left_edge(
  x : Array[Double],
  index : Int32,
  half : Double,
  previous_index~ : Int32 = index - 1,
) -> Double {
  let center = x[index]
  let left = center - half
  guard previous_index >= 0 else { return left }
  let previous = x[previous_index]
  let right = previous + half
  guard left != right &&
    left < center &&
    (right - left).abs() <= bar_contact_limit(half) else {
    return left
  }
  // Cancellation near zero can move the two endpoints several ULPs even
  // when the measured center spacing is exact.
  if center - previous == half * 2.0 {
    return right
  }
  let upper = max_num(left, right)
  let bits = upper.reinterpret_as_uint64()
  let predecessor = if upper > 0.0 {
    (bits - 1UL).reinterpret_as_double()
  } else if upper < 0.0 {
    (bits + 1UL).reinterpret_as_double()
  } else {
    -1UL.reinterpret_as_double()
  }
  if min_num(left, right) == predecessor &&
    bar_contact_spacing(previous, center, half) {
    right
  } else {
    left
  }
}

///|
fn Chart::validate_bar_data(
  self : Chart,
  x : Array[Double],
  values : Array[Array[Sample]],
  index : Int32,
  half : Double,
) -> Unit raise ChartError {
  if self.series.length() > 1 {
    validate_bands(x, half, mixed_samples=values[index])
  } else {
    validate_bands(x, half)
  }
}

///|
fn validate_bands(
  x : Array[Double],
  half : Double,
  mixed_samples? : Array[Sample],
) -> Unit raise ChartError {
  let width = half * 2.0
  let mut previous_index = -1
  let mut previous_right = @double.neg_infinity
  for index, center in x {
    // Undefined in a mixed chart leaves the slot to the other series. Null and
    // zero still reserve the interval even though they paint nothing.
    if mixed_samples is Some(samples) && samples[index] is Undefined {
      continue
    }
    let left = bar_left_edge(x, index, half, previous_index~)
    let right = center + half
    guard left.is_finite() &&
      right.is_finite() &&
      left < center &&
      center < right &&
      previous_right <= left else {
      raise InvalidData
    }
    // At coarse precision even equal rounded edges can mask a material
    // shortfall in center spacing. Exact center spacing passes at any scale.
    if previous_index >= 0 &&
      previous_right == left &&
      center - x[previous_index] < width &&
      !bar_contact_spacing(x[previous_index], center, half) {
      raise InvalidData
    }
    previous_index = index
    previous_right = right
  }
}

///|
fn bar_y_bounds(
  x : Array[Double],
  samples : Array[Sample],
  half : Double,
  range : Range,
  mixed~ : Bool = false,
) -> Range? {
  let mut min = 0.0
  let mut max = 0.0
  let mut has_value = false
  let mut previous_index = -1
  for index, center in x {
    let sample = samples[index]
    if mixed && sample is Undefined {
      continue
    }
    let left = bar_left_edge(x, index, half, previous_index~)
    if left >= range.max {
      break
    }
    previous_index = index
    if center + half > range.min && sample is Value(y) {
      has_value = true
      if y != 0 {
        min = min_num(min, y)
        max = max_num(max, y)
      }
    }
  }
  if has_value {
    Some({ min, max, })
  } else {
    None
  }
}

///|
fn visible_y_bounds(
  x : Array[Double],
  values : Array[Array[Sample]],
  series_visible : Array[Bool],
  range : Range,
  bar_index : Int32,
) -> Range? {
  let mut bounds : Range? = None
  for series_index, series in values {
    if series_index == bar_index || !series_visible[series_index] {
      continue
    }
    for index, value in series {
      if x[index] < range.min {
        continue
      }
      if x[index] > range.max {
        break
      }
      if value is Value(y) {
        bounds = Some(
          match bounds {
            None => { min: y, max: y, }
            Some(previous) =>
              { min: min_num(previous.min, y), max: max_num(previous.max, y), }
          },
        )
      }
    }
  }
  bounds
}

///|
fn crossing_y_bounds(
  x : Array[Double],
  values : Array[Array[Sample]],
  series_visible : Array[Bool],
  range : Range,
  span_gaps : Array[Bool],
  path_styles : Array[PathStyle],
  bar_index : Int32,
) -> Range? {
  let mut bounds : Range? = None
  for series_index, series in values {
    if series_index == bar_index || !series_visible[series_index] {
      continue
    }
    let span = !span_gaps.is_empty() && span_gaps[series_index]
    let style = if path_styles.is_empty() {
      Linear
    } else {
      path_styles[series_index]
    }
    let mut previous = None
    // No visible series has a Value in the inclusive viewport. Only the
    // last connected Value on the left and first Value on the right can cross.
    for index, sample in series {
      match sample {
        Undefined => ()
        Null if span => ()
        Null => previous = None
        Value(y) if x[index] < range.min => previous = Some(y)
        Value(y) => {
          if x[index] > range.max && previous is Some(left) {
            let (min, max) = match style {
              Linear => (min_num(left, y), max_num(left, y))
              StepAfter => (left, left)
              StepBefore => (y, y)
            }
            bounds = Some(
              match bounds {
                None => { min, max, }
                Some(prior) =>
                  {
                    min: min_num(prior.min, min),
                    max: max_num(prior.max, max),
                  }
              },
            )
          }
          break
        }
      }
    }
  }
  bounds
}

///|
fn y_layout(
  x : Array[Double],
  values : Array[Array[Sample]],
  series_visible : Array[Bool],
  x_range : Range,
  y_view : Domain,
  mode : YAutoRange,
  height : Double,
  spacing : Double,
  span_gaps : Array[Bool],
  path_styles : Array[PathStyle],
  auto_y_from_crossing_segments : Bool,
  bars : (Int32, Double)?,
  show_ticks~ : Bool,
) -> (Range, Array[Tick]) raise ChartError {
  let range = match y_view {
    Explicit(range) => range
    Auto => {
      let bar_index = if bars is Some((index, _)) { index } else { -1 }
      let bar_bounds = match bars {
        Some((index, half)) if series_visible[index] =>
          bar_y_bounds(
            x,
            values[index],
            half,
            x_range,
            mixed=values.length() > 1,
          )
        _ => None
      }
      let line_bounds = match
        visible_y_bounds(x, values, series_visible, x_range, bar_index) {
        None if auto_y_from_crossing_segments =>
          crossing_y_bounds(
            x, values, series_visible, x_range, span_gaps, path_styles, bar_index,
          )
        bounds => bounds
      }
      let bounds = match (bar_bounds, line_bounds) {
        (Some(bar), Some(line)) =>
          Some({
            min: min_num(bar.min, line.min),
            max: max_num(bar.max, line.max),
          })
        // A zero-only bar range needs a visible companion range. On its
        // own it keeps the existing no-data fallback.
        (Some(bar), None) if bar.min != bar.max => Some(bar)
        (_, line) => line
      }
      match bounds {
        None => { min: 0, max: 100, }
        Some(bounds) =>
          match mode {
            Padded => range_num(bounds.min, bounds.max, 0.1, true)
            TickAware => return tick_aware_y(bounds.min, bounds.max, height)
          }
      }
    }
  }
  if show_ticks {
    (range, linear_ticks(range, height, spacing))
  } else {
    guard range.valid() else { raise InvalidRange }
    (range, [])
  }
}

///|
fn build_layout(
  plot : PlotBox,
  width : Double,
  height : Double,
  x_axis : Axis,
  y_axis : Axis,
  x : Array[Double],
  values : Array[Array[Sample]],
  series_visible : Array[Bool],
  x_view : Domain,
  y_view : Domain,
  y_auto_range : YAutoRange,
  span_gaps : Array[Bool],
  path_styles : Array[PathStyle],
  auto_y_from_crossing_segments : Bool,
  x_label_format : XLabelFormat,
  utc_time_ticks : Bool,
  bars : (Int32, Double)?,
  reverse_y : Bool,
  x_axis_visible~ : Bool,
  y_axis_visible~ : Bool,
) -> Layout raise ChartError {
  let x_range = match x_view {
    Auto =>
      match bars {
        Some((index, half)) if !x.is_empty() &&
          (series_visible[index] || values.length() == 1) =>
          { min: x[0] - half, max: x[x.length() - 1] + half, }
        _ => auto_x(x)
      }
    Explicit(range) => range
  }
  guard x_range.valid() else { raise InvalidRange }
  let (y_range, ticks) = y_layout(
    x,
    values,
    series_visible,
    x_range,
    y_view,
    y_auto_range,
    height,
    y_axis.spacing,
    span_gaps,
    path_styles,
    auto_y_from_crossing_segments,
    bars,
    show_ticks=y_axis_visible,
  )
  let x_ticks = if x_axis_visible {
    let time_grid = if utc_time_ticks {
      utc_minute_hour_ticks(x_range, width, x_axis.spacing, x_label_format)
    } else {
      None
    }
    let x_values = match time_grid {
      Some(ticks) => ticks
      None => {
        let ticks = linear_ticks(x_range, width, x_axis.spacing)
        match x_label_format {
          Numeric => ()
          UtcUnixSeconds => format_x_ticks_as_utc(x_range, ticks)
          UtcUnixSecondsDateTime => format_x_ticks_as_utc_date_time(ticks)
        }
        ticks
      }
    }
    x_values.map(tick => {
      value: tick.value,
      label: tick.label,
      position: x_position(plot, x_range, tick.value),
    })
  } else {
    []
  }
  // Decide the Y scale before masking display ticks: TickAware also uses the
  // tick calculation for the auto domain of charts that hide this axis.
  let y_ticks = if y_axis_visible {
    ticks.map(tick => {
      value: tick.value,
      label: tick.label,
      position: y_position(plot, y_range, tick.value, reverse_y~),
    })
  } else {
    []
  }
  let paths = values.mapi((index, samples) => {
    guard !(bars is Some((bar_index, _)) && index == bar_index) &&
      series_visible[index] else {
      return []
    }
    series_paths(
      x,
      samples,
      x_range,
      y_range,
      plot,
      !span_gaps.is_empty() && span_gaps[index],
      reverse_y~,
      path_style=if path_styles.is_empty() {
        Linear
      } else {
        path_styles[index]
      },
    )
  })
  { plot, x_range, y_range, x_ticks, y_ticks, paths, }
}

///|
fn clip_axis(a : Double, b : Double, range : Range) -> (Double, Double)? {
  if (a < range.min && b < range.min) || (a > range.max && b > range.max) {
    return None
  }
  if a == b {
    return Some((0.0, 1.0))
  }
  // Halve first when subtracting extremes would overflow.
  let factor = if (b - a).is_finite() { 1.0 } else { 0.5 }
  let start = a * factor
  let delta = b * factor - start
  let enter = if a < range.min {
    (range.min * factor - start) / delta
  } else if a > range.max {
    (range.max * factor - start) / delta
  } else {
    0.0
  }
  let leave = if b < range.min {
    (range.min * factor - start) / delta
  } else if b > range.max {
    (range.max * factor - start) / delta
  } else {
    1.0
  }
  Some((enter, leave))
}

///|
fn interpolate(a : Double, b : Double, t : Double, range : Range) -> Double {
  let value = if t == 0 {
    a
  } else if t == 1 {
    b
  } else {
    a * (1.0 - t) + b * t
  }
  min_num(range.max, max_num(range.min, value))
}

///|
fn needs_relative_projection(
  a : Double,
  b : Double,
  min : Double,
  span : Double,
) -> Bool {
  // Below a 2^26 origin-to-span ratio, absolute rounding costs only
  // a few parts in 10^8 of the span.
  a != b && (span < 2.2250738585072014e-308 || min.abs() / span >= 67_108_864.0)
}

///|
fn relative_fraction(
  fa : Double,
  fb : Double,
  t : Double,
  endpoint : Double,
  min : Double,
  sole_limit : Bool,
) -> Double {
  let fraction = if t == 0 || fa == fb {
    fa
  } else if t == 1 {
    fb
  } else if sole_limit {
    if endpoint < min {
      0.0
    } else {
      1.0
    }
  } else {
    fa * (1.0 - t) + fb * t
  }
  // A crossing parameter can round to an original endpoint outside the view.
  min_num(1, max_num(0, fraction))
}

///|
fn can_project_free_axis(
  a : Double,
  b : Double,
  range : Range,
  span : Double,
) -> Bool {
  range.min <= a &&
  a <= range.max &&
  range.min <= b &&
  b <= range.max &&
  needs_relative_projection(a, b, range.min, span)
}

///|
priv struct ClippedSegment {
  a : Point
  b : Point
  start : Double
  stop : Double
}

///|
fn clip_segment_details(
  a : Point,
  b : Point,
  x : Range,
  y : Range,
  plot : PlotBox,
  linear : Bool,
  reverse_y~ : Bool = false,
) -> ClippedSegment? {
  guard clip_axis(a.x, b.x, x) is Some((x0, x1)) else { return None }
  guard clip_axis(a.y, b.y, y) is Some((y0, y1)) else { return None }
  let start = max_num(x0, y0)
  let stop = min_num(x1, y1)
  guard start < stop else { return None }
  if linear && (start > 0 || stop < 1) {
    let x_span = x.max - x.min
    let y_span = y.max - y.min
    if needs_relative_projection(a.x, b.x, x.min, x_span) ||
      needs_relative_projection(a.y, b.y, y.min, y_span) {
      let ax = (a.x - x.min) / x_span
      let bx = (b.x - x.min) / x_span
      let ay = (a.y - y.min) / y_span
      let by = (b.y - y.min) / y_span
      let bounded = ax.abs() <= 16 &&
        bx.abs() <= 16 &&
        ay.abs() <= 16 &&
        by.abs() <= 16
      // When both original samples on the free axis are inside the view, its
      // clip interval is [0, 1]. Every interior endpoint then has a sole limit
      // on the other axis, so only the bounded free fractions are interpolated.
      if bounded ||
        can_project_free_axis(a.x, b.x, x, x_span) ||
        can_project_free_axis(a.y, b.y, y, y_span) {
        fn project_relative(t : Double, endpoint : Point, x_limit, y_limit) {
          // Equal parameters can be a rounded tie. Snap only a sole limit.
          let fx = relative_fraction(
            ax,
            bx,
            t,
            endpoint.x,
            x.min,
            t == x_limit && t != y_limit,
          )
          let fy = relative_fraction(
            ay,
            by,
            t,
            endpoint.y,
            y.min,
            t == y_limit && t != x_limit,
          )
          {
            x: plot.left + plot.width * fx,
            y: y_fraction_position(plot, fy, reverse_y),
          }
        }
        return Some({
          a: project_relative(start, a, x0, y0),
          b: project_relative(stop, b, x1, y1),
          start,
          stop,
        })
      }
    }
  }
  fn project(t : Double) {
    let xv = if a.x == b.x { a.x } else { interpolate(a.x, b.x, t, x) }
    let yv = if a.y == b.y { a.y } else { interpolate(a.y, b.y, t, y) }
    { x: x_position(plot, x, xv), y: y_position(plot, y, yv, reverse_y~), }
  }
  Some({ a: project(start), b: project(stop), start, stop, })
}

///|
fn clip_segment(
  a : Point,
  b : Point,
  x : Range,
  y : Range,
  plot : PlotBox,
  linear : Bool,
  reverse_y~ : Bool = false,
) -> (Point, Point)? {
  clip_segment_details(a, b, x, y, plot, linear, reverse_y~).map(segment => {
    (segment.a, segment.b)
  })
}

///|
fn series_paths(
  x : Array[Double],
  samples : Array[Sample],
  x_range : Range,
  y_range : Range,
  plot : PlotBox,
  span_gaps : Bool,
  path_style~ : PathStyle = Linear,
  reverse_y~ : Bool = false,
) -> Array[Array[Point]] {
  let paths : Array[Array[Point]] = []
  let mut active : Array[Point]? = None
  let stepped = !(path_style is Linear)
  fn append_segment(from : Point, to : Point) {
    match clip_segment(from, to, x_range, y_range, plot, !stepped, reverse_y~) {
      Some((a, b)) if a != b =>
        match active {
          Some(path) if path[path.length() - 1] == a => path.push(b)
          _ => {
            let path = [a, b]
            paths.push(path)
            active = Some(path)
          }
        }
      Some(_) if stepped => ()
      _ => active = None
    }
  }
  visit_series_segments(x, samples, span_gaps, path_style, append_segment, () => {
    active = None
  })
  paths
}

///|
fn visit_series_segments(
  x : Array[Double],
  samples : Array[Sample],
  span_gaps : Bool,
  path_style : PathStyle,
  append_segment : (Point, Point) -> Unit,
  break_path : () -> Unit,
) -> Unit {
  let mut previous : Point? = None
  fn append_step(from : Point, corner : Point, to : Point) {
    // Equal X or Y can collapse a leg without interrupting the path.
    if from != corner {
      append_segment(from, corner)
    }
    if corner != to {
      append_segment(corner, to)
    }
  }
  for index, sample in samples {
    match sample {
      Undefined => ()
      Null if span_gaps => ()
      Null => {
        previous = None
        break_path()
      }
      Value(y) => {
        let point = { x: x[index], y, }
        if previous is Some(last) {
          match path_style {
            // Adjacent raw duplicates are a no-op even outside the clip.
            Linear if last == point && samples[index - 1] is Value(_) => ()
            Linear => append_segment(last, point)
            StepAfter => append_step(last, { x: point.x, y: last.y, }, point)
            StepBefore => append_step(last, { x: last.x, y: point.y, }, point)
          }
        }
        previous = Some(point)
      }
    }
  }
}
