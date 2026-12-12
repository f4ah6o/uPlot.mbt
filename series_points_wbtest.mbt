///|
fn sample_points_chart(
  font : Bytes,
  dpr : Double,
  path_style~ : PathStyle = Linear,
  isolated~ : Bool = false,
) -> Chart raise ChartError {
  let color = @canvas.Color::rgba(0, 90, 221, 119.0 / 255.0)
  Chart::new_with_options(
    320,
    192,
    dpr,
    Axis::new("", 40, 50),
    Axis::new("", 40, 50),
    [{ color, width: 1, }],
    font,
    path_styles=[path_style],
    show_isolated_points=[isolated],
  )
}

///|
test "auto point spacing uses the selected shared X endpoints and CSS width" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let x = Array::makei(41, i => i.to_double())
  let y = Array::makei(41, i => {
    if i % 3 == 0 {
      Value(0)
    } else if i % 3 == 1 {
      Null
    } else {
      Undefined
    }
  })
  let y_view = Explicit({ min: -1, max: 1, })
  for dpr in [1.0, 1.25, 2.0] {
    let chart = sample_points_chart(font, dpr)
    chart.set_size(304, 192)
    chart.set_data(x, [y])
    for (max, expected) in [(25.0, false), (24.0, true), (23.0, true)] {
      chart.set_view(Explicit({ min: 0, max, }), y_view)
      assert_eq(chart.auto_points_visible(0), expected)
    }
    chart.set_view(Explicit({ min: 0, max: 24, }), y_view)
    for (width, expected) in [(304.0, true), (280.0, false), (328.0, true)] {
      chart.set_size(width, 192)
      assert_eq(chart.auto_points_visible(0), expected)
    }
    chart.set_size(304, 192)
    assert_true(chart.set_series_points_mode(0, ByDensity, size=15))
    let automatic = chart.draw()
    assert_true(chart.set_series_points_with_size(0, true, 15))
    assert_true(chart.draw().pixels == automatic.pixels)
    chart.series[0] = { ..chart.series[0], width: 2, }
    assert_false(chart.auto_points_visible(0))
    for (width, expected) in [(1.2, false), (1.0002, true), (1.0003, false)] {
      chart.series[0] = { ..chart.series[0], width, }
      assert_eq(
        chart.auto_points_visible(0),
        expected,
        msg="round the spacing diameter to three decimals in CSS pixels",
      )
    }
    chart.series[0] = { ..chart.series[0], width: 1.2, }
    chart.set_size(323, 192)
    assert_eq(
      chart.auto_points_visible(0),
      dpr == 1.25,
      msg="259 CSS px rounds to 324 backing px at DPR 1.25, exactly 24 intervals",
    )
    chart.set_size(304, 192)
    chart.series[0] = { ..chart.series[0], width: 1, }
    chart.set_data(x[:13].to_owned(), [y[:13].to_owned()])
    chart.set_view(Explicit({ min: 0, max: 48, }), y_view)
    assert_false(chart.auto_points_visible(0))
    chart.set_data([0, 1, 1.04, 1.08, 2], [Array::make(5, Value(0))])
    chart.set_view(Explicit({ min: 0.1, max: 1.09, }), y_view)
    assert_false(
      chart.auto_points_visible(0),
      msg="trim the outside nearest row",
    )
    chart.set_view(Explicit({ min: 0.01, max: 0.99, }), y_view)
    assert_true(
      chart.auto_points_visible(0),
      msg="retain adjacent outside rows",
    )
    assert_true(chart.set_series_points_mode(0, ByDensity, size=15))
    let narrow = chart.draw()
    assert_true(chart.set_series_points(0, false))
    assert_true(
      chart.draw().pixels == narrow.pixels,
      msg="clip by marker center",
    )
  }
}

