///|
fn dash_chart(
  x : Array[Double],
  values : Array[Sample],
  dpr : Double,
  span_gaps~ : Bool = false,
  path_style~ : PathStyle = Linear,
  x_domain~ : Range = { min: 0, max: 100, },
  style~ : LineDash = { on: 6, off: 4, },
) -> Chart raise {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 28, 40)
  let chart = Chart::new_with_options(
    124,
    124,
    dpr,
    axis,
    axis,
    [{ color: @canvas.Color::black(), width: 2, }],
    font,
    x_axis_visible=false,
    y_axis_visible=false,
    path_styles=[path_style],
    span_gaps=[span_gaps],
    line_dashes=[Some(style)],
  )
  chart.set_data(x, [values])
  chart.set_view(Explicit(x_domain), Explicit({ min: 0, max: 100, }))
  chart
}

///|
fn assert_dash_run(
  actual : Array[Point],
  expected : Array[Point],
) -> Unit raise {
  assert_eq(actual.map(p => (p.x, p.y)), expected.map(p => (p.x, p.y)))
}

///|
fn dash_positions(chart : Chart, dpr : Double) -> Array[Array[Point]] {
  let plot = chart.current.plot
  chart
  .dashed_paths(0, { on: 6, off: 4, })
  .unwrap()
  .map(run => {
    run.map(point => {
      x: ((point.x - plot.left) / dpr * 1.0e6).round() / 1.0e6,
      y: ((point.y - plot.top) / dpr * 1.0e6).round() / 1.0e6,
    })
  })
}

///|
test "line dash maintains phase through a sloped sample corner and steps" {
  // Plot pixels map 1:1 to the data; the first leg measures 5 CSS px.
  for dpr in [1.0, 2.0] {
    let chart = dash_chart([0, 3, 23], [Value(76), Value(80), Value(80)], dpr)
    let runs = dash_positions(chart, dpr)
    assert_dash_run(runs[0], [
      { x: 0, y: 24, },
      { x: 3, y: 20, },
      { x: 4, y: 20, },
    ])
    assert_dash_run(runs[1], [{ x: 8, y: 20, }, { x: 14, y: 20, }])
    let step = dash_chart(
      [0, 3, 20],
      [Value(80), Value(75), Value(75)],
      dpr,
      path_style=StepAfter,
    )
    assert_dash_run(dash_positions(step, dpr)[0], [
      { x: 0, y: 20, },
      { x: 3, y: 20, },
      { x: 3, y: 23, },
    ])
  }
}

///|
test "line dash jumps past offscreen geometry and restarts only at true gaps" {
  let x = [-17.0, -7.0, 3.0, 5.0, 12.0, 14.0, 24.0]
  let v = [
    Value(60),
    Value(60),
    Undefined,
    Value(60),
    Null,
    Value(60),
    Value(60),
  ]
  for span_gaps in [false, true] {
    let c = dash_chart(x, v, 1, span_gaps~)
    let runs = dash_positions(c, 1)
    if span_gaps {
      assert_dash_run(runs[0], [
        { x: 3, y: 40, },
        { x: 5, y: 40, },
        { x: 9, y: 40, },
      ])
      assert_dash_run(runs[1], [
        { x: 13, y: 40, },
        { x: 14, y: 40, },
        { x: 19, y: 40, },
      ])
    } else {
      assert_dash_run(runs[0], [{ x: 3, y: 40, }, { x: 5, y: 40, }])
      assert_dash_run(runs[1], [{ x: 14, y: 40, }, { x: 20, y: 40, }])
    }
  }
  let far = dash_chart([-1_000_000_007, 42], [Value(60), Value(60)], 1)
  assert_true((dash_positions(far, 1)[0][0].x - 3).abs() < 0.000001)
}

///|
test "line dash bounds dense work without changing layout or solid fallback" {
  let x = [0.0, 100.0]
  let y = [Value(60.0), Value(60.0)]
  let style = { on: 0.000001, off: 0.000001, }
  let chart = dash_chart(x, y, 2, style~)
  assert_true(chart.dashed_paths(0, style) is None)
  let rendered = chart.draw()
  chart.line_dashes[0] = None
  assert_eq(rendered.pixels, chart.draw().pixels)
  let result = try {
    chart.line_dashes[0] = Some({ on: 6, off: 4, })
    chart.enable_bars(2)
    false
  } catch {
    InvalidSeries => true
    _ => false
  }
  assert_true(result)
}
