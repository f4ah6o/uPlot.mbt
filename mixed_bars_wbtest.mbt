///|
test "mixed bars and lines combine visible ranges and preserve series order" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let bar = { color: @canvas.Color::rgb(20, 113, 218), width: 2, }
  let line = { color: @canvas.Color::rgb(220, 48, 0), width: 3, }
  let x = [1.0, 2.0, 3.0, 4.0]
  let bars = [Value(-4), Null, Value(12), Value(6)]
  let target = [Value(8), Value(8), Value(8), Value(18)]
  for reverse in [false, true] {
    let (styles, values, bar_index, line_index) = if reverse {
      ([line, bar], [target, bars], 1, 0)
    } else {
      ([bar, line], [bars, target], 0, 1)
    }
    let chart = Chart::new_with_options(
      400,
      200,
      1,
      axis,
      axis,
      styles,
      font,
      x_axis_visible=false,
      y_axis_visible=false,
      auto_y_from_crossing_segments=true,
    )
    chart.enable_series_bars(bar_index, 0.6)
    chart.set_data(x, values)
    let layout = chart.layout()
    assert_true(layout.paths[bar_index].is_empty())
    assert_false(layout.paths[line_index].is_empty())
    assert_true(layout.y_range.min <= -4 && layout.y_range.max >= 18)
    assert_eq((layout.x_range.min, layout.x_range.max), (0.7, 4.3))
    let raster = chart.draw()
    fn rgb(x : Double, y : Double) -> Array[Int32] {
      let col = x_position(layout.plot, layout.x_range, x).floor().to_int()
      let row = y_position(layout.plot, layout.y_range, y, reverse_y=false)
        .floor()
        .to_int()
      let offset = (row * raster.width + col) * 4
      Array::makei(3, i => raster.pixels[offset + i].to_int())
    }
    assert_eq(rgb(3, 8), if reverse { [20, 113, 218] } else { [220, 48, 0] })
    assert_eq(rgb(2.5, 8), [220, 48, 0])
    assert_eq(rgb(2.5, 6), [255, 255, 255])
    assert_false(chart.set_series_points(bar_index, true))
    assert_true(chart.set_series_visible(bar_index, false))
    assert_true(chart.layout().y_range.min > 0)
    assert_eq(
      (chart.layout().x_range.min, chart.layout().x_range.max),
      (1.0, 4.0),
    )
    assert_true(chart.set_series_visible(bar_index, true))
    // The center at 3 is outside the zoom, but its right edge overlaps.
    chart.set_view(Explicit({ min: 3.1, max: 3.5, }), Auto)
    assert_true(chart.layout().y_range.min <= 0)
    assert_true(chart.set_series_visible(line_index, false))
    assert_true(
      chart.layout().y_range.max >= 12 && chart.layout().y_range.max < 18,
    )
    let before = @json.ToJson::to_json(chart.layout()).stringify()
    let rejected = try {
      chart.set_data_preserving_view([1.0, 1.5, 3.0, 4.0], values)
      false
    } catch {
      InvalidData => true
      _ => false
    }
    assert_true(rejected)
    let second_bar = try {
      chart.enable_series_bars(line_index, 0.6)
      false
    } catch {
      InvalidSeries => true
      _ => false
    }
    assert_true(second_bar)
    assert_eq(@json.ToJson::to_json(chart.layout()).stringify(), before)
  }
}

///|
test "mixed bar fill override matches standalone bars in either order" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let bar = { color: @canvas.Color::rgb(20, 113, 218), width: 2, }
  let line = { color: @canvas.Color::rgb(220, 48, 0), width: 3, }
  let fill = Some(@canvas.Color::rgb(51, 102, 153))
  let x = [1.0, 2.0, 3.0, 4.0]
  let bars = [Value(4), Value(9), Value(12), Value(6)]
  let target = [Value(8), Value(8), Value(8), Value(8)]
  let standalone = Chart::new_with_options(
    400,
    200,
    1,
    axis,
    axis,
    [bar],
    font,
    fills=[fill],
  )
  standalone.enable_bars(0.6)
  standalone.set_data(x, [bars])
  let expected = standalone.draw().pixels
  for reverse in [false, true] {
    let (styles, fills, values, bar_index, line_index) = if reverse {
      ([line, bar], [None, fill], [target, bars], 1, 0)
    } else {
      ([bar, line], [fill, None], [bars, target], 0, 1)
    }
    let chart = Chart::new_with_options(
      400,
      200,
      1,
      axis,
      axis,
      styles,
      font,
      fills~,
    )
    chart.enable_series_bars(bar_index, 0.6)
    chart.set_data(x, values)
    assert_true(chart.set_series_visible(line_index, false))
    assert_true(chart.draw().pixels == expected)
  }
}

///|
test "enabling bars on a three-line chart leaves it unchanged" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let line = { color: @canvas.Color::rgb(220, 48, 0), width: 3, }
  let chart = Chart::new_with_options(
    400,
    200,
    1,
    axis,
    axis,
    [line, line, line],
    font,
  )
  let values = [Value(4), Value(9), Value(12)]
  chart.set_data([1.0, 2.0, 3.0], [values, values, values])
  let before = chart.layout()
  assert_true(before.paths.all(path => !path.is_empty()))
  let rejected = try {
    chart.enable_series_bars(1, 0.6)
    false
  } catch {
    InvalidSeries => true
    _ => false
  }
  assert_true(rejected)
  assert_eq(
    @json.ToJson::to_json(chart.layout()),
    @json.ToJson::to_json(before),
  )
}
