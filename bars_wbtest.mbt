///|
test "bar edges share rounded contact across coordinate scales" {
  for
    (x, width) in [
      ([0.5, 0.6], 0.1),
      ([0.4, 0.5, 0.6, 0.7, 0.8], 0.1),
      ([0.3, 0.4], 0.1),
      ([0.04, 0.05, 0.06, 0.07, 0.08], 0.01),
      ([0.07, 0.08], 0.01),
      ([-0.08, -0.07], 0.01),
      ([0.5e-30, 0.6e-30], 0.1e-30),
      ([50000.5, 50000.6], 0.1),
      ([1700000000.5, 1700000000.6], 0.1),
      ([-0.09, 0.11], 0.2),
    ] {
    let half = width / 2.0
    validate_bands(x, half)
    for i in 1..<x.length() {
      assert_eq(bar_left_edge(x, i, half), x[i - 1] + half)
    }
  }
  for (x, width) in [([0.5, 0.60001], 0.1), ([0.5e-25, 0.60001e-25], 0.1e-25)] {
    let half = width / 2.0
    validate_bands(x, half)
    assert_eq(bar_left_edge(x, 1, half), x[1] - half)
    assert_true(bar_left_edge(x, 1, half) > x[0] + half)
  }
}

///|
test "bar validation rejects true overlap and collapsed or duplicate input" {
  let origin = 4503599627370496.0
  validate_bands([origin, origin + 2.0], 1.0)
  for
    (x, half) in [
      ([0.5, 0.59999], 0.05),
      ([0.5, 0.5], 0.05),
      ([origin], 0.05),
      ([origin + 1.0, origin + 2.0], 1.0),
      // One edge ULP at this origin still represents a 6.25% overlap.
      ([562949953421312.0, 562949953421313.875], 1.0),
      // The rounded edges match, but the requested width exceeds spacing by 25%.
      ([origin, origin + 2.0], 1.25),
    ] {
    let rejected = try {
      validate_bands(x, half)
      false
    } catch {
      InvalidData => true
      _ => false
    }
    assert_true(rejected)
  }
}

///|
test "bar auto Y uses the canonical contact as an exclusive edge" {
  let x = [0.5, 0.6]
  let samples = [Value(1), Value(80)]
  let half = 0.05
  let raw_left = x[1] - half
  let contact = x[0] + half
  assert_true(raw_left < contact)
  assert_true(
    bar_y_bounds(x, samples, half, { min: raw_left, max: contact, }) ==
    Some({ min: 0, max: 1, }),
  )
  assert_true(
    bar_y_bounds(x, samples, half, { min: contact, max: 0.6, }) ==
    Some({ min: 0, max: 80, }),
  )
}

///|
test "zero-width line cannot convert to bars" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 40, 50)
  let chart = Chart::new(
    320,
    192,
    1.25,
    axis,
    axis,
    [{ color: @canvas.Color::rgb(0, 0, 255), width: 0, }],
    font,
  )
  assert_true(chart.set_series_points(0, true))
  chart.set_data([0, 2, 5], [[Value(3), Value(5), Value(2)]])
  chart.set_view(Explicit({ min: -1, max: 6, }), Auto)
  let layout = @json.ToJson::to_json(chart.layout()).stringify()
  let pixels = chart.draw().pixels
  let rejected = try {
    chart.enable_bars(1)
    false
  } catch {
    InvalidSeries => true
    _ => false
  }
  assert_true(rejected)
  assert_true(chart.bar_half_width is None)
  assert_eq(@json.ToJson::to_json(chart.layout()).stringify(), layout)
  assert_true(chart.draw().pixels == pixels)
}

///|
test "zero stroke width keeps the existing numeric limits" {
  for width in [0.0, -0.0, 1.0, 128.0] {
    validate_series_dpr([{ color: @canvas.Color::rgb(0, 0, 255), width, }], 2)
  }
  for width in [-1.0, 128.01, 0.0 / 0.0, 1.0 / 0.0, -1.0 / 0.0] {
    let rejected = try {
      validate_series_dpr([{ color: @canvas.Color::rgb(0, 0, 255), width, }], 2)
      false
    } catch {
      InvalidSeries => true
      _ => false
    }
    assert_true(rejected)
  }
}
