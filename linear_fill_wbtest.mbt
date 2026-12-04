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
test "linear fill validates count and declines both step styles" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let series = [{ color: @canvas.Color::black(), width: 2, }]
  let color = @canvas.Color::transparent()
  for
    (styles, fills) in [
      ([Linear], [Some(color), None]),
      ([StepAfter], [Some(color)]),
      ([StepBefore], [Some(color)]),
    ] {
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
          fills~,
          path_styles=styles,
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
