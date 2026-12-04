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
