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

///|
async test "chart options persist through view and data updates" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let x_axis = @uplot.Axis::new("Time", 28, 50)
  let y_axis = @uplot.Axis::new("Value", 56, 100)
  let style : @uplot.Series = { color: @canvas.Color::black(), width: 2, }
  let spans = [true, false]
  let chart = @uplot.Chart::new_with_options(
    640,
    360,
    2,
    x_axis,
    y_axis,
    [style, style],
    font,
    y_auto_range=TickAware,
    span_gaps=spans,
  )
  let rejected = try {
    ignore(
      @uplot.Chart::new_with_options(
        640,
        360,
        2,
        x_axis,
        y_axis,
        [style, style],
        font,
        span_gaps=[true],
      ),
    )
    false
  } catch {
    @uplot.InvalidSeries => true
    _ => false
  }
  assert_true(rejected)
  spans[0] = false
  spans[1] = true
  let empty = chart.layout()
  let empty_range : @uplot.Range = { min: 0, max: 100, }
  assert_true(empty.y_range == empty_range)
  let fallback = @uplot.linear_ticks(empty_range, 284, 100)
  assert_eq(
    empty.y_ticks.map(tick => tick.value),
    fallback.map(tick => tick.value),
  )

  let values = [@uplot.Sample::Value(0), Null, Undefined, Value(10), Value(100)]
  chart.set_data([0, 1, 2, 3, 4], [values, values])
  let x_view = @uplot.Domain::Explicit({ min: 0, max: 3, })
  chart.set_view(x_view, Auto)
  let automatic = chart.layout()
  assert_true(automatic.y_range == { min: 0, max: 12, })
  assert_eq(automatic.y_ticks.map(tick => tick.value), [0, 2, 4, 6, 8, 10, 12])
  assert_eq(automatic.paths[0].length(), 1)
  assert_true(automatic.paths[1].is_empty())

  let explicit : @uplot.Range = { min: 0, max: 10, }
  chart.set_view(x_view, Explicit(explicit))
  let fallback = @uplot.linear_ticks(explicit, 284, 100)
  assert_eq(
    chart.layout().y_ticks.map(tick => tick.value),
    fallback.map(tick => tick.value),
  )
  chart.set_view(x_view, Auto)
  assert_true(chart.layout().paths == automatic.paths)
  assert_true(chart.layout().y_range == automatic.y_range)

  let too_large = [@uplot.Sample::Value(0), Value(1.0e20)]
  let rejected = try {
    chart.set_data([0, 1], [too_large, too_large])
    false
  } catch {
    @uplot.InvalidRange => true
    _ => false
  }
  assert_true(rejected)
  assert_true(chart.layout().x_range == automatic.x_range)
  assert_true(chart.layout().paths == automatic.paths)
  chart.set_view(x_view, Auto)
  assert_true(chart.layout().y_range == automatic.y_range)
  chart.set_view(Explicit({ min: 1, max: 2, }), Auto)
  assert_true(chart.layout().y_range == empty_range)
}

///|
async test "too many automatic Y intervals reject the update atomically" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let chart = @uplot.Chart::new_with_options(
    1024,
    10_000_100,
    0.001,
    @uplot.Axis::new("", 0, 50),
    @uplot.Axis::new("", 0, 10_000_000),
    [{ color: @canvas.Color::black(), width: 2, }],
    font,
    y_auto_range=TickAware,
  )
  let rejected = try {
    chart.set_data([0, 1], [[@uplot.Sample::Value(0), Value(2)]])
    false
  } catch {
    @uplot.InvalidAxis => true
    _ => false
  }
  assert_true(rejected)
  chart.set_view(Auto, Auto)
  assert_true(chart.layout().x_range == { min: 0, max: 100, })
  assert_true(chart.layout().y_range == { min: 0, max: 100, })
}

///|
async test "path styles are optional, checked, and copied per series" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let x_axis = @uplot.Axis::new("Time", 28, 50)
  let y_axis = @uplot.Axis::new("Value", 56, 30)
  let series : Array[@uplot.Series] = [
    { color: @canvas.Color::black(), width: 2, },
  ]
  let rejected = try {
    ignore(
      @uplot.Chart::new_with_options(
        640,
        360,
        1,
        x_axis,
        y_axis,
        series,
        font,
        path_styles=[StepAfter, StepBefore],
      ),
    )
    false
  } catch {
    @uplot.InvalidSeries => true
    _ => false
  }
  assert_true(rejected)

  let defaults = @uplot.Chart::new(640, 360, 1, x_axis, y_axis, series, font)
  let styles : Array[@uplot.PathStyle] = [StepAfter]
  let stepped = @uplot.Chart::new_with_options(
    640,
    360,
    1,
    x_axis,
    y_axis,
    series,
    font,
    path_styles=styles,
  )
  styles[0] = Linear
  let data = [[@uplot.Sample::Value(1), Value(2)]]
  defaults.set_data([0, 1], data)
  stepped.set_data([0, 1], data)
  guard defaults.layout().paths is [[[start, end]]] else {
    fail("expected the default two-point line")
  }
  assert_true(
    stepped.layout().paths == [[[start, { x: end.x, y: start.y, }, end]]],
  )
}

///|
async test "grid visibility is draw state on an existing Chart" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis = @uplot.Axis::new("", 40, 50)
  let chart = @uplot.Chart::new(320, 192, 1.25, axis, axis, [], font)
  let layout = @json.ToJson::to_json(chart.layout()).stringify()
  let original = chart.draw().to_png()
  chart.set_grid_visibility(x=true, y=true)
  assert_true(chart.draw().to_png() == original)
  chart.set_grid_visibility(x=false, y=true)
  let horizontal = chart.draw().to_png()
  chart.set_grid_visibility(x=true, y=false)
  let vertical = chart.draw().to_png()
  chart.set_grid_visibility(x=false, y=false)
  let neither = chart.draw().to_png()
  assert_true(horizontal != original && vertical != original)
  assert_true(
    horizontal != vertical && neither != horizontal && neither != vertical,
  )
  assert_eq(@json.ToJson::to_json(chart.layout()).stringify(), layout)
  chart.set_grid_visibility(x=true, y=true)
  assert_true(chart.draw().to_png() == original)
}
