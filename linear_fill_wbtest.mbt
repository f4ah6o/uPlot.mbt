///|
test "numeric fillTo matches the pinned crossing mask" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let chart = Chart::new_with_options(
    320,
    192,
    1,
    axis,
    axis,
    [{ color: @canvas.Color::black(), width: 0, }],
    font,
    fills=[Some(@canvas.Color::rgba(17, 198, 210, 119.0 / 255.0))],
  )
  chart.set_grid_visibility(x=false, y=false)
  chart.set_data([0, 1, 2], [[Value(40), Value(60), Value(40)]])
  chart.set_view(Explicit({ min: 0, max: 2, }), Explicit({ min: 0, max: 100, }))
  let layout = @json.ToJson::to_json(chart.layout())
  fn mask() -> Array[Bool] {
    let frame = chart.draw()
    let probes = [
      (0.25, 38.0),
      (0.25, 47.0),
      (0.25, 53.0),
      (0.75, 47.0),
      (0.75, 53.0),
      (0.75, 63.0),
      (1.0, 56.0),
    ]
    probes.map(probe => {
      let (x, y) = probe
      let px = chart.val_to_pos(x, X, canvas=true).floor().to_int()
      let py = chart.val_to_pos(y, Y, canvas=true).floor().to_int()
      frame.pixels[(py * frame.width + px) * 4] < b'\xf0'
    })
  }

  let legacy = chart.draw().pixels
  assert_eq(mask(), [true, false, false, true, true, false, true])
  chart.set_series_fill_to(0, 50)
  assert_eq(mask(), [false, true, false, false, true, false, true])
  assert_eq(@json.ToJson::to_json(chart.layout()), layout)
  assert_true(chart.sample_at(1) == Some((1.0, [Value(60.0)])))
  let active = chart.draw().pixels
  for
    (index, baseline) in [
      (-1, 50.0),
      (1, 50.0),
      (0, @double.infinity),
      (0, @double.not_a_number),
    ] {
    let rejected = try {
      chart.set_series_fill_to(index, baseline)
      false
    } catch {
      InvalidSeries => true
      _ => false
    }
    assert_true(rejected)
    assert_true(chart.draw().pixels == active)
  }
  for baseline in [0.0, -0.0] {
    chart.set_series_fill_to(0, baseline)
    assert_true(chart.draw().pixels == legacy)
  }
}

///|
test "numeric fillTo resolves custom baselines at a shared AA subrow" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let clear = [255, 255, 255, 255]
  let tint = [227, 248, 250, 255]
  // At this size sample 123.125 corresponds to raw Y=0. Translating the
  // entire range by 128 puts the same sample exactly on a nonzero baseline.
  for
    (style, first, last, baseline, shift, expected) in [
      (Linear, -2.0, -3.0, -1.0, 0.0, clear),
      (Linear, -2.0, -3.0, 1.0, 0.0, tint),
      (Linear, 2.0, 3.0, -1.0, 0.0, tint),
      (Linear, 2.0, 3.0, 1.0, 0.0, clear),
      (Linear, -2.0, -2.0, 1.0, 0.0, tint),
      (StepAfter, -2.0, -3.0, 1.0, 0.0, tint),
      (StepBefore, -2.0, -3.0, 1.0, 0.0, tint),
      (Linear, -2.0, -2.0, -1.0, 0.0, clear),
      (Linear, -1.0e9, -1.0e9, -1.0, 0.0, clear),
      (Linear, 1.0e9, 1.0e9, -1.0, 0.0, tint),
      (Linear, -2.0, -2.0, 0.0, 128.0, tint),
      (Linear, 2.0, 2.0, 0.0, 128.0, clear),
      (Linear, 0.0, 0.0, 0.0, 128.0, clear),
    ] {
    let chart = Chart::new_with_options(
      320,
      191,
      1,
      axis,
      axis,
      [{ color: @canvas.Color::black(), width: 0, }],
      font,
      fills=[Some(@canvas.Color::rgba(17, 198, 210, 119.0 / 255.0))],
      path_styles=[style],
    )
    chart.set_grid_visibility(x=false, y=false)
    chart.set_series_fill_to(0, baseline + shift)
    chart.set_data([0, 4], [[Value(first + shift), Value(last + shift)]])
    chart.set_view(
      Explicit({ min: 0, max: 4, }),
      Explicit({ min: -1.0e17 + shift, max: 7.0e17 + shift, }),
    )
    let frame = chart.draw()
    for x in 52..<308 {
      let offset = (123 * frame.width + x) * 4
      assert_eq(
        Array::makei(4, i => frame.pixels[offset + i].to_int()),
        expected,
        msg="frontier \{first}, \{last}; baseline \{baseline}; shift \{shift}",
      )
    }
  }
}

