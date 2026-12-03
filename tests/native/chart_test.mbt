///|
async test "updates are atomic and own their inputs" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let chart = @uplot.Chart::new(
    640,
    360,
    2,
    @uplot.Axis::new("Time", 28, 50),
    @uplot.Axis::new("Value", 56, 30),
    [{ color: @canvas.Color::black(), width: 2, }],
    font,
  )
  let x = [0.0, 1.0, 2.0, 3.0, 4.0]
  let values : Array[@uplot.Sample] = [
    Value(1),
    Undefined,
    Value(2),
    Null,
    Value(100),
  ]
  chart.set_data(x, [values])
  chart.set_view(Explicit({ min: 0.5, max: 3.5, }), Auto)
  let zoom = chart.layout()
  assert_true(zoom.paths[0].length() == 1)
  assert_true(zoom.paths[0][0].length() == 2)
  assert_true(zoom.y_range.max == 4.0)
  x[2] = 900
  values[2] = Value(900)
  zoom.paths[0].clear()
  chart.set_view(Explicit({ min: 0.5, max: 3.5, }), Auto)
  assert_true(chart.layout().paths[0].length() == 1)
  let old = chart.layout()
  for
    (bad_x, bad_y) in [
      ([0.0, 1.0], [[@uplot.Sample::Value(4.0)]]),
      ([2.0, 1.0], [[@uplot.Sample::Value(3.0), @uplot.Sample::Value(4.0)]]),
      ([0.0 / 0.0], [[@uplot.Sample::Value(4.0)]]),
      ([0.0], [[@uplot.Sample::Value(1.0 / 0.0)]]),
    ] {
    let rejected = try {
      chart.set_data(bad_x, bad_y)
      false
    } catch {
      @uplot.InvalidData => true
      _ => false
    }
    assert_true(rejected)
    assert_true(chart.layout().x_range == old.x_range)
    assert_true(chart.layout().paths == old.paths)
  }
  let rejected = try {
    chart.set_view(Auto, Explicit({ min: 10, max: 1, }))
    false
  } catch {
    @uplot.InvalidRange => true
    _ => false
  }
  assert_true(rejected)
  assert_true(chart.layout().x_range == old.x_range)
  assert_true(chart.layout().y_range == old.y_range)
  chart.set_data([0.0, 4.0], [
    [@uplot.Sample::Value(3.0), @uplot.Sample::Value(10.0)],
  ])
  assert_true(chart.layout().x_range == { min: 0, max: 4, })
  assert_true(chart.layout().y_range.max > 10)
}