///|
test "explicit auto point spacing handles zero and keeps settings on rejection" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  for dpr in [1.0, 1.25, 2.0] {
    let chart = sample_points_chart(font, dpr, path_style=StepBefore)
    let x = [0.0, 1, 2, 3, 4]
    let y = [Value(0), Value(0), Null, Value(0), Value(0)]
    chart.set_size(104, 192)
    chart.set_data(x, [y])
    chart.set_view(
      Explicit({ min: 0, max: 8, }),
      Explicit({ min: -1, max: 1, }),
    )
    assert_true(chart.set_series_points_mode(0, ByDensity, size=15))
    assert_false(chart.auto_points_visible(0))
    let off = chart.draw().pixels
    assert_true(chart.set_series_points_with_size(0, true, 15))
    let on = chart.draw().pixels
    assert_false(on == off)
    assert_true(
      chart.set_series_points_mode_with_space(0, ByDensity, -0.0, size=15),
    )
    assert_false(chart.auto_points_visible(0))
    assert_true(chart.draw().pixels == off)
    assert_true(
      chart.set_series_points_mode_with_space(0, ByDensity, 0.0, size=15),
    )
    assert_true(chart.auto_points_visible(0))
    assert_true(chart.draw().pixels == on)
    for space in [-1.0, 1.0 / 0.0, 0.0 / 0.0] {
      assert_false(chart.set_series_points_mode_with_space(0, Off, space))
    }
    assert_false(chart.set_series_points_mode_with_space(0, Off, 100, size=0))
    assert_false(chart.set_series_points_mode(0, Off, size=0))
    assert_true(chart.draw().pixels == on)
    assert_true(chart.set_series_points_mode_with_space(0, On, 100, size=15))
    assert_true(chart.draw().pixels == on)
    assert_true(chart.set_series_points_mode_with_space(0, Off, 0, size=15))
    assert_true(chart.draw().pixels == off)
    assert_true(
      chart.set_series_points_mode_with_space(0, ByDensity, 0, size=15),
    )
    chart.set_data_preserving_view([2, 2, 2, 2, 2], [y])
    assert_false(chart.auto_points_visible(0))
    let coincident = chart.draw().pixels
    assert_true(chart.set_series_points_mode_with_space(0, Off, 0))
    assert_true(chart.draw().pixels == coincident)
    chart.set_data_preserving_view(x, [y])
    assert_true(
      chart.set_series_points_mode_with_space(0, ByDensity, 0, size=15),
    )
    assert_true(chart.set_series_points_mode(0, ByDensity, size=15))
    assert_false(chart.auto_points_visible(0))
    assert_true(chart.draw().pixels == off)
  }
}

///|
test "custom marker spacing uses the oracle division at a finite rounding boundary" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let chart = sample_points_chart(font, 1.0)
  chart.set_size(129, 192)
  chart.set_data([0, 1, 2, 3, 4, 5, 6, 7], [Array::make(8, Value(0))])
  chart.set_view(Explicit({ min: 0, max: 7, }), Explicit({ min: -1, max: 1, }))
  assert_true(chart.set_series_points_mode_with_space(0, ByDensity, 65.0 / 7.0))
  assert_false(chart.auto_points_visible(0))
}

///|
test "auto preserves the singleton and dense isolated marker fallbacks" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let chart = sample_points_chart(font, 1, isolated=true)
  let y_view = Explicit({ min: -1, max: 1, })
  for (x, y) in [([0.0], [Value(0)]), ([0.0, 1, 2], [Null, Value(0), Null])] {
    chart.set_data(x, [y])
    chart.set_view(Explicit({ min: -30, max: 30, }), y_view)
    assert_true(chart.set_series_points(0, false))
    let fallback = chart.draw()
    assert_true(chart.set_series_points_mode(0, ByDensity, size=15))
    assert_true(chart.draw().pixels == fallback.pixels)
  }
}