///|
test "linear fill owns its colors and leaves data and layout alone" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let series = [{ color: @canvas.Color::black(), width: 2, }]
  let fills = [Some(@canvas.Color::rgba(17, 198, 210, 0.5))]
  let filled = Chart::new_with_options(
    320,
    200,
    1,
    axis,
    axis,
    series,
    font,
    fills~,
  )
  let plain = Chart::new(320, 200, 1, axis, axis, series, font)
  fills[0] = None
  let x = [-2.0, 2.0]
  let data = [[Value(8.0), Value(9.0)]]
  for chart in [filled, plain] {
    chart.set_data(x, data)
  }
  assert_eq(
    @json.ToJson::to_json(filled.layout()),
    @json.ToJson::to_json(plain.layout()),
  )
  for chart in [filled, plain] {
    chart.set_view(
      Explicit({ min: -1, max: 1, }),
      Explicit({ min: 1, max: 5, }),
    )
  }
  assert_true(filled.layout().paths[0].is_empty())
  assert_eq(
    @json.ToJson::to_json(filled.layout()),
    @json.ToJson::to_json(plain.layout()),
  )
  let frame = filled.draw()
  assert_true(frame.pixels != plain.draw().pixels)
  assert_true(filled.sample_at(0) == Some((-2.0, [Value(8.0)])))
  assert_true(filled.set_series_visible(0, false))
  assert_true(filled.draw().pixels == plain.draw().pixels)
}

///|
test "linear fill intersects finite extreme segments in local view units" {
  let x = { min: -2.0, max: 2.0, }
  let y = { min: -1.0, max: 1.0, }
  let low = -1.0e308
  let high = 1.0e308
  // On y=x, the Y limits must land at the quarter points of the X view.
  assert_eq(fill_intersection_fraction(-1, low, high, low, high, x), 0.25)
  assert_eq(fill_intersection_fraction(1, low, high, low, high, x), 0.75)
  assert_eq(fill_intersection_fraction(0.5, low, high, low, high, y), 0.75)
  // Flipping the Y direction preserves the X intersection.
  assert_eq(fill_intersection_fraction(1, high, low, low, high, x), 0.25)
}

///|
test "linear fill resolves signed subrow slopes and collinear midpoints" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let fill = @canvas.Color::rgba(17, 198, 210, 119.0 / 255.0)
  let chart = Chart::new_with_options(
    320,
    192,
    1,
    axis,
    axis,
    [{ color: @canvas.Color::transparent(), width: 2, }],
    font,
    fills=[Some(fill)],
  )
  for (min_y, anchor) in [(0.0, 39.875), (-89.0, -49.125), (-128.0, -88.125)] {
    let other = anchor - 1.0 / 70368744177664.0 // 2^-46
    let middle = anchor - 1.0 / 140737488355328.0 // 2^-47
    fn render(
      xs : Array[Double],
      ys : Array[Sample],
      x_max : Double,
    ) -> @canvas.Canvas raise {
      chart.set_data(xs, [ys])
      chart.set_view(
        Explicit({ min: 0.0, max: x_max, }),
        Explicit({ min: min_y, max: min_y + 128.0, }),
      )
      chart.draw()
    }

    let flat = render([0.0, 4.0], [Value(other), Value(other)], 4.0)
    let anchor_flat = render([0.0, 4.0], [Value(anchor), Value(anchor)], 4.0)
    let changed = []
    for pixel in 0..<(flat.width * flat.height) {
      let offset = pixel * 4
      for i in 0..<4 {
        if flat.pixels[offset + i] != anchor_flat.pixels[offset + i] {
          changed.push(pixel)
          break
        }
      }
    }
    assert_eq(
      changed,
      Array::makei(256, x => 100 * flat.width + 52 + x),
      msg="flat coverage at Y min \{min_y}",
    )
    if min_y != -89.0 {
      let (anchor_rgba, other_rgba) = if min_y == 0.0 {
        ([144, 228, 234, 255], [172, 235, 239, 255])
      } else {
        ([255, 255, 255, 255], [227, 248, 250, 255])
      }
      for x in [63, 177, 182, 301] {
        let offset = (100 * flat.width + x) * 4
        assert_eq(
          Array::makei(4, i => anchor_flat.pixels[offset + i].to_int()),
          anchor_rgba,
        )
        assert_eq(
          Array::makei(4, i => flat.pixels[offset + i].to_int()),
          other_rgba,
        )
      }
    }

    // Only the anchor endpoint touches sample 100.125, with zero
    // horizontal coverage there. Inserting a collinear point adds no area.
    for (start, end) in [(anchor, other), (other, anchor)] {
      let slope = render([0.0, 4.0], [Value(start), Value(end)], 4.0)
      assert_true(
        slope.pixels == flat.pixels,
        msg="slope at Y min \{min_y}, start \{start}",
      )
      // The older negative case cannot represent the exact midpoint.
      if min_y != -128.0 {
        let split = render(
          [0.0, 2.0, 4.0],
          [Value(start), Value(middle), Value(end)],
          4.0,
        )
        assert_true(
          split.pixels == flat.pixels,
          msg="split slope at Y min \{min_y}, start \{start}",
        )
        let clipped_flat = render([0.0, 4.0], [Value(other), Value(other)], 2.0)
        let clipped = render([0.0, 4.0], [Value(start), Value(end)], 2.0)
        let clipped_split = render(
          [0.0, 2.0, 4.0],
          [Value(start), Value(middle), Value(end)],
          2.0,
        )
        assert_true(
          clipped.pixels == clipped_flat.pixels,
          msg="clipped slope at Y min \{min_y}, start \{start}",
        )
        assert_true(
          clipped_split.pixels == clipped_flat.pixels,
          msg="clipped split at Y min \{min_y}, start \{start}",
        )
      }
    }
  }
}

