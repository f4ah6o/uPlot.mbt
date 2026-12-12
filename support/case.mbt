///|
pub struct Case {
  width : Double
  height : Double
  dpr : Double
  x_axis : @uplot.Axis
  y_axis : @uplot.Axis
  priv x_axis_visible : Bool
  priv y_axis_visible : Bool
  priv x_grid_visible : Bool
  priv y_grid_visible : Bool
  priv x_border_visible : Bool
  priv y_border_visible : Bool
  priv x_border_stroke : @canvas.Color?
  priv y_border_stroke : @canvas.Color?
  priv x_border_width : Double?
  priv y_border_width : Double?
  priv x_ticks_visible : Bool
  priv y_ticks_visible : Bool
  priv x_tick_size : Double?
  priv y_tick_size : Double?
  priv reverse_y : Bool
  series : Array[@uplot.Series]
  y_auto_range : @uplot.YAutoRange
  priv auto_y_from_crossing_segments : Bool
  priv hide_overlapping_x_labels : Bool
  priv x_label_format : @uplot.XLabelFormat
  priv utc_time_ticks : Bool
  span_gaps : Array[Bool]
  path_styles : Array[@uplot.PathStyle]
  priv line_dashes : Array[@uplot.LineDash?]
  priv bar_series_index : Int32
  priv bar_width_x : Double?
  priv fills : Array[@canvas.Color?]
  priv fill_baselines : Array[Double]
  show_isolated_points : Array[Bool]
  priv points : Array[(@uplot.PointsShow, Double?, Double?)]
  operations : Array[Operation]
}

///|
pub enum Operation {
  Data(Array[Double], Array[Array[@uplot.Sample]])
  View(@uplot.Domain, @uplot.Domain)
  Resize(Double, Double)
}

///|
priv suberror InvalidFixture {
  InvalidFixture(String)
}

///|
fn optional_field(object : Json, name : String) -> Json? {
  if object is Object(fields) {
    fields.get(name)
  } else {
    None
  }
}

///|
fn field(object : Json, name : String) -> Json raise InvalidFixture {
  guard optional_field(object, name) is Some(value) else {
    raise InvalidFixture("missing field: " + name)
  }
  value
}

///|
fn optional_bool(object : Json, name : String) -> Bool raise InvalidFixture {
  match optional_field(object, name) {
    None | Some(False) => false
    Some(True) => true
    _ => raise InvalidFixture("invalid " + name)
  }
}

///|
fn number(json : Json) -> Double raise InvalidFixture {
  guard json is Number(value, ..) else {
    raise InvalidFixture("expected number")
  }
  value
}

///|
fn str(json : Json) -> String raise InvalidFixture {
  guard json is String(value) else { raise InvalidFixture("expected string") }
  value
}

///|
fn items(json : Json) -> Array[Json] raise InvalidFixture {
  guard json is Array(values) else { raise InvalidFixture("expected array") }
  values
}

///|
fn axis(json : Json) -> @uplot.Axis raise InvalidFixture {
  {
    title: str(field(json, "title")),
    size: number(field(json, "size")),
    title_size: number(field(json, "titleSize")),
    spacing: number(field(json, "spacing")),
    font_size: number(field(json, "fontSize")),
  }
}

///|
fn axis_visible(axis : Json, name : String) -> Bool raise InvalidFixture {
  match optional_field(axis, "show") {
    None | Some(True) => true
    Some(False) => false
    _ => raise InvalidFixture("invalid " + name + ".show")
  }
}

///|
fn axis_part_visible(
  axis : Json,
  name : String,
  default~ : Bool = true,
) -> Bool raise InvalidFixture {
  match optional_field(axis, name) {
    None => default
    Some(Object(part)) =>
      match part.get("show") {
        None => default
        Some(True) => true
        Some(False) => false
        _ => raise InvalidFixture("invalid " + name + ".show")
      }
    _ => raise InvalidFixture("invalid " + name)
  }
}

///|
fn axis_border_stroke(axis : Json) -> @canvas.Color? raise {
  guard optional_field(axis, "border") is Some(Object(border)) else {
    return None
  }
  match border.get("stroke") {
    None => None
    Some(String(stroke)) => Some(@canvas.Color::parse(stroke))
    _ => raise InvalidFixture("invalid border.stroke")
  }
}

