///|
fn coordinate_test_chart(dpr : Double) -> Chart raise {
  Chart::new(
    501.25,
    320.75,
    dpr,
    Axis::new("X", 28, 50),
    Axis::new("Y", 56, 30),
    [{ color: @canvas.Color::black(), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
  )
}

///|
test "plot box follows the stored layout and keeps fractional backing pixels" {
  let dpr = 1.3
  let chart = coordinate_test_chart(dpr)
  let original = chart.plot_box()
  assert_eq(original.left, 92.0 * dpr)
  assert_eq(original.top, 12.0 * dpr)
  assert_eq(original.width, 397.25 * dpr)
  assert_eq(original.height, 244.75 * dpr)
  let changed = { ..original, left: -1.0, }
  assert_eq(changed.left, -1.0)
  let expected = @json.ToJson::to_json(original)
  chart.set_data([0, 1, 2], [[Value(1), Value(2), Value(3)]])
  assert_true(@json.ToJson::to_json(chart.plot_box()) == expected)
  chart.set_view(Explicit({ min: 0.25, max: 1.75, }), Auto)
  assert_true(@json.ToJson::to_json(chart.plot_box()) == expected)
  assert_true(chart.set_series_visible(0, false))
  assert_true(@json.ToJson::to_json(chart.plot_box()) == expected)
  chart.set_size(301.25, 200.75)
  let resized = chart.plot_box()
  assert_eq(resized.width, 197.25 * dpr)
  assert_eq(resized.height, 124.75 * dpr)
  assert_true(
    @json.ToJson::to_json(resized) == @json.ToJson::to_json(chart.layout().plot),
  )
  assert_eq(original.width, 397.25 * dpr)
}

///|
test "coordinate conversions use plot-relative CSS and canvas pixels" {
  for dpr in [1.0, 2.0, 1.1] {
    let chart = coordinate_test_chart(dpr)
    chart.set_view(
      Explicit({ min: 10, max: 30, }),
      Explicit({ min: -20, max: 60, }),
    )
    for
      (axis, start, span, low, high) in [
        (X, 92.0, 397.25, 10.0, 30.0),
        (Y, 12.0, 244.75, 60.0, -20.0),
      ] {
      for value in [low, high] {
        let backing = chart.val_to_pos(value, axis, canvas=true)
        assert_eq(chart.pos_to_val(backing, axis, canvas=true), value)
      }
      for fraction in [-0.25, 0.0, 0.5, 1.0, 1.25] {
        let value = low + (high - low) * fraction
        let css = span * fraction
        let backing = start * dpr + span * dpr * fraction
        assert_true((chart.val_to_pos(value, axis) - css).abs() < 1.0e-10)
        assert_true(
          (chart.val_to_pos(value, axis, canvas=true) - backing).abs() < 1.0e-10,
        )
        assert_true((chart.pos_to_val(css, axis) - value).abs() < 1.0e-10)
        assert_true(
          (chart.pos_to_val(backing, axis, canvas=true) - value).abs() < 1.0e-10,
        )
      }
    }
    let layout = chart.layout()
    for tick in layout.x_ticks {
      assert_eq(chart.val_to_pos(tick.value, X, canvas=true), tick.position)
    }
    for tick in layout.y_ticks {
      assert_eq(chart.val_to_pos(tick.value, Y, canvas=true), tick.position)
    }
  }
}

///|
test "coordinate conversions immediately follow data replacement and zoom" {
  let chart = coordinate_test_chart(1.3)
  assert_eq(chart.pos_to_val(0, X), 0)
  assert_eq(chart.pos_to_val(0, Y), 100)
  chart.set_data([100, 300], [[Value(10), Value(70)]])
  let layout = chart.layout()
  assert_eq(chart.pos_to_val(0, X), 100)
  assert_eq(
    chart.pos_to_val(layout.plot.top, Y, canvas=true),
    layout.y_range.max,
  )
  chart.set_view(
    Explicit({ min: 120, max: 160, }),
    Explicit({ min: 20, max: 60, }),
  )
  let layout = chart.layout()
  assert_eq(chart.val_to_pos(140, X), 397.25 / 2.0)
  assert_eq(
    chart.val_to_pos(40, Y, canvas=true),
    layout.plot.top + layout.plot.height / 2.0,
  )
  assert_eq(chart.pos_to_val(layout.plot.left, X, canvas=true), 120)
  assert_eq(chart.pos_to_val(0, Y), 60)
  chart.set_data([-40, -20], [[Value(100), Value(200)]])
  let layout = chart.layout()
  assert_eq(chart.pos_to_val(0, X), -40)
  assert_eq(
    chart.pos_to_val(layout.plot.top, Y, canvas=true),
    layout.y_range.max,
  )
  assert_true(chart.pos_to_val(0, Y) > 200)
}

///|
test "coordinate extrapolation handles a finite result across large values" {
  let chart = coordinate_test_chart(1.0)
  chart.set_view(Explicit({ min: -1.5e308, max: -1.0e308, }), Auto)
  let value = 1.0e308
  let position = chart.val_to_pos(value, X)
  assert_true((position / 397.25 - 5.0).abs() < 1.0e-14)
  assert_true((chart.pos_to_val(position, X) / value - 1.0).abs() < 1.0e-14)
}

///|
test "coordinate projection keeps finite huge and subnormal positions and values" {
  let chart = Chart::new_with_options(
    424.0,
    24.5,
    2.0,
    Axis::new("", 28, 50),
    Axis::new("", 56, 30),
    [{ color: @canvas.Color::black(), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    x_axis_visible=false,
    y_axis_visible=false,
    reverse_y=true,
  )
  for
    (span, value) in [
      (0.5, 1.0e308),
      (256.0, 1.0e-322),
      (216.0, @double.max_value),
    ] {
    chart.set_size(424.0, 24.0 + span)
    chart.set_view(Auto, Explicit({ min: 0.0, max: span, }))
    assert_eq(chart.plot_box().height / 2.0, span)
    for signed in [value, -value] {
      assert_eq(chart.val_to_pos(signed, Y), signed)
      assert_eq(chart.pos_to_val(signed, Y), signed)
    }
  }
  chart.set_size(280.0, 280.0)
  let wide = 3.0 * @math.scalbn(1.0, 970)
  let wide_domain = Explicit({ min: wide, max: @double.max_value, })
  chart.set_view(wide_domain, wide_domain)
  for axis in [X, Y] {
    assert_eq(chart.pos_to_val(0.0, axis), wide)
    assert_eq(chart.pos_to_val(256.0, axis), @double.max_value)
  }
  chart.set_size(240.0, 240.0)
  let cancel_domain = Explicit({ min: -@double.max_value, max: 0.0, })
  chart.set_view(cancel_domain, cancel_domain)
  for axis in [X, Y] {
    assert_eq(chart.pos_to_val(432.0, axis), @double.max_value)
  }
  let descending = Chart::new_with_options(
    424.0,
    280.0,
    2.0,
    Axis::new("", 28, 50),
    Axis::new("", 56, 30),
    [{ color: @canvas.Color::black(), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    x_axis_visible=false,
    y_axis_visible=false,
  )
  descending.set_view(Auto, Explicit({ min: -256.0, max: 0.0, }))
  for value in [1.0e-322, -1.0e-322] {
    assert_eq(descending.val_to_pos(-value, Y), value)
    assert_eq(descending.pos_to_val(value, Y), -value)
  }
}

///|
test "nearest X selects visible samples and the earliest duplicate" {
  for dpr in [1.0, 2.0, 1.1] {
    let chart = coordinate_test_chart(dpr)
    let width = 397.25
    assert_eq(chart.nearest_x_sample(0), None)
    chart.set_data([0, 2, 2, 6, 6, 8], [
      [Value(1), Null, Value(3), Undefined, Value(5), Value(6)],
    ])
    chart.set_view(Explicit({ min: 2, max: 6, }), Auto)
    for
      (position, expected) in [
        (0.0, Some((1, 2.0))),
        (width * 0.5 - 1.0e-8, Some((1, 2.0))),
        (width * 0.5, Some((1, 2.0))),
        (width * 0.5 + 1.0e-8, Some((3, 6.0))),
        (width, Some((3, 6.0))),
        (-1.0e-8, None),
        (width + 1.0e-8, None),
        (0.0 / 0.0, None),
        (1.0 / 0.0, None),
        (-1.0 / 0.0, None),
      ] {
      assert_eq(chart.nearest_x_sample(position), expected)
    }
    // At either plot edge a hidden X is closer than the visible X.
    chart.set_view(Explicit({ min: 0.25, max: 7.75, }), Auto)
    assert_eq(chart.nearest_x_sample(0), Some((1, 2.0)))
    assert_eq(chart.nearest_x_sample(width), Some((3, 6.0)))
    chart.set_view(Explicit({ min: 2.25, max: 5.75, }), Auto)
    assert_eq(chart.nearest_x_sample(width * 0.5), None)
    chart.set_view(Explicit({ min: 10, max: 20, }), Auto)
    assert_eq(chart.nearest_x_sample(0), None)
  }
}

///|
test "nearest X follows resize, data replacement, and narrow and large finite ranges" {
  let chart = coordinate_test_chart(1.1)
  chart.set_data([1.0e-18, 3.0e-18], [[Null, Undefined]])
  chart.set_view(Explicit({ min: 0, max: 4.0e-18, }), Auto)
  chart.set_size(320.5, 240.25)
  assert_eq(chart.nearest_x_sample(216.5), Some((1, 3.0e-18)))
  assert_eq(chart.nearest_x_sample(216.500001), None)
  chart.set_data([1.0e308, 1.6e308], [[Null, Undefined]])
  // The sum of the samples overflows, but their visible span is finite.
  assert_eq(chart.nearest_x_sample(54.125), Some((0, 1.0e308)))
  assert_eq(chart.nearest_x_sample(108.25), Some((0, 1.0e308)))
  assert_eq(chart.nearest_x_sample(162.375), Some((1, 1.6e308)))
  chart.set_view(Explicit({ min: -1.7e308, max: -1.0e308, }), Auto)
  assert_eq(chart.nearest_x_sample(216.5), None)
  chart.set_data([-1.0e308, 6.5e307], [[Null, Undefined]])
  chart.set_view(Explicit({ min: -1.6e308, max: -9.0e307, }), Auto)
  // The hidden sample's offset from the visible minimum would overflow.
  assert_eq(chart.nearest_x_sample(216.5), Some((0, -1.0e308)))
  chart.set_data([20], [[Null]])
  assert_eq(chart.nearest_x_sample(0), Some((0, 20.0)))
  chart.set_data([0.1, 0.2], [[Null, Undefined]])
  assert_eq(chart.nearest_x_sample(108.25), Some((0, 0.1)))
  assert_eq(chart.nearest_x_sample(108.250000001), Some((1, 0.2)))
  chart.set_data([], [[]])
  assert_eq(chart.nearest_x_sample(0), None)
}

///|
test "nearest X selects the first sample at a shared CSS position" {
  let chart = coordinate_test_chart(1.0)
  chart.set_size(640, 360)
  chart.set_data([0, 1], [[Null, Undefined]])
  chart.set_view(Explicit({ min: -1.0e16, max: 1.0e16, }), Auto)
  assert_eq(chart.val_to_pos(0, X), 268.0)
  assert_eq(chart.val_to_pos(1, X), 268.0)
  assert_eq(chart.nearest_x_sample(300), Some((0, 0.0)))
}

///|
test "nearest X distinguishes adjacent CSS positions" {
  let chart = coordinate_test_chart(1.0)
  chart.set_size(640, 360)
  let left = 1.0000000000000002
  let right = 1.0000000000000004
  chart.set_data([left, right], [[Null, Undefined]])
  chart.set_view(Explicit({ min: 0, max: 8, }), Auto)
  let left_css = chart.val_to_pos(left, X)
  let right_css = chart.val_to_pos(right, X)
  assert_true(left_css < right_css)
  assert_eq(chart.nearest_x_sample(right_css), Some((1, right)))
}

///|
test "reversed numeric Y projects ascending values downward and survives updates" {
  let dpr = 1.25
  let chart = Chart::new_with_options(
    501.25,
    320.75,
    dpr,
    Axis::new("X", 28, 50),
    Axis::new("Depth", 56, 30),
    [{ color: @canvas.Color::black(), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    reverse_y=true,
  )
  chart.set_data([0, 1, 2], [[Value(4), Value(10), Value(36)]])
  let auto = chart.view_ranges()
  assert_true(auto.y_range.min <= 4 && auto.y_range.max >= 36)
  let domain = Explicit({ min: 0, max: 40, })
  chart.set_view(Explicit({ min: 0, max: 2, }), domain)
  for pass in 0..<2 {
    let { plot, y_ticks, paths, .. } = chart.layout()
    assert_eq(chart.view_ranges().y_range.min, 0)
    assert_eq(chart.view_ranges().y_range.max, 40)
    assert_eq(chart.val_to_pos(0, Y, canvas=true), plot.top)
    assert_eq(chart.val_to_pos(40, Y, canvas=true), plot.top + plot.height)
    assert_eq(chart.val_to_pos(10, Y), plot.height / dpr * 0.25)
    assert_eq(
      chart.val_to_pos(50, Y, canvas=true),
      plot.top + plot.height * 1.25,
    )
    assert_eq(chart.pos_to_val(plot.top, Y, canvas=true), 0)
    assert_eq(chart.pos_to_val(plot.top + plot.height, Y, canvas=true), 40)
    let body = chart.val_to_pos(10, Y, canvas=true)
    assert_true((chart.pos_to_val(body, Y, canvas=true) - 10).abs() < 1.0e-12)
    assert_eq(chart.val_to_pos(0, X, canvas=true), plot.left)
    assert_eq(chart.val_to_pos(2, X, canvas=true), plot.left + plot.width)
    assert_eq(paths[0][0][1].y, body)
    for tick in y_ticks {
      assert_eq(tick.position, chart.val_to_pos(tick.value, Y, canvas=true))
    }
    if pass == 0 {
      chart.set_size(437, 269)
    }
  }
}

///|
test "hidden axes reclaim only their own extent and keep coordinate conversions" {
  let axis = Axis::new("Range", 40, 40)
  let style = [{ color: @canvas.Color::black(), width: 1, }]
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  for
    (show_x, show_y) in [
      (true, true),
      (false, true),
      (true, false),
      (false, false),
    ] {
    let chart = Chart::new_with_options(
      260,
      136,
      1.25,
      axis,
      axis,
      style,
      font,
      x_axis_visible=show_x,
      y_axis_visible=show_y,
    )
    chart.set_data([0, 1, 2, 3], [[Value(14), Value(20), Value(13), Value(28)]])
    chart.set_view(
      Explicit({ min: 0, max: 3, }),
      Explicit({ min: 0, max: 40, }),
    )
    let layout = chart.layout()
    let left = if show_y { 76.0 } else { 12.0 }
    let height = if show_x { 48.0 } else { 112.0 }
    assert_eq(layout.plot.left, left * 1.25)
    assert_eq(layout.plot.width, (248.0 - left) * 1.25)
    assert_eq(layout.plot.height, height * 1.25)
    assert_eq(layout.x_ticks.is_empty(), !show_x)
    assert_eq(layout.y_ticks.is_empty(), !show_y)
    assert_eq(chart.pos_to_val(0, X), 0)
    assert_eq(chart.pos_to_val(0, Y), 40)
    assert_eq(chart.nearest_x_sample(chart.val_to_pos(2, X)), Some((2, 2.0)))
    if !show_x && !show_y {
      chart.set_size(112, 56)
      assert_eq(chart.plot_box().width, 110)
      assert_eq(chart.plot_box().height, 40)
      assert_eq(chart.nearest_x_sample(chart.val_to_pos(2, X)), Some((2, 2.0)))
    }
  }
}
