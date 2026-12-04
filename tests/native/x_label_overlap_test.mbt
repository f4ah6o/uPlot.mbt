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

///|
async test "native JSON date-time labels preserve the long numeric tick grid" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis =
    #|{"title":"","size":40,"titleSize":0,"spacing":70,"fontSize":12}
  fn render(format : String) -> (@uplot.Layout, @canvas.Canvas) raise {
    let config =
      $|{"width":640,"height":230,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"hideOverlappingXLabels":true,"xLabelFormat":"\{format}","series":[{"color":"#005adc","width":2}],"operations":[{"kind":"data","x":[1795824000,1795910400,1795996800,1796083200,1796169600,1796256000,1796342400,1796428800],"series":[[20,23,25,19,18,22,25,20]]}]}
    let prepared = @support.Case::parse(config)
    let chart = prepared.new_chart(font)
    prepared.apply(chart, 0)
    (chart.layout(), chart.draw())
  }
  let (numeric, baseline) = render("numeric")
  let (old_clock, old_frame) = render("utcUnixSeconds")
  assert_eq(@json.ToJson::to_json(old_clock), @json.ToJson::to_json(numeric))
  assert_true(old_frame.pixels == baseline.pixels)
  let (formatted, frame) = render("utcUnixSecondsDateTime")
  assert_eq(formatted.x_ticks.map(tick => (tick.value, tick.label)), [
    (1795900000, "2026-11-28 21:06:40"),
    (1796000000, "2026-11-30 00:53:20"),
    (1796100000, "2026-12-01 04:40:00"),
    (1796200000, "2026-12-02 08:26:40"),
    (1796300000, "2026-12-03 12:13:20"),
    (1796400000, "2026-12-04 16:00:00"),
  ])
  assert_eq(
    formatted.x_ticks.map(tick => (tick.value, tick.position)),
    numeric.x_ticks.map(tick => (tick.value, tick.position)),
  )
  let label_top = (formatted.plot.top + formatted.plot.height + 9)
    .ceil()
    .to_int()
  let split = label_top * 640 * 4
  assert_true(frame.pixels[:split] == baseline.pixels[:split])
  assert_true(frame.pixels[split:] != baseline.pixels[split:])
}
