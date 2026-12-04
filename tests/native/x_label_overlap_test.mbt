///|
async test "native JSON opt-in preserves dense geometry and draws sparse X label pixels" {
  let bytes = @fs.read_binary("fixtures/x-label-overlap.json")
  let source = @utf8.decode(bytes[:])
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  fn render(
    enabled : Bool?,
    spacing : Int32,
  ) -> (@uplot.Layout, @canvas.Canvas) raise {
    let config = @json.parse(source)
    guard config is Object(fields) && fields.get("xAxis") is Some(Object(axis)) else {
      fail("missing X axis")
    }
    if enabled is Some(value) {
      fields["hideOverlappingXLabels"] = @json.ToJson::to_json(value)
    }
    axis["spacing"] = @json.ToJson::to_json(spacing)
    let prepared = @support.Case::parse(config.stringify())
    let chart = prepared.new_chart(font)
    for index in 0..<prepared.operations.length() {
      prepared.apply(chart, index)
    }
    (chart.layout(), chart.draw())
  }
  let (dense_layout, dense) = render(None, 50)
  let (off_layout, off) = render(Some(false), 50)
  let (on_layout, on) = render(Some(true), 50)
  let (sparse_layout, sparse) = render(None, 100)
  assert_eq(
    @json.ToJson::to_json(off_layout),
    @json.ToJson::to_json(dense_layout),
  )
  assert_eq(
    @json.ToJson::to_json(on_layout),
    @json.ToJson::to_json(dense_layout),
  )
  assert_eq(dense_layout.x_ticks.map(tick => tick.position), [
    63, 123, 183, 243, 303,
  ])
  assert_eq(sparse_layout.x_ticks.map(tick => tick.value), [
    1700000000, 1700000002, 1700000004,
  ])
  let split = 161 * 360 * 4
  assert_true(off.pixels == dense.pixels)
  assert_true(on.pixels[:split] == dense.pixels[:split])
  assert_true(on.pixels[split:] == sparse.pixels[split:])
  assert_true(dense.pixels[split:] != sparse.pixels[split:])
}

///|
async test "native X label collision sees only visible rows of the custom font" {
  check_clipped_x_labels(
    160,
    18,
    55,
    40,
    12,
    88.5,
    90.5,
    "fixtures/x-edge-labels.ttf",
    ["89", "90"],
    [(23, 83), (86, 152)],
  )
}

///|
async test "native X label collision ignores the fully clipped Cousine middle tick" {
  check_clipped_x_labels(
    64,
    19,
    20,
    128,
    0,
    0,
    2,
    "vendor/cousine/Cousine-Regular.ttf",
    ["0", "1", "2"],
    [(3, 21), (43, 62)],
  )
}

///|
async test "native X label collision ignores the fully clipped Cousine first tick" {
  check_clipped_x_labels(
    64,
    19,
    40,
    128,
    0,
    210,
    220,
    "vendor/cousine/Cousine-Regular.ttf",
    ["210", "220"],
    [(43, 62)],
  )
}

///|
async fn check_clipped_x_labels(
  width : Int32,
  size : Int32,
  spacing : Int32,
  font_size : Int32,
  y_size : Int32,
  x_min : Double,
  x_max : Double,
  font_path : String,
  labels : Array[String],
  columns : Array[(Int32, Int32)],
) -> Unit {
  let font = @fs.read_binary(font_path)
  let source =
    $|{"width":\{width},"height":100,"dpr":1,"series":[],"operations":[
    $|  {"kind":"view","x":[\{x_min},\{x_max}],"y":[0,4]}
    $|],"xAxis":{"title":"","titleSize":0,"size":\{size},"spacing":\{spacing},"fontSize":\{font_size}},
    $|  "yAxis":{"title":"","titleSize":0,"size":\{y_size},"spacing":\{spacing},"fontSize":12}}
  fn render(enabled : Bool?) -> (@uplot.Layout, @canvas.Canvas) raise {
    let config = @json.parse(source)
    guard config is Object(fields) else { fail("missing chart configuration") }
    if enabled is Some(value) {
      fields["hideOverlappingXLabels"] = @json.ToJson::to_json(value)
    }
    let prepared = @support.Case::parse(config.stringify())
    let chart = prepared.new_chart(font)
    prepared.apply(chart, 0)
    (chart.layout(), chart.draw())
  }
  let (layout, default_frame) = render(None)
  assert_eq(layout.x_ticks.map(tick => tick.label), labels)
  for enabled in [false, true] {
    let (actual_layout, frame) = render(Some(enabled))
    assert_eq(
      @json.ToJson::to_json(actual_layout),
      @json.ToJson::to_json(layout),
    )
    assert_true(frame.pixels == default_frame.pixels, msg="opt-in: \{enabled}")
  }
  let top = (layout.plot.top + layout.plot.height + 9).ceil().to_int()
  for x in 0..<width {
    let mut ink = false
    for y in top..<100 {
      if default_frame.pixels[(y * width + x) * 4] != b'\xff' {
        ink = true
        break
      }
    }
    assert_eq(
      ink,
      columns.any(run => run.0 <= x && x < run.1),
      msg="column \{x}",
    )
  }
}

///|
async test "native JSON UTC X labels preserve geometry and the plot bytes" {
  let bytes = @fs.read_binary("fixtures/x-label-overlap.json")
  let config = @json.parse(@utf8.decode(bytes[:]))
  guard config is Object(fields) else { fail("missing chart configuration") }
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  fn render() -> (@uplot.Layout, @canvas.Canvas) raise {
    let prepared = @support.Case::parse(config.stringify())
    let chart = prepared.new_chart(font)
    for index in 0..<prepared.operations.length() {
      prepared.apply(chart, index)
    }
    (chart.layout(), chart.draw())
  }
  fields["hideOverlappingXLabels"] = @json.ToJson::to_json(true)
  let (numeric, baseline) = render()
  fields["xLabelFormat"] = Json::string("numeric")
  let (explicit, explicit_frame) = render()
  assert_eq(@json.ToJson::to_json(explicit), @json.ToJson::to_json(numeric))
  assert_true(explicit_frame.pixels == baseline.pixels)
  fields["xLabelFormat"] = Json::string("utcUnixSeconds")
  let (utc, frame) = render()
  assert_eq(utc.x_ticks.map(tick => tick.label), [
    "22:13:20", "22:13:21", "22:13:22", "22:13:23", "22:13:24",
  ])
  assert_eq(utc.x_ticks.map(tick => tick.position), [63, 123, 183, 243, 303])
  let restored = {
    ..utc,
    x_ticks: utc.x_ticks.mapi((i, tick) => {
      ..tick,
      label: numeric.x_ticks[i].label,
    }),
  }
  assert_eq(@json.ToJson::to_json(restored), @json.ToJson::to_json(numeric))
  let split = 161 * 360 * 4
  assert_true(frame.pixels[:split] == baseline.pixels[:split])
  assert_true(frame.pixels[split:] != baseline.pixels[split:])
}