///|
test "point path fills a transparent union once with independent circles" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  for dpr in [1.0, 1.25, 2.0] {
    let chart = sample_points_chart(font, dpr)
    chart.set_view(
      Explicit({ min: -128, max: 128, }),
      Explicit({ min: -10, max: 10, }),
    )
    fn mask(
      xs : Array[Double],
      ys : Array[Sample],
    ) -> @canvas.Canvas raise ChartError {
      chart.set_data_preserving_view(xs, [ys])
      let canvas = @canvas.Canvas::new(
        chart.size.pixel_width,
        chart.size.pixel_height,
      )
      chart.draw_series_points(canvas.context(), 0)
      canvas
    }
    fn alpha(canvas : @canvas.Canvas, x : Double, y : Double) -> Int32 {
      let px = chart.val_to_pos(x, X, canvas=true).floor().to_int()
      let py = chart.val_to_pos(y, Y, canvas=true).floor().to_int()
      canvas.pixels[(py * canvas.width + px) * 4 + 3].to_int()
    }
    let single = mask([0, 0, 3, 3, 60], [Value(0), Null, Null, Null, Value(5)])
    let duplicate = mask([0, 0, 3, 3, 60], [
      Value(0),
      Value(0),
      Null,
      Null,
      Value(5),
    ])
    let second = mask([0, 0, 3, 3, 60], [Null, Null, Value(0), Null, Value(5)])
    let overlap = mask([0, 0, 3, 3, 60], [
      Value(0),
      Value(0),
      Value(0),
      Null,
      Value(5),
    ])
    assert_true(single.pixels == duplicate.pixels, msg="duplicate AA footprint")
    assert_eq(alpha(overlap, 1.5, 0), 119)
    assert_eq(alpha(overlap, 30, 2.5), 0, msg="no connection to far mark")
    assert_eq(alpha(overlap, 60, 5), 119)
    assert_eq(alpha(single, 4, 0), 0)
    assert_eq(alpha(overlap, 4, 0), 119, msg="second circle's own support")
    for offset in 3..<overlap.pixels.length() {
      if offset % 4 == 3 {
        let a = overlap.pixels[offset].to_int()
        assert_true(a <= 119)
        // Canvas rounds AA coverage at each crossing. Allow one alpha
        // unit of rounding on a fractional edge of the union.
        assert_true(a + 1 >= single.pixels[offset].to_int())
        assert_true(a + 1 >= second.pixels[offset].to_int())
      }
    }
  }
}

///|
test "points leave layout and singleton intact and supersede isolated marks" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let range = Explicit({ min: -2, max: 2, })
  for style in [Linear, StepAfter, StepBefore] {
    let enabled = sample_points_chart(
      font,
      1.25,
      path_style=style,
      isolated=true,
    )
    let reference = sample_points_chart(font, 1.25, path_style=style)
    assert_false(enabled.set_series_points(-1, true))
    assert_false(enabled.set_series_points(1, true))
    let toggle : (Chart, Int32, Bool) -> Bool = Chart::set_series_points
    assert_true(toggle(enabled, 0, true))
    for chart in [enabled, reference] {
      chart.set_data([0], [[Value(0)]])
      chart.set_view(range, range)
      chart.set_size(317.5, 201.25)
    }
    assert_true(enabled.draw().pixels == reference.draw().pixels)
    let x : Array[Double] = [-3, -2, -2, -1, 0, 1, 2, 2, 3]
    let y = [
      Value(0),
      Value(-2),
      Value(0),
      Undefined,
      Null,
      Value(0),
      Value(2),
      Value(-1),
      Value(0),
    ]
    for chart in [enabled, reference] {
      chart.set_data_preserving_view(x, [y])
    }
    assert_true(enabled.current.paths == reference.current.paths)
    assert_true(enabled.current.x_range == reference.current.x_range)
    assert_true(enabled.current.y_range == reference.current.y_range)
    assert_true(enabled.sample_at(2) == reference.sample_at(2))
    assert_eq(enabled.nearest_x_sample(0), reference.nearest_x_sample(0))
    assert_false(enabled.draw().pixels == reference.draw().pixels)
    assert_true(reference.set_series_points(0, true))
    assert_true(enabled.draw().pixels == reference.draw().pixels)
    for chart in [enabled, reference] {
      assert_true(chart.set_series_visible(0, false))
    }
    assert_true(reference.set_series_points(0, false))
    assert_true(enabled.draw().pixels == reference.draw().pixels)
  }
}

///|
test "narrow point window includes both rows at each closed edge" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let chart = sample_points_chart(font, 1)
  let x = Array::makei(100_000, i => (i / 4 - 12_500).to_double())
  let ys = Array::make(100_000, Undefined)
  for (i, y) in [(49_996, -1.0), (49_998, 1.0), (50_000, -1.0), (50_002, 1.0)] {
    ys[i] = Value(y)
    ys[i + 1] = Null
  }
  chart.set_data(x, [ys])
  chart.set_view(Explicit({ min: -1, max: 0, }), Explicit({ min: -2, max: 2, }))
  assert_eq(x_bound(x, 0, x.length(), -1), 49_996)
  assert_eq(x_bound(x, 49_996, x.length(), 0, upper=true), 50_004)
  let empty = chart.draw()
  assert_true(chart.set_series_points(0, true))
  let marked = chart.draw()
  for (x, y) in [(-1.0, -1.0), (-1.0, 1.0), (0.0, -1.0), (0.0, 1.0)] {
    let px = chart.val_to_pos(x, X, canvas=true).to_int() +
      (if x < 0 { 1 } else { -2 })
    let py = chart.val_to_pos(y, Y, canvas=true).to_int()
    let offset = (py * marked.width + px) * 4
    assert_eq(empty.pixels[offset].to_int(), 255)
    assert_true(marked.pixels[offset].to_int() < 255)
  }
}

