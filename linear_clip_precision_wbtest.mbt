///|
test "linear clip preserves diagonal geometry under translation of either axis" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 36, 50)
  for dpr in [1.0, 1.25, 2.0] {
    let chart = Chart::new(
      640,
      360,
      dpr,
      axis,
      axis,
      [{ color: @canvas.Color::rgb(0, 90, 220), width: 2, }],
      font,
    )
    for flipped in [false, true] {
      for translated_axis in [X, Y] {
        let mut reference : Array[Array[Point]] = []
        let mut reference_mask : Array[Bool] = []
        for origin in [0.0, 1_700_000_000_000_000.0, -1_700_000_000_000_000.0] {
          let band = Explicit({ min: origin, max: origin + 1, })
          let zoom = Explicit({ min: 4, max: 6, })
          let (x, y, xr, yr) = match translated_axis {
            X =>
              (
                [origin, origin, origin + 1],
                if flipped {
                  [10.0, 10.0, 0.0]
                } else {
                  [0.0, 0.0, 10.0]
                },
                band,
                zoom,
              )
            Y =>
              (
                [0.0, 0.0, 10.0],
                if flipped {
                  [origin + 1, origin + 1, origin]
                } else {
                  [origin, origin, origin + 1]
                },
                zoom,
                band,
              )
          }
          chart.set_view(xr, yr)
          chart.set_data_preserving_view(x, [y.map(value => Value(value))])
          let { plot, paths, .. } = chart.layout()
          let expected = match translated_axis {
            X =>
              [
                {
                  x: plot.left + plot.width * 0.4,
                  y: plot.top + (if flipped { 0 } else { plot.height }),
                },
                {
                  x: plot.left + plot.width * 0.6,
                  y: plot.top + (if flipped { plot.height } else { 0 }),
                },
              ]
            Y =>
              [
                {
                  x: plot.left,
                  y: plot.top + plot.height * (if flipped { 0.4 } else { 0.6 }),
                },
                {
                  x: plot.left + plot.width,
                  y: plot.top + plot.height * (if flipped { 0.6 } else { 0.4 }),
                },
              ]
          }
          assert_true(
            paths[0] == [expected],
            msg="clipped geometry at \{origin}, DPR \{dpr}",
          )
          let pixels = chart.draw().pixels
          let mask = Array::makei(pixels.length() / 4, i => {
            let p = i * 4
            let blue = pixels[p + 2].to_int()
            blue > pixels[p].to_int() + 20 && blue > pixels[p + 1].to_int() + 20
          })
          if origin == 0 {
            assert_true(mask.any(ink => ink))
            reference = paths[0]
            reference_mask = mask
          } else {
            assert_true(paths[0] == reference)
            assert_true(
              mask == reference_mask,
              msg="series mask at \{origin}, DPR \{dpr}",
            )
          }
        }
      }
    }
  }
}

///|
test "linear clip interpolates finite extreme endpoints without extrapolating positions" {
  let plot = { left: 10, top: 20, width: 100, height: 80, }
  // The positive endpoint minus the visible minimum overflows.
  let wide = { min: -1.6e308, max: -8.0e307, }
  let narrow = { min: 1, max: 2, }
  let x = [-1.7e308, -1.7e308, 1.0e308]
  let path = series_paths(
    x,
    [Value(0), Value(0), Value(10)],
    wide,
    narrow,
    plot,
    false,
  )
  assert_eq(path.length(), 1)
  assert_eq(path[0].length(), 2)
  assert_true((path[0][0].x - 31.25).abs() < 1.0e-10)
  assert_true((path[0][1].x - 65.0).abs() < 1.0e-10)
  assert_eq((path[0][0].y, path[0][1].y), (100.0, 20.0))

  let reverse = series_paths(
    [0, 0, 10],
    [Value(1.0e308), Value(1.0e308), Value(-1.7e308)],
    { min: 8, max: 9, },
    wide,
    plot,
    false,
  )
  assert_eq(reverse.length(), 1)
  assert_eq(reverse[0].length(), 2)
  assert_eq((reverse[0][0].x, reverse[0][1].x), (10.0, 110.0))
  assert_true((reverse[0][0].y - 56.0).abs() < 1.0e-10)
  assert_true((reverse[0][1].y - 83.0).abs() < 1.0e-10)

  // The offset is finite, but dividing it before interpolation overflows.
  let small = { min: 0, max: 0.5, }
  let path = series_paths(
    [0, 1.7e308],
    [Value(0), Value(1.7e308)],
    small,
    { min: 0.125, max: 0.25, },
    plot,
    false,
  )
  assert_eq(path.length(), 1)
  assert_eq(path[0].length(), 2)
  assert_true((path[0][0].x - 35.0).abs() < 1.0e-10)
  assert_true((path[0][1].x - 60.0).abs() < 1.0e-10)
  assert_eq((path[0][0].y, path[0][1].y), (100.0, 20.0))
}

///|
test "linear clip keeps exact endpoints and boundary-aligned segments" {
  let plot = { left: 10, top: 20, width: 100, height: 80, }
  let origin = -1_700_000_000_000_000.0
  let band = { min: origin, max: origin + 1, }
  let zoom = { min: 4, max: 6, }
  let x = [origin, origin + 1]
  assert_true(
    series_paths(x, [Value(5), Value(10)], band, zoom, plot, false) ==
    [[{ x: 10, y: 60, }, { x: 30, y: 20, }]],
  )
  assert_true(
    series_paths(
      [origin, origin],
      [Value(0), Value(10)],
      band,
      zoom,
      plot,
      false,
    ) ==
    [[{ x: 10, y: 100, }, { x: 10, y: 20, }]],
  )
  assert_true(
    series_paths(
      [0, 10],
      [Value(origin + 1), Value(origin + 1)],
      zoom,
      band,
      plot,
      false,
    ) ==
    [[{ x: 10, y: 20, }, { x: 110, y: 20, }]],
  )
  assert_true(
    series_paths(x, [Value(0), Value(1)], band, zoom, plot, false).is_empty(),
  )
  assert_true(
    series_paths(
      [origin - 1, origin - 0.25],
      [Value(4), Value(6)],
      band,
      zoom,
      plot,
      false,
    ).is_empty(),
  )
  assert_true(
    series_paths(
      [origin - 1, origin + 3],
      [Value(0), Value(10)],
      band,
      { min: 7, max: 9, },
      plot,
      false,
    ).is_empty(),
  )
}