///|
fn axis_border_width(axis : Json, dpr : Double) -> Double? raise InvalidFixture {
  guard optional_field(axis, "border") is Some(Object(border)) else {
    return None
  }
  match border.get("width") {
    None => None
    Some(Number(width, ..)) if @uplot.valid_axis_border_width(width, dpr) =>
      Some(width)
    _ => raise InvalidFixture("invalid border.width")
  }
}

///|
fn axis_tick_size(axis : Json) -> Double? raise InvalidFixture {
  guard optional_field(axis, "ticks") is Some(Object(ticks)) else {
    return None
  }
  match ticks.get("size") {
    None => None
    Some(Number(size, ..)) if size >= 0.0 && size <= 128.0 => Some(size)
    _ => raise InvalidFixture("invalid ticks.size")
  }
}

///|
fn series_points(
  style : Json,
  dpr : Double,
) -> (@uplot.PointsShow, Double?, Double?) raise InvalidFixture {
  match optional_field(style, "points") {
    None => (Off, None, None)
    Some(Object(part)) => {
      for key, _ in part {
        if key != "show" && key != "size" && key != "space" {
          raise InvalidFixture("invalid points field")
        }
      }
      let show : @uplot.PointsShow = match part.get("show") {
        None | Some(False) => Off
        Some(True) => On
        Some(String("auto")) => ByDensity
        _ => raise InvalidFixture("invalid points.show")
      }
      let size = match part.get("size") {
        None => None
        Some(Number(value, ..)) if value > 0.0 &&
          value <= 128.0 &&
          value * dpr <= 256.0 => Some(value)
        _ => raise InvalidFixture("invalid points.size")
      }
      let space = match part.get("space") {
        None => None
        Some(Number(value, ..)) if value.is_finite() && value >= 0.0 =>
          Some(value)
        _ => raise InvalidFixture("invalid points.space")
      }
      (show, size, space)
    }
    _ => raise InvalidFixture("invalid points")
  }
}

///|
fn domain(json : Json) -> @uplot.Domain raise InvalidFixture {
  match json {
    Null => Auto
    Array([Number(min, ..), Number(max, ..)]) => Explicit({ min, max, })
    _ => raise InvalidFixture("invalid domain")
  }
}

///|
fn sample(json : Json) -> @uplot.Sample raise InvalidFixture {
  match json {
    Null => Null
    Number(value, ..) => Value(value)
    Object(_) if field(json, "kind") == Json::string("undefined") => Undefined
    _ => raise InvalidFixture("invalid sample")
  }
}

///|
fn data_fields(
  json : Json,
) -> (Array[Double], Array[Array[@uplot.Sample]]) raise InvalidFixture {
  let x = items(field(json, "x")).map(number)
  let y = items(field(json, "series")).map(values => items(values).map(sample))
  (x, y)
}

///|
#cfg(any(target="js", target="wasm-gc"))
pub fn parse_runtime_data(
  text : String,
) -> (Array[Double], Array[Array[@uplot.Sample]]) raise {
  data_fields(@json.parse(text))
}

///|
fn operation(json : Json) -> Operation raise InvalidFixture {
  match str(field(json, "kind")) {
    "data" => {
      let (x, y) = data_fields(json)
      Data(x, y)
    }
    "view" => View(domain(field(json, "x")), domain(field(json, "y")))
    "resize" =>
      Resize(number(field(json, "width")), number(field(json, "height")))
    _ => raise InvalidFixture("unknown operation")
  }
}