///|
test "dense marker union preserves the original full coverage" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  for dpr in [1.0, 1.25, 2.0] {
    let chart = sample_points_chart(font, dpr)
    chart.set_view(
      Explicit({ min: -128, max: 128, }),
      Explicit({ min: -10, max: 10, }),
    )
    fn mask(
      x : Array[Double],
      y : Array[Sample],
    ) -> @canvas.Canvas raise ChartError {
      chart.set_data_preserving_view(x, [y])
      let canvas = @canvas.Canvas::new(
        chart.size.pixel_width,
        chart.size.pixel_height,
      )
      chart.draw_series_points(canvas.context(), 0)
      canvas
    }
    let original = mask([0, 0], [Value(0), Null])
    let coincident = mask([0, 0, 0, 0], [Value(0), Null, Value(0), Null])
    assert_true(original.pixels == coincident.pixels)
    let cx = chart.val_to_pos(0, X, canvas=true).floor().to_int()
    let cy = chart.val_to_pos(0, Y, canvas=true).floor().to_int()
    assert_eq(original.pixels[(cy * original.width + cx) * 4 + 3].to_int(), 119)
    for count in [51, 1201, 2401] {
      let x = Array::makei(count * 2, i => {
        -4.0 + 8.0 * (i / 2).to_double() / (count - 1).to_double()
      })
      for vary_y in [false, true] {
        let y = Array::makei(count * 2, i => {
          if i % 2 == 1 {
            Null
          } else if vary_y && i != count - 1 {
            Value((i / 2 % 7 - 3).to_double() * 0.075)
          } else {
            Value(0)
          }
        })
        let dense = mask(x, y)
        assert_true(chart.current.paths == [[]])
        let margin = (3.0 * dpr).ceil().to_int()
        for row in (cy - margin)..<(cy + margin + 1) {
          for col in (cx - margin)..<(cx + margin + 1) {
            let offset = (row * dense.width + col) * 4 + 3
            let alpha = dense.pixels[offset].to_int()
            assert_true(alpha <= 119)
            if original.pixels[offset].to_int() == 119 {
              assert_eq(
                alpha,
                119,
                msg="DPR \{dpr}, \{count} marks, varied Y \{vary_y}",
              )
            }
          }
        }
      }
    }
    let separated_x = Array::makei(204, i => {
      let mark = i / 2
      if mark < 51 {
        -5.0 + mark.to_double() / 50.0
      } else {
        4.0 + (mark - 51).to_double() / 50.0
      }
    })
    let separated = mask(
      separated_x,
      Array::makei(204, i => if i % 2 == 0 { Value(0) } else { Null }),
    )
    for x in [-4.5, 0.0, 4.5] {
      let col = chart.val_to_pos(x, X, canvas=true).floor().to_int()
      let alpha = separated.pixels[(cy * separated.width + col) * 4 + 3].to_int()
      assert_eq(alpha, if x == 0.0 { 0 } else { 119 })
    }
  }
}

