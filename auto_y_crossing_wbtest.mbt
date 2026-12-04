///|
fn crossing_chart(
  mode : YAutoRange,
  path_styles~ : Array[PathStyle] = [Linear],
  span_gaps~ : Array[Bool] = [],
) -> Chart raise {
  Chart::new_with_options(
    640,
    360,
    1,
    Axis::new("", 36, 50),
    Axis::new("", 36, 50),
    path_styles.map(_ => { color: @canvas.Color::black(), width: 2, }),
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    y_auto_range=mode,
    path_styles~,
    span_gaps~,
    auto_y_from_crossing_segments=true,
  )
}

///|
fn assert_crossing_scale(
  chart : Chart,
  mode : YAutoRange,
  min : Double,
  max : Double,
) -> Unit raise {
  let layout = chart.layout()
  let height = layout.plot.height / chart.dpr
  let (range, ticks) = match mode {
    Padded => {
      let range = range_num(min, max, 0.1, true)
      (range, linear_ticks(range, height, 50.0))
    }
    TickAware => tick_aware_y(min, max, height)
  }
  assert_true(layout.y_range == range)
  assert_true(
    layout.y_ticks.map(tick => tick.value) == ticks.map(tick => tick.value),
  )
  assert_true(
    layout.y_ticks.map(tick => tick.label) == ticks.map(tick => tick.label),
  )
}

///|
test "crossing Auto Y uses raw endpoints and preserves padded and tick-aware ticks" {
  let view = Explicit({ min: 25, max: 75, })
  for mode in [Padded, TickAware] {
    for
      (style, low, high) in [
        (Linear, 1000.0, 2000.0),
        (StepAfter, 1000.0, 1000.0),
        (StepBefore, 2000.0, 2000.0),
      ] {
      let chart = crossing_chart(mode, path_styles=[style])
      chart.set_data([0, 0, 100, 100], [
        [Value(9000), Value(1000), Value(2000), Value(8000)],
      ])
      chart.set_view(view, Auto)
      assert_crossing_scale(chart, mode, low, high)
      let layout = chart.layout()
      let (start, end) = match style {
        Linear => (1250.0, 1750.0)
        StepAfter => (1000.0, 1000.0)
        StepBefore => (2000.0, 2000.0)
      }
      assert_true(
        layout.paths ==
        [
          [
            [
              {
                x: layout.plot.left,
                y: y_position(layout.plot, layout.y_range, start),
              },
              {
                x: layout.plot.left + layout.plot.width,
                y: y_position(layout.plot, layout.y_range, end),
              },
            ],
          ],
        ],
      )
      assert_true(chart.nearest_x_sample(0) is None)
    }
    let chart = crossing_chart(mode)
    chart.set_data([0, 100], [[Value(-1000), Value(-2000)]])
    chart.set_view(view, Auto)
    assert_crossing_scale(chart, mode, -2000, -1000)
    chart.set_size_with_dpr(520, 200, 2)
    assert_crossing_scale(chart, mode, -2000, -1000)
  }
}

///|
test "crossing Auto Y respects gaps and cannot use values entirely outside on one side" {
  let view = Explicit({ min: 25, max: 75, })
  for mode in [Padded, TickAware] {
    for span in [false, true] {
      let chart = crossing_chart(mode, span_gaps=[span])
      chart.set_data([0, 25, 50, 75, 100], [
        [Value(1000), Undefined, Null, Undefined, Value(2000)],
      ])
      chart.set_view(view, Auto)
      if span {
        assert_crossing_scale(chart, mode, 1000, 2000)
      } else {
        assert_true(chart.view_ranges().y_range == { min: 0, max: 100, })
        assert_true(chart.layout().paths == [[]])
      }
      assert_true(chart.sample_at(1) == Some((25.0, [Undefined])))
      assert_true(chart.sample_at(2) == Some((50.0, [Null])))
      assert_true(
        chart.nearest_x_sample(chart.size.plot_css_width / 2) == Some((2, 50.0)),
      )
      chart.set_data_preserving_view([0, 50, 100], [
        [Value(1000), Undefined, Value(2000)],
      ])
      assert_crossing_scale(chart, mode, 1000, 2000)
      for x in [[-300.0, -200.0], [100.0, 200.0], [0.0, 0.0]] {
        chart.set_data_preserving_view(x, [[Value(1000), Value(2000)]])
        assert_true(chart.view_ranges().y_range == { min: 0, max: 100, })
      }
    }
  }
}

///|
test "crossing Auto Y aggregates visible series only after inclusive values are exhausted" {
  let view = Explicit({ min: 25, max: 75, })
  let explicit = { min: -5.0, max: 5.0, }
  let x = [0.0, 25.0, 75.0, 100.0]
  let a = [Value(1000), Undefined, Undefined, Value(2000)]
  let b = [Value(-4000), Undefined, Undefined, Value(-3000)]
  for mode in [Padded, TickAware] {
    let chart = crossing_chart(mode, path_styles=[Linear, StepBefore])
    chart.set_view(view, Auto)
    for (left, right) in [(Value(15), Undefined), (Undefined, Value(15))] {
      chart.set_data_preserving_view(x, [a, [b[0], left, right, b[3]]])
      assert_crossing_scale(chart, mode, 15, 15)
    }
    chart.set_data_preserving_view(x, [a, b])
    assert_crossing_scale(chart, mode, -3000, 2000)
    assert_true(chart.set_series_visible(0, false))
    assert_crossing_scale(chart, mode, -3000, -3000)
    assert_true(chart.set_series_visible(1, false))
    assert_true(chart.view_ranges().y_range == { min: 0, max: 100, })
    assert_true(chart.set_series_visible(0, true))
    assert_crossing_scale(chart, mode, 1000, 2000)
    chart.set_view(view, Explicit(explicit))
    assert_true(chart.set_series_visible(1, true))
    chart.set_data_preserving_view(x, [a, b])
    assert_true(chart.view_ranges().y_range == explicit)
  }
}
