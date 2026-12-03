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
