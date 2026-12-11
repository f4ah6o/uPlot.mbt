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
    assert_false(chart.set_series_points_with_size(bar_index, true, 15))
    assert_true(chart.set_series_points_with_size(line_index, true, 15))
    let marked = chart.draw()
    let col = chart.val_to_pos(2, X, canvas=true).floor().to_int()
    let row = chart.val_to_pos(8, Y, canvas=true).floor().to_int() - 5
    let offset = (row * raster.width + col) * 4 + 1
    assert_eq(raster.pixels[offset].to_int(), 255)
    assert_eq(marked.pixels[offset].to_int(), 48)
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
test "enabling bars at any index on a three-line chart preserves the other paths" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let line = { color: @canvas.Color::rgb(220, 48, 0), width: 3, }
  let values = [Value(4), Value(9), Value(12)]
  for bar_index in [0, 1, 2] {
    let chart = Chart::new_with_options(
      400,
      200,
      1,
      axis,
      axis,
      [line, line, line],
      font,
    )
    chart.set_data([1.0, 2.0, 3.0], [values, values, values])
    chart.set_view(
      Explicit({ min: 0.5, max: 3.5, }),
      Explicit({ min: 0, max: 14, }),
    )
    let before = chart.layout()
    chart.enable_series_bars(bar_index, 0.6)
    let mixed = chart.layout()
    for index, paths in mixed.paths {
      if index == bar_index {
        assert_true(paths.is_empty())
      } else {
        assert_false(paths.is_empty())
        assert_eq(
          @json.ToJson::to_json(paths),
          @json.ToJson::to_json(before.paths[index]),
        )
      }
    }
    try {
      chart.enable_series_bars((bar_index + 1) % 3, 0.6)
      fail("enabled a second bar series")
    } catch {
      InvalidSeries => ()
      err => raise err
    }
    assert_eq(
      @json.ToJson::to_json(chart.layout()),
      @json.ToJson::to_json(mixed),
    )
  }
}

///|
test "aligned mixed bars keep line-only rows and draw side-crossing bars" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let bar = { color: @canvas.Color::rgb(20, 113, 218), width: 2, }
  let line = { color: @canvas.Color::rgb(220, 48, 0), width: 3, }
  let bars = { x: [0.0, 2.0, 4.0], values: [Value(4), Value(11), Value(6)], }
  let target = {
    x: [0.0, 0.25, 2.25, 4.25],
    values: [Value(8), Value(8), Value(8), Value(8)],
  }
  for bar_index in [0, 1] {
    let line_index = 1 - bar_index
    let (styles, inputs) = if bar_index == 0 {
      ([bar, line], [bars, target])
    } else {
      ([line, bar], [target, bars])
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
    let aligned = align_series(inputs)
    // Converting loaded data and replacing data both validate occupied bands.
    chart.set_data(aligned.x, aligned.series)
    chart.enable_series_bars(bar_index, 0.8)
    chart.set_data(aligned.x, aligned.series)
    let raw = if bar_index == 0 {
      [Undefined, Value(8)]
    } else {
      [Value(8), Undefined]
    }
    assert_true(chart.sample_at(1) == Some((0.25, raw)))
    let pos = chart.val_to_pos(0.25, X)
    assert_eq(chart.nearest_x_sample(pos), Some((1, 0.25)))
    assert_eq(
      chart.nearest_series_sample(line_index, pos, 0),
      Some((1, 0.25, 8.0)),
    )
    fn assert_pixels(
      probes : Array[(Double, Double, Array[Int32])],
    ) -> Unit raise {
      let layout = chart.layout()
      let raster = chart.draw()
      for (x, y, expected) in probes {
        let col = x_position(layout.plot, layout.x_range, x).floor().to_int()
        let row = y_position(layout.plot, layout.y_range, y, reverse_y=false)
          .floor()
          .to_int()
        let offset = (row * raster.width + col) * 4
        assert_eq(
          Array::makei(3, i => raster.pixels[offset + i].to_int()),
          expected,
        )
      }
    }
    let blue = [20, 113, 218]
    let red = [220, 48, 0]
    let white = [255, 255, 255]
    assert_pixels([(2.2, 4.0, blue), (1.0, 4.0, white), (1.0, 8.0, red)])
    chart.set_view(Explicit({ min: 2.1, max: 2.6, }), Auto)
    let before = chart.layout()
    assert_true(before.y_range.min <= 0 && before.y_range.max >= 11)
    assert_pixels([(2.2, 4.0, blue), (2.5, 4.0, white), (2.5, 8.0, red)])
    let pixels = chart.draw().pixels
    for reserved in [Value(9), Null, Value(0)] {
      let invalid = aligned.series.map(samples => samples.copy())
      invalid[bar_index][3] = reserved
      let rejected = try {
        chart.set_data(aligned.x, invalid)
        false
      } catch {
        InvalidData => true
        _ => false
      }
      assert_true(rejected)
    }
    assert_true(
      chart.sample_at(3) == Some((2.25, aligned.series.map(col => col[3]))),
    )
    assert_eq(
      @json.ToJson::to_json(chart.layout()),
      @json.ToJson::to_json(before),
    )
    assert_true(chart.draw().pixels == pixels)
  }
}