///|
fn short_fill_test_chart() -> Chart raise {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  Chart::new_with_options(
    320,
    184,
    1,
    axis,
    axis,
    [{ color: @canvas.Color::transparent(), width: 2, }],
    font,
    fills=[Some(@canvas.Color::rgba(17, 198, 210, 119.0 / 255.0))],
  )
}

///|
fn render_short_fill(
  chart : Chart,
  xs : Array[Double],
  ys : Array[Double],
  range : Range,
  x_range~ : Range = { min: 0.0, max: 4.0, },
) -> @canvas.Canvas raise {
  chart.set_data(xs, [ys.map(y => Value(y))])
  chart.set_view(Explicit(x_range), Explicit(range))
  chart.draw()
}

///|
test "fillTo rejects an existing bar chart without changing state" {
  let chart = short_fill_test_chart()
  chart.enable_bars(1)
  let range = { min: -20.0, max: 100.0, }
  let pixels = render_short_fill(chart, [1, 3], [60, 80], range).pixels
  let layout = @json.ToJson::to_json(chart.layout())
  let rejected = try {
    chart.set_series_fill_to(0, 50)
    false
  } catch {
    InvalidSeries => true
    _ => false
  }
  assert_true(rejected)
  assert_eq(chart.fill_baselines, [0.0])
  assert_eq(@json.ToJson::to_json(chart.layout()), layout)
  assert_true(chart.draw().pixels == pixels)
}

///|
test "fillTo on a line leaves converted bars at the zero baseline" {
  let converted = short_fill_test_chart()
  let control = short_fill_test_chart()
  let range = { min: -20.0, max: 100.0, }
  let default_line = render_short_fill(converted, [1, 3], [60, 80], range)
  converted.set_series_fill_to(0, 50)
  assert_true(converted.draw().pixels != default_line.pixels)
  for chart in [converted, control] {
    chart.set_grid_visibility(x=false, y=false)
    chart.enable_bars(1)
  }
  let expected = render_short_fill(control, [1, 3], [60, 80], range)
  let actual = converted.draw()
  assert_true(actual.pixels == expected.pixels)
  let px = converted.val_to_pos(1, X, canvas=true).floor().to_int()
  let above = converted.val_to_pos(25, Y, canvas=true).floor().to_int()
  let below = converted.val_to_pos(-10, Y, canvas=true).floor().to_int()
  assert_true(actual.pixels[(above * actual.width + px) * 4] < b'\xf0')
  assert_eq(actual.pixels[(below * actual.width + px) * 4], b'\xff')
}

///|
test "linear fill keeps raw subrow slopes" {
  let chart = short_fill_test_chart()
  // Plot row 57, AA sample 57.375, corresponds exactly to the raw anchor.
  let range = { min: 0.0, max: 100.0, }
  let anchor = 62.1875
  let delta = 1.0 / 70368744177664.0 // 2^-46
  let other = anchor - delta
  let middle = anchor - delta / 2.0
  let flat = render_short_fill(chart, [0.0, 4.0], [other, other], range)
  for (start, end) in [(anchor, other), (other, anchor)] {
    let slope = render_short_fill(chart, [0.0, 4.0], [start, end], range)
    let split = render_short_fill(
      chart,
      [0.0, 2.0, 4.0],
      [start, middle, end],
      range,
    )
    assert_true(slope.pixels == flat.pixels, msg="unsplit from \{start}")
    assert_true(split.pixels == flat.pixels, msg="split from \{start}")
  }

  // Straddle the sample and cross halfway through one pixel. The reference
  // has the same subrow coverage from two ordinary flat slabs.
  let stop = 1.984375
  let midpoint = stop / 2.0
  for direction in [-1.0, 1.0] {
    let delta = direction * delta
    let far = direction * 0.02
    let expected = render_short_fill(
      chart,
      [0.0, midpoint, midpoint, stop],
      [anchor + far, anchor + far, anchor - far, anchor - far],
      range,
    )
    let slope = render_short_fill(
      chart,
      [0.0, stop],
      [anchor + delta, anchor - delta],
      range,
    )
    assert_true(
      slope.pixels == expected.pixels,
      msg="crossing from \{direction}",
    )
  }
}

