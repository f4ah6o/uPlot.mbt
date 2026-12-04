///|
test "resize recomputes tick-aware Y while retaining the requested domains" {
  let chart = Chart::new_with_options(
    640,
    360,
    1.3,
    Axis::new("X", 28, 50),
    Axis::new("Y", 56, 30),
    [{ color: @canvas.Color::black(), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    y_auto_range=TickAware,
  )
  let x = [0.0, 1.0, 2.0, 3.0, 4.0]
  let values = [Value(100.0), Value(0.0), Value(5.0), Value(10.0), Value(100.0)]
  chart.set_data(x, [values])
  chart.set_view(Explicit({ min: 1, max: 3, }), Auto)
  let original = chart.layout()
  assert_true(original.y_range == { min: 0, max: 12, })
  let view = chart.view_ranges()
  assert_true(view == { x_range: original.x_range, y_range: original.y_range, })
  let failed = try {
    chart.set_view(Auto, Explicit({ min: 1, max: 0, }))
    false
  } catch {
    InvalidRange => true
    _ => false
  }
  assert_true(failed)
  assert_true(chart.view_ranges() == view)
  x[1] = 50
  values[3] = Value(90)

  chart.set_size(301.25, 200.75)
  let resized = chart.layout()
  assert_true(resized.x_range == original.x_range)
  assert_true(resized.y_range == { min: 0, max: 15, })
  assert_true(
    chart.view_ranges() == { x_range: view.x_range, y_range: resized.y_range, },
  )
  assert_true(view.y_range == { min: 0, max: 12, })
  assert_eq(resized.y_ticks.map(tick => tick.value), [0, 5, 10, 15])
  assert_true(resized.x_ticks.length() < original.x_ticks.length())
  assert_eq(chart.val_to_pos(3, X), 197.25)
  assert_eq(chart.val_to_pos(0, Y), 124.75)
  assert_eq(chart.pos_to_val(197.25, X), 3)
  assert_eq(chart.pos_to_val(124.75, Y), 0)
  let { left, top, width, height, } = resized.plot
  assert_eq(width, 197.25 * 1.3)
  assert_eq(height, 124.75 * 1.3)
  assert_eq(chart.val_to_pos(3, X, canvas=true), left + width)
  assert_eq(chart.val_to_pos(0, Y, canvas=true), top + height)
  assert_eq(chart.pos_to_val(left + width, X, canvas=true), 3)
  assert_eq(chart.pos_to_val(top + height, Y, canvas=true), 0)
  assert_eq(resized.paths[0][0][1].x, chart.val_to_pos(2, X, canvas=true))
  assert_eq(resized.paths[0][0][1].y, chart.val_to_pos(5, Y, canvas=true))
  let raster = chart.draw()
  assert_eq((raster.width, raster.height), (392, 261))

  chart.set_view(Explicit(resized.x_range), Explicit(resized.y_range))
  chart.set_size(640, 360)
  assert_true(chart.layout().y_range == resized.y_range)
  chart.set_data([10, 20], [[Value(0), Value(10)]])
  chart.set_size(301.25, 200.75)
  assert_true(chart.layout().x_range == { min: 10, max: 20, })
  assert_true(chart.layout().y_range == resized.y_range)
}

///|
test "size validation and layout failures preserve the raster and geometry" {
  let chart = coordinate_test_chart(1.1)
  chart.set_data([0, 1], [[Value(1), Value(2)]])
  let before = @json.ToJson::to_json(chart.layout())
  let raster = chart.draw()
  for
    (width, height) in [
      (104.0, 200.0),
      (300.0, 76.0),
      (5000.0, 5000.0),
      (0.0 / 0.0, 200.0),
      (300.0, 1.0 / 0.0),
    ] {
    let failed = try {
      chart.set_size(width, height)
      false
    } catch {
      InvalidSize => true
      _ => false
    }
    assert_true(failed)
    assert_true(@json.ToJson::to_json(chart.layout()) == before)
  }
  let after = chart.draw()
  assert_eq((after.width, after.height), (raster.width, raster.height))
  assert_true(after.pixels == raster.pixels)

  let axis = Axis::new("", 0, 50)
  let tall = Chart::new_with_options(
    1024,
    2000,
    0.001,
    axis,
    axis,
    [{ color: @canvas.Color::black(), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    y_auto_range=TickAware,
  )
  let failed = try {
    tall.set_size(900, 2000)
    false
  } catch {
    InvalidSize => true
    _ => false
  }
  assert_true(failed)
  tall.set_data([0, 1], [[Value(0), Value(2)]])
  let before = @json.ToJson::to_json(tall.layout())
  let raster = tall.draw()
  let failed = try {
    tall.set_size(1024, 10_000_100)
    false
  } catch {
    InvalidAxis => true
    _ => false
  }
  assert_true(failed)
  assert_true(@json.ToJson::to_json(tall.layout()) == before)
  let after = tall.draw()
  assert_eq((after.width, after.height), (raster.width, raster.height))
  assert_true(after.pixels == raster.pixels)
}

///|
test "identical CSS dimensions preserve ticks and raster at fractional DPR" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let chart = Chart::new(
    354,
    180,
    1.1,
    Axis::new("X", 28, 50),
    Axis::new("Y", 56, 30),
    [],
    font,
  )
  let before = @json.ToJson::to_json(chart.layout())
  let raster = chart.draw()
  chart.set_size(354, 180)
  assert_true(@json.ToJson::to_json(chart.layout()) == before)
  let after = chart.draw()
  assert_eq((after.width, after.height), (raster.width, raster.height))
  assert_true(after.pixels == raster.pixels)
}

///|
test "identical CSS dimensions remain valid at the maximum tick density" {
  let chart = Chart::new(
    225,
    180,
    1.1,
    Axis::new("X", 28, 0.00121),
    Axis::new("Y", 56, 30),
    [],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
  )
  let tick_count = chart.current.x_ticks.length()
  chart.set_size(225, 180)
  assert_eq(chart.current.x_ticks.length(), tick_count)
}

///|
test "the rounded backing store must fit the pixel budget" {
  let x_axis = Axis::new("X", 28, 50)
  let y_axis = Axis::new("Y", 56, 30)
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let failed = try {
    ignore(Chart::new(4096.5, 4095.5, 1, x_axis, y_axis, [], font))
    false
  } catch {
    InvalidSize => true
    _ => false
  }
  assert_true(failed)

  let chart = Chart::new(640, 360, 1, x_axis, y_axis, [], font)
  let before = @json.ToJson::to_json(chart.layout())
  let failed = try {
    chart.set_size(4096.5, 4095.5)
    false
  } catch {
    InvalidSize => true
    _ => false
  }
  assert_true(failed)
  assert_true(@json.ToJson::to_json(chart.layout()) == before)
  chart.set_size(4096, 4096)
  assert_eq((chart.size.pixel_width, chart.size.pixel_height), (4096, 4096))
}

///|
test "live DPR and layout match a fresh chart, including retained zoom and visibility" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let x_axis = Axis::new("X", 28, 50)
  let y_axis = Axis::new("Y", 56, 30)
  let series = [
    { color: @canvas.Color::black(), width: 2.0, },
    { color: @canvas.Color::black(), width: 2.0, },
  ]
  let x = [0.0, 1.0, 2.0, 3.0, 4.0]
  let values = [
    [Value(100), Value(0), Null, Value(10), Value(100)],
    [Value(100), Value(100), Undefined, Value(100), Value(100)],
  ]
  let view = Explicit({ min: 1, max: 3, })
  let make = (width, height, dpr) => {
    let chart = Chart::new_with_options(
      width,
      height,
      dpr,
      x_axis,
      y_axis,
      series,
      font,
      y_auto_range=TickAware,
    )
    chart.set_data(x, values)
    chart.set_view(view, Auto)
    assert_true(chart.set_series_visible(1, false))
    chart
  }
  let chart = make(480, 240, 1)
  for dpr in [1.25, 2.0, 1.0] {
    chart.set_size_with_dpr(480, 240, dpr)
    let fresh = make(480, 240, dpr)
    assert_eq(chart.dpr, dpr)
    assert_eq(chart.nearest_x_sample(chart.val_to_pos(2, X)), Some((2, 2.0)))
    assert_true(chart.sample_at(2) == Some((2.0, [Null, Undefined])))
    assert_true(
      @json.ToJson::to_json(chart.layout()) ==
      @json.ToJson::to_json(fresh.layout()),
    )
    let actual = chart.draw()
    let expected = fresh.draw()
    assert_eq((actual.width, actual.height), (expected.width, expected.height))
    assert_true(actual.pixels == expected.pixels)
  }
  chart.set_size_with_dpr(480, 240, 1.25)
  chart.set_size(420.25, 200.5)
  let before = @json.ToJson::to_json(chart.layout())
  let raster = chart.draw()
  let invalid_axis = try {
    chart.set_size_with_dpr(110, 80, 22)
    false
  } catch {
    InvalidAxis => true
    _ => false
  }
  let invalid_size = try {
    chart.set_size_with_dpr(420.25, 200.5, 0)
    false
  } catch {
    InvalidSize => true
    _ => false
  }
  assert_true(invalid_axis && invalid_size)
  assert_true(@json.ToJson::to_json(chart.layout()) == before)
  assert_eq(chart.dpr, 1.25)
  let after = chart.draw()
  assert_eq((after.width, after.height), (525, 251))
  assert_true(after.pixels == raster.pixels)
}

///|
test "set_size keeps its public function type and uses the live DPR" {
  let resize : (Chart, Double, Double) -> Unit raise ChartError = Chart::set_size
  let chart = coordinate_test_chart(1)
  chart.set_size_with_dpr(480, 240, 1.25)
  resize(chart, 420.25, 200.5)
  let raster = chart.draw()
  assert_eq((raster.width, raster.height), (525, 251))
}