///|
test "mixed sparse bar contact survives long runs of line-only rows with two lines" {
  let gaps = 50_000
  let x = Array::makei(gaps + 2, i => {
    if i == gaps + 1 {
      0.6
    } else {
      0.5 + 0.1 * i.to_double() / (gaps + 1).to_double()
    }
  })
  let bars = Array::make(gaps + 2, Undefined)
  bars[0] = Value(1)
  bars[gaps + 1] = Value(80)
  let half = 0.05
  let contact = x[0] + half
  let raw_left = x[gaps + 1] - half
  assert_true(raw_left < contact)
  validate_bands(x, half, mixed_samples=bars)
  assert_true(
    bar_y_bounds(x, bars, half, { min: raw_left, max: contact, }, mixed=true) ==
    Some({ min: 0, max: 1, }),
  )
  assert_true(
    bar_y_bounds(x, bars, half, { min: contact, max: 0.6, }, mixed=true) ==
    Some({ min: 0, max: 80, }),
  )
  // Magnify the rounded edge difference so a missed snap in drawing
  // would paint the tall bar across the viewport.
  let axis = Axis::new("", 40, 50)
  let style = { color: @canvas.Color::rgb(20, 113, 218), width: 2, }
  let chart = Chart::new_with_options(
    320,
    160,
    1,
    axis,
    axis,
    [style, style, style],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    x_axis_visible=false,
    y_axis_visible=false,
  )
  chart.enable_series_bars(0, half * 2.0)
  chart.set_data(x, [
    bars,
    Array::make(gaps + 2, Value(3)),
    Array::make(gaps + 2, Value(4)),
  ])
  assert_true(chart.set_series_visible(1, false))
  assert_true(chart.set_series_visible(2, false))
  let left_view = Explicit({ min: raw_left, max: contact, })
  chart.set_view(left_view, Auto)
  assert_true(chart.view_ranges().y_range == range_num(0, 1, 0.1, true))
  chart.set_view(left_view, Explicit({ min: 0, max: 100, }))
  let sparse_pixels = chart.draw().pixels
  chart.set_data_preserving_view([0.5, 0.6], [
    [Value(1), Value(80)],
    [Value(3), Value(3)],
    [Value(4), Value(4)],
  ])
  assert_true(chart.draw().pixels == sparse_pixels)
  try {
    validate_bands(x, half)
    fail("standalone slots accepted overlapping timestamps")
  } catch {
    InvalidData => ()
    _ => fail("unexpected standalone validation error")
  }
  for last in [0.5, 0.54] {
    try {
      validate_bands([0.5, 0.5, last], half, mixed_samples=[
        Value(1),
        Undefined,
        Value(2),
      ])
      fail("duplicate or overlapping occupied bands accepted")
    } catch {
      InvalidData => ()
      _ => fail("unexpected mixed validation error")
    }
  }
}