///|
test "linear fill projects exact crossings into the clipped X view" {
  let chart = short_fill_test_chart()
  let range = { min: 0.0, max: 100.0, }
  let anchor = 62.1875
  for direction in [-1.0, 1.0] {
    let delta = direction / 70368744177664.0
    let far = direction * 0.02
    // The crossing at raw X=1.875 lands inside a pixel, outside either side,
    // or on either edge. The two flat slabs are an independent RGBA control.
    for
      (min, max) in [
        (0.25, 3.9),
        (0.0, 1.0),
        (3.0, 4.0),
        (0.0, 1.875),
        (1.875, 4.0),
      ] {
      let x_range = { min, max, }
      let expected = render_short_fill(
        chart,
        [0.0, 1.875, 1.875, 4.0],
        [anchor + far, anchor + far, anchor - far, anchor - far],
        range,
        x_range~,
      )
      let slope = render_short_fill(
        chart,
        [0.0, 4.0],
        [anchor + 15.0 * delta, anchor - 17.0 * delta],
        range,
        x_range~,
      )
      assert_true(
        slope.pixels == expected.pixels,
        msg="crossing from \{direction} in [\{min}, \{max}]",
      )
    }
  }
}

///|
test "linear fill keeps forward flat coverage" {
  let chart = short_fill_test_chart()
  let step = 1.0 / 1099511627776.0 // 2^-40
  for
    (min_y, max_y, anchor, offset) in [
      (-0.5, 1.1, 0.445, -step),
      (-1.1, 0.5, -0.445, step),
      (-0.5, 1.1, 0.4050000000000001, step),
      (-1.1, 0.5, -0.4050000000000001, step),
    ] {
    let range = { min: min_y, max: max_y, }
    let flat = render_short_fill(chart, [0.0, 4.0], [anchor, anchor], range)
    let beside = render_short_fill(
      chart,
      [0.0, 4.0],
      [anchor + offset, anchor + offset],
      range,
    )
    assert_true(flat.pixels == beside.pixels, msg="flat at \{anchor}")
  }
}

///|
test "fills validate series count for all path styles" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let series = [{ color: @canvas.Color::black(), width: 2, }]
  let color = @canvas.Color::transparent()
  for style in [Linear, StepAfter, StepBefore] {
    let rejected = try {
      ignore(
        Chart::new_with_options(
          320,
          200,
          1,
          axis,
          axis,
          series,
          font,
          fills=[Some(color), None],
          path_styles=[style],
        ),
      )
      false
    } catch {
      InvalidSeries => true
      _ => false
    }
    assert_true(rejected)
  }
}

///|
test "clipped step fills have the same RGBA as a flat held value" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let series = [{ color: @canvas.Color::transparent(), width: 2, }]
  let fill = Some(@canvas.Color::rgba(17, 198, 210, 119.0 / 255.0))
  for (style, held_left) in [(StepAfter, true), (StepBefore, false)] {
    fn render(
      path_style : PathStyle,
      values : Array[Sample],
      y : Range,
      color : @canvas.Color?,
    ) -> @canvas.Canvas raise {
      let chart = Chart::new_with_options(
        320,
        192,
        1,
        axis,
        axis,
        series,
        font,
        path_styles=[path_style],
        fills=[color],
      )
      chart.set_data([0, 4], [values])
      chart.set_view(Explicit({ min: 0.25, max: 3.9, }), Explicit(y))
      chart.draw()
    }
    // Exercise the forward flat subrow boundary and clipping with all Y
    // samples outside the view. The exact linear slope correction must
    // not use the unheld Y value.
    for
      (held, other, y) in [
        (39.875, 39.875 - 1.0 / 70368744177664.0, { min: 0.0, max: 128.0, }),
        (-49.125, -49.125 - 1.0 / 70368744177664.0, { min: -89.0, max: 39.0, }),
        (8.0, 9.0, { min: 1.0, max: 5.0, }),
        (-8.0, -9.0, { min: -5.0, max: -1.0, }),
      ] {
      let ys = if held_left {
        [Value(held), Value(other)]
      } else {
        [Value(other), Value(held)]
      }
      let flat = render(Linear, [Value(held), Value(held)], y, fill)
      assert_true(render(style, ys, y, fill).pixels == flat.pixels)
      assert_true(render(style, ys, y, None).pixels != flat.pixels)
    }
  }
}