///|
pub fn Case::parse(text : String) -> Case raise {
  let config = @json.parse(text)
  let styles = items(field(config, "series"))
  let y_auto_range : @uplot.YAutoRange = match
    optional_field(config, "yAutoRange") {
    None | Some(String("padded")) => Padded
    Some(String("tickAware")) => TickAware
    _ => raise InvalidFixture("invalid yAutoRange")
  }
  let x_label_format : @uplot.XLabelFormat = match
    optional_field(config, "xLabelFormat") {
    None | Some(String("numeric")) => Numeric
    Some(String("utcUnixSeconds")) => UtcUnixSeconds
    Some(String("utcUnixSecondsDateTime")) => UtcUnixSecondsDateTime
    _ => raise InvalidFixture("invalid xLabelFormat")
  }
  let mut bar_series_index = -1
  let mut bar_width_x = None
  let mixed = styles.length() > 1
  for index, style in styles {
    if optional_field(style, "pathStyle") is Some(String("bars")) {
      guard bar_width_x is None else {
        raise InvalidFixture("only one bar series is supported")
      }
      let width = number(field(style, "barWidthX"))
      guard width.is_finite() && width / 2.0 > 0 else {
        raise InvalidFixture("invalid barWidthX")
      }
      if mixed && style is Object(fields) {
        for key, _ in fields {
          match key {
            "color" | "width" | "pathStyle" | "barWidthX" | "fill" => ()
            _ => raise InvalidFixture("unsupported mixed bar option: " + key)
          }
        }
      }
      if optional_field(style, "points") is Some(Object(points)) {
        for key in ["size", "space"] {
          if points.get(key) is Some(_) {
            raise InvalidFixture(
              "points." + key + " is only supported for line series",
            )
          }
        }
      }
      bar_series_index = index
      bar_width_x = Some(width)
    }
  }
  let single_bar = bar_width_x is Some(_) && !mixed
  let path_styles : Array[@uplot.PathStyle] = if single_bar {
    []
  } else {
    styles.mapi((index, style) => {
      if bar_width_x is Some(_) &&
        index != bar_series_index &&
        style is Object(fields) {
        for key, _ in fields {
          match key {
            "color"
            | "width"
            | "pathStyle"
            | "spanGaps"
            | "dash"
            | "showIsolatedPoints"
            | "points"
            | "fill"
            | "fillTo" => ()
            _ => raise InvalidFixture("unsupported mixed line option: " + key)
          }
        }
      }
      match optional_field(style, "pathStyle") {
        None | Some(String("linear")) => Linear
        Some(String("bars")) if index == bar_series_index => Linear
        Some(String("stepAfter")) => StepAfter
        Some(String("stepBefore")) => StepBefore
        _ => raise InvalidFixture("invalid pathStyle")
      }
    })
  }
  let line_dashes : Array[@uplot.LineDash?] = styles.mapi((index, style) => {
    match optional_field(style, "dash") {
      None => None
      Some(Array([Number(on, ..), Number(off, ..)])) if index !=
        bar_series_index &&
        on > 0 &&
        off > 0 &&
        (on + off).is_finite() &&
        on + off > on &&
        on + off > off => Some({ on, off, })
      _ => raise InvalidFixture("invalid dash")
    }
  })
  let dpr = number(field(config, "dpr"))
  let points = if single_bar {
    []
  } else {
    styles.mapi((index, style) => {
      if index == bar_series_index {
        (@uplot.PointsShow::Off, None, None)
      } else {
        series_points(style, dpr)
      }
    })
  }
  let fill_baselines = if single_bar {
    []
  } else {
    styles.mapi((index, style) => {
      if index == bar_series_index {
        return 0.0
      }
      match optional_field(style, "fillTo") {
        None => 0.0
        Some(Number(value, ..)) if value.is_finite() => value
        _ => raise InvalidFixture("invalid fillTo")
      }
    })
  }
  let mut fills : Array[@canvas.Color?] = []
  for index, style in styles {
    if optional_field(style, "fill") is Some(value) {
      let color = @canvas.Color::parse(str(value))
      if fills.is_empty() {
        fills = Array::make(styles.length(), None)
      }
      fills[index] = Some(color)
    }
  }
  let width = number(field(config, "width"))
  let height = number(field(config, "height"))
  let x_axis_json = field(config, "xAxis")
  let x_axis = axis(x_axis_json)
  let y_axis_json = field(config, "yAxis")
  let y_axis = axis(y_axis_json)
  {
    width,
    height,
    dpr,
    x_axis,
    y_axis,
    x_axis_visible: axis_visible(x_axis_json, "xAxis"),
    y_axis_visible: axis_visible(y_axis_json, "yAxis"),
    x_grid_visible: axis_part_visible(x_axis_json, "grid"),
    y_grid_visible: axis_part_visible(y_axis_json, "grid"),
    x_border_visible: axis_part_visible(x_axis_json, "border", default=false),
    y_border_visible: axis_part_visible(y_axis_json, "border", default=false),
    x_border_stroke: axis_border_stroke(x_axis_json),
    y_border_stroke: axis_border_stroke(y_axis_json),
    x_border_width: axis_border_width(x_axis_json, dpr),
    y_border_width: axis_border_width(y_axis_json, dpr),
    x_ticks_visible: axis_part_visible(x_axis_json, "ticks"),
    y_ticks_visible: axis_part_visible(y_axis_json, "ticks"),
    x_tick_size: axis_tick_size(x_axis_json),
    y_tick_size: axis_tick_size(y_axis_json),
    reverse_y: optional_bool(config, "reverseY"),
    series: styles.map(style => {
      let color = @canvas.Color::parse(str(field(style, "color")))
      { color, width: number(field(style, "width")), }
    }),
    y_auto_range,
    auto_y_from_crossing_segments: optional_bool(
      config, "autoYFromCrossingSegments",
    ),
    hide_overlapping_x_labels: optional_bool(config, "hideOverlappingXLabels"),
    x_label_format,
    utc_time_ticks: optional_bool(config, "utcTimeTicks"),
    span_gaps: styles.map(style => optional_bool(style, "spanGaps")),
    path_styles,
    line_dashes,
    bar_series_index,
    bar_width_x,
    fills,
    fill_baselines,
    show_isolated_points: styles.map(style => {
      optional_bool(style, "showIsolatedPoints")
    }),
    points,
    operations: items(field(config, "operations")).map(operation),
  }
}