///|
test "mixed zero bars contribute to automatic Y with a visible line" {
  let axis = Axis::new("", 40, 50)
  let style = { color: @canvas.Color::black(), width: 2, }
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let x = [1.0, 2.0, 3.0, 4.0]
  let line = [Value(75), Value(80), Value(85), Value(90)]
  let zero_bars = [Value(5), Value(0), Value(0), Value(0)]
  let zoom = Explicit({ min: 2.0, max: 4.0, })
  let fallback = { min: 0.0, max: 100.0, }
  for mode in [Padded, TickAware] {
    let chart = Chart::new_with_options(
      400,
      200,
      1,
      axis,
      axis,
      [style, style],
      font,
      y_auto_range=mode,
      auto_y_from_crossing_segments=true,
    )
    chart.enable_series_bars(0, 0.6)
    chart.set_data(x, [zero_bars, line])
    assert_crossing_scale(chart, mode, 0, 90)
    chart.set_view(zoom, Auto)
    assert_crossing_scale(chart, mode, 0, 90)
    if mode is Padded {
      assert_true(chart.view_ranges().y_range == { min: 0, max: 99, })
    }
    assert_true(chart.set_series_visible(0, false))
    assert_crossing_scale(chart, mode, 80, 90)
    if mode is Padded {
      assert_true(chart.view_ranges().y_range == { min: 79, max: 91, })
    }
    assert_true(chart.set_series_visible(0, true))
    assert_crossing_scale(chart, mode, 0, 90)
    assert_true(chart.set_series_visible(1, false))
    assert_true(chart.view_ranges().y_range == fallback)
    assert_true(chart.set_series_visible(1, true))
    chart.set_view(Explicit({ min: 1.3, max: 3.7, }), Auto)
    chart.set_data_preserving_view(x, [
      zero_bars,
      [Value(75), Null, Undefined, Value(90)],
    ])
    assert_true(chart.view_ranges().y_range == fallback)
    chart.set_view(zoom, Auto)
    chart.set_data_preserving_view(x, [
      [Value(5), Undefined, Value(0), Null],
      line,
    ])
    assert_crossing_scale(chart, mode, 0, 90)
    chart.set_data_preserving_view(x, [[Value(5), Null, Null, Null], line])
    assert_crossing_scale(chart, mode, 80, 90)
    chart.set_data_preserving_view(x, [
      [Value(5), Undefined, Undefined, Undefined],
      line,
    ])
    assert_crossing_scale(chart, mode, 80, 90)
    chart.set_data_preserving_view(x, [
      [Value(5), Value(1), Value(0), Value(0)],
      line,
    ])
    assert_crossing_scale(chart, mode, 0, 90)
    let manual = { min: 70.0, max: 95.0, }
    chart.set_view(zoom, Explicit(manual))
    chart.set_data_preserving_view(x, [zero_bars, line])
    assert_true(chart.view_ranges().y_range == manual)

    chart.set_data_preserving_view(x, [
      [Value(0), Null, Undefined, Value(0)],
      line,
    ])
    // The zeros touch opposite edges. A smaller minimum or larger maximum
    // admits a sliver of one bar without adding a line sample.
    chart.set_view(Explicit({ min: 1.3, max: 3.7, }), Auto)
    assert_crossing_scale(chart, mode, 80, 85)
    chart.set_view(Explicit({ min: 1.4, max: 3.6, }), Auto)
    assert_crossing_scale(chart, mode, 80, 85)
    for view in [{ min: 1.29, max: 3.7, }, { min: 1.3, max: 3.71, }] {
      chart.set_view(Explicit(view), Auto)
      assert_crossing_scale(chart, mode, 0, 85)
    }
    let standalone = Chart::new_with_options(
      400,
      200,
      1,
      axis,
      axis,
      [style],
      font,
      y_auto_range=mode,
    )
    standalone.enable_bars(0.6)
    standalone.set_data(x, [zero_bars])
    standalone.set_view(zoom, Auto)
    assert_true(standalone.view_ranges().y_range == fallback)
  }
}