///|
test "point union clips opaque circles at fractional plot edges" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let chart = sample_points_chart(font, 1.25)
  chart.set_size(317.5, 191.5)
  chart.set_data([-60, -60, 0, 0, 128, 128], [
    [Value(5), Null, Value(-10), Null, Value(0), Null],
  ])
  chart.set_view(
    Explicit({ min: -128, max: 128, }),
    Explicit({ min: -10, max: 10, }),
  )
  let canvas = @canvas.Canvas::new(
    chart.size.pixel_width,
    chart.size.pixel_height,
  )
  let { left, top, width, height, } = chart.current.plot
  let right = (left + width).floor().to_int()
  let bottom = (top + height).floor().to_int()
  let cx = (left + width / 2.0).floor().to_int()
  let cy = (top + height / 2.0).floor().to_int()
  fn alpha(px : Int32, py : Int32) -> Int32 {
    canvas.pixels[(py * canvas.width + px) * 4 + 3].to_int()
  }

  chart.series[0] = { color: @canvas.Color::rgba(0, 90, 221, 0.0), width: 1, }
  chart.draw_series_points(canvas.context(), 0)
  assert_eq(alpha(right - 1, cy), 0)
  assert_eq(alpha(cx, bottom - 1), 0)
  chart.series[0] = { color: @canvas.Color::rgb(0, 90, 221), width: 1, }
  chart.draw_series_points(canvas.context(), 0)
  assert_eq(alpha(right - 1, cy), 255)
  assert_eq(alpha(cx, bottom - 1), 255)
  assert_true(alpha(right, cy) > 0 && alpha(right, cy) < 255)
  assert_true(alpha(cx, bottom) > 0 && alpha(cx, bottom) < 255)
  assert_eq(alpha(right + 1, cy), 0)
  assert_eq(alpha(cx, bottom + 1), 0)
  assert_eq(alpha(cx, cy), 0)
}

///|
test "custom point diameter covers the singleton and is atomic on rejection" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  for dpr in [1.0, 2.0] {
    let chart = sample_points_chart(
      font,
      dpr,
      path_style=StepAfter,
      isolated=true,
    )
    chart.set_grid_visibility(x=false, y=false)
    chart.set_data([0], [[Value(0)]])
    let range = Explicit({ min: -4, max: 4, })
    chart.set_view(range, range)
    let legacy = chart.draw()
    assert_true(chart.set_series_points_with_size(0, false, 15))
    assert_true(chart.draw().pixels == legacy.pixels)
    assert_true(chart.set_series_points_with_size(0, true, 15))
    let sized = chart.draw()
    fn red(canvas : @canvas.Canvas, dy : Double) -> Int32 {
      let x = chart.val_to_pos(0, X, canvas=true).floor().to_int()
      let y = (chart.val_to_pos(0, Y, canvas=true) - dy * dpr).floor().to_int()
      canvas.pixels[(y * canvas.width + x) * 4].to_int()
    }
    assert_eq(red(legacy, 5), 255)
    assert_eq(red(sized, 5), 136)
    assert_eq(red(sized, 9), 255)
    for size in [0.0, -1.0, 0.0 / 0.0, @double.infinity, 128.01] {
      assert_false(chart.set_series_points_with_size(0, false, size))
      assert_true(chart.draw().pixels == sized.pixels)
    }
    assert_true(chart.set_series_points(0, true))
    assert_true(chart.draw().pixels == legacy.pixels)
    assert_true(chart.set_series_points_with_size(0, true, 128))
    let before_resize = chart.draw()
    let rejected = try {
      chart.set_size_with_dpr(320, 192, 3)
      false
    } catch {
      InvalidSeries => true
      _ => false
    }
    assert_true(rejected)
    assert_true(chart.draw().pixels == before_resize.pixels)
    assert_eq(chart.dpr, dpr)
  }
}

///|
test "distant points do not change a sized marker's raster" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  for dpr in [1.0, 2.0] {
    let chart = sample_points_chart(font, dpr)
    chart.set_view(
      Explicit({ min: -2, max: 2, }),
      Explicit({ min: -1, max: 1, }),
    )
    let cx = chart.val_to_pos(0, X, canvas=true).floor().to_int()
    let cy = chart.val_to_pos(0, Y, canvas=true).floor().to_int()
    fn crop(distant : Sample) -> Array[Int32] raise ChartError {
      chart.set_data_preserving_view([0, 1], [[Value(0), distant]])
      let canvas = @canvas.Canvas::new(
        chart.size.pixel_width,
        chart.size.pixel_height,
      )
      chart.draw_series_points(canvas.context(), 0)
      let alpha = []
      for y in (cy - 16)..<=(cy + 16) {
        for x in (cx - 16)..<=(cx + 16) {
          alpha.push(canvas.pixels[(y * canvas.width + x) * 4 + 3].to_int())
        }
      }
      alpha
    }
    for size in [0.75, 15.0] {
      assert_true(chart.set_series_points_with_size(0, true, size))
      let alone = crop(Null)
      assert_true(alone.any(alpha => alpha > 0))
      assert_eq(alone, crop(Value(0)))
    }
  }
}