///|
pub fn Case::new_chart(self : Case, font : Bytes) -> @uplot.Chart raise {
  let chart = @uplot.Chart::new_with_options(
    self.width,
    self.height,
    self.dpr,
    self.x_axis,
    self.y_axis,
    self.series,
    font,
    y_auto_range=self.y_auto_range,
    span_gaps=self.span_gaps,
    path_styles=self.path_styles,
    line_dashes=self.line_dashes,
    show_isolated_points=self.show_isolated_points,
    auto_y_from_crossing_segments=self.auto_y_from_crossing_segments,
    hide_overlapping_x_labels=self.hide_overlapping_x_labels,
    x_label_format=self.x_label_format,
    utc_time_ticks=self.utc_time_ticks,
    fills=self.fills,
    reverse_y=self.reverse_y,
    x_axis_visible=self.x_axis_visible,
    y_axis_visible=self.y_axis_visible,
  )
  if self.bar_width_x is Some(width) {
    if self.series.length() == 1 {
      chart.enable_bars(width)
    } else {
      chart.enable_series_bars(self.bar_series_index, width)
    }
  }
  for index, baseline in self.fill_baselines {
    if baseline != 0.0 {
      chart.set_series_fill_to(index, baseline)
    }
  }
  for index, (show, size, space) in self.points {
    let updated = match space {
      Some(value) =>
        chart.set_series_points_mode_with_space(index, show, value, size?)
      None if !(show is Off) || size is Some(_) =>
        chart.set_series_points_mode(index, show, size?)
      None => true
    }
    guard updated else { raise InvalidFixture("invalid series points") }
  }
  chart.set_grid_visibility(x=self.x_grid_visible, y=self.y_grid_visible)
  chart.set_border_visibility(x=self.x_border_visible, y=self.y_border_visible)
  chart.set_border_strokes(x=self.x_border_stroke, y=self.y_border_stroke)
  guard chart.set_border_widths(x=self.x_border_width, y=self.y_border_width) else {
    raise InvalidFixture("invalid border.width")
  }
  chart.set_tick_visibility(x=self.x_ticks_visible, y=self.y_ticks_visible)
  guard chart.set_tick_sizes(x?=self.x_tick_size, y?=self.y_tick_size) else {
    raise InvalidFixture("invalid ticks.size")
  }
  chart
}

///|
/// Check a scripted bar case before replacing a chart or writing output.
pub fn Case::validate_bars(self : Case, font : Bytes) -> Unit raise {
  guard self.bar_width_x is Some(_) else { return }
  let chart = self.new_chart(font)
  for index in 0..<self.operations.length() {
    self.apply(chart, index)
  }
}

///|
pub fn Case::apply(
  self : Case,
  chart : @uplot.Chart,
  index : Int32,
) -> Unit raise {
  match self.operations[index] {
    Data(x, y) => chart.set_data(x, y)
    View(x, y) => chart.set_view(x, y)
    Resize(width, height) => chart.set_size(width, height)
  }
}
