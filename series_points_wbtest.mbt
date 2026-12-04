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
    assert_true(enabled.set_series_points(0, true))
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
