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

///|
fn check_linear_clip_fractions(
  x : Array[Double],
  y : Array[Double],
  xr : (Double, Double),
  yr : (Double, Double),
  expected : Array[(Double, Double)],
  legacy~ : Bool = false,
  at_x~ : (Double, Double)? = None,
) -> Unit raise {
  let plot = { left: 48, top: 12, width: 580, height: 300, }
  let x_range = { min: xr.0, max: xr.1, }
  let y_range = { min: yr.0, max: yr.1, }
  let a = { x: x[0], y: y[0], }
  let b = { x: x[1], y: y[1], }
  let path = series_paths(
    x,
    y.map(v => Value(v)),
    x_range,
    y_range,
    plot,
    false,
  )
  assert_eq(path.length(), 1)
  assert_eq(path[0].length(), 2)
  for i, point in path[0] {
    let (fx, fy) = expected[i]
    assert_true(
      (point.x - (plot.left + plot.width * fx)).abs() < 1.0e-10 &&
      (point.y - (plot.top + plot.height * fy)).abs() < 1.0e-10,
      msg="point \{i}: (\{point.x}, \{point.y}), expected plot fractions (\{fx}, \{fy})",
    )
  }
  if legacy {
    assert_true(
      clip_segment(a, b, x_range, y_range, plot, true) ==
      clip_segment(a, b, x_range, y_range, plot, false),
    )
  }
  if at_x is Some((fx, fy)) {
    let start = path[0][0]
    let stop = path[0][1]
    let x = plot.left + plot.width * fx
    assert_true(start.x < x && x < stop.x)
    let t = (x - start.x) / (stop.x - start.x)
    let y = start.y + t * (stop.y - start.y)
    assert_true((y - (plot.top + plot.height * fy)).abs() < 1.0e-10)
  }
}

///|
test "linear clip selects one projection across asymmetric offset limits" {
  let m = 1.7e15
  let values = [m, m + 17.25]
  let wide = (m, m + 2)
  let narrow = (m + 0.75, m + 1.75)
  check_linear_clip_fractions(
    values,
    values,
    wide,
    narrow,
    [(0.5, 0.75), (0.875, 0)],
    legacy=true,
    at_x=Some((0.625, 0.5)),
  )
  check_linear_clip_fractions(
    values,
    values,
    narrow,
    wide,
    [(0.25, 0.5), (1, 0.125)],
    legacy=true,
    at_x=Some((0.625, 0.3125)),
  )
  // Offsets are measured from each minimum. Reflecting Y puts both
  // endpoints back within the allowed number of viewport spans.
  check_linear_clip_fractions(
    values,
    values.map(value => -value),
    wide,
    (-narrow.1, -narrow.0),
    [(0.375, 0), (0.875, 1)],
    at_x=Some((0.625, 0.5)),
  )
}

///|
test "linear clip interpolates subnormal spans in plot fractions" {
  let u = 5.0e-324
  let lower = 0.5000000000000001
  let near_min_normal = 2.2250738585072000e-308
  for (upper, last) in [(0.55, 0.1), (0.75, 0.5)] {
    check_linear_clip_fractions(
      [u, 3 * u],
      [0, 1],
      (2 * u, 3 * u),
      (lower, upper),
      [(0, 1), (last, 0)],
    )
  }
  check_linear_clip_fractions(
    [0, 1],
    [u, 3 * u],
    (lower, 0.55),
    (2 * u, 3 * u),
    [(0, 1), (1, 0.9)],
  )
  for origin in [near_min_normal, 2.2250738585072014e-308] {
    check_linear_clip_fractions(
      [origin - u, origin + u],
      [0, 1],
      (origin, origin + u),
      (lower, 0.55),
      [(0, 1), (0.1, 0)],
    )
  }
}

///|
test "linear clip keeps absolute projection for endpoints far from the view" {
  for
    (x, y, xr, yr) in [
      (
        [0.0, 1.7e15],
        [0.0, 50],
        (713999999999999.0, 714000000000001.0),
        (21.0, 50.0),
      ),
      (
        [1.5e15, 1.7e15],
        [0.0, 100],
        (1613999999999999.0, 1614000000000001.0),
        (57.0, 100.0),
      ),
      (
        [0.0, 8.0e15],
        [0.0, 10],
        (5599999999999999.0, 5600000000000001.0),
        (7.0, 10.0),
      ),
    ] {
    check_linear_clip_fractions(x, y, xr, yr, [(0.5, 1), (1, 1)], legacy=true)
  }
  check_linear_clip_fractions(
    [0, 100],
    [-1.7e15, -1.5e15],
    (57, 100),
    (-1586000000000001.0, -1585999999999999.0),
    [(0, 0.5), (0, 0)],
    legacy=true,
  )
}

///|
test "linear clip preserves absolute projection at rounded crossing ties" {
  let far = -5999999999999999.0
  check_linear_clip_fractions(
    [0, 4],
    [far, 2.0e15],
    (3, 4),
    (0, 2),
    [(0, 0.875), (0, 0)],
    legacy=true,
  )
  check_linear_clip_fractions(
    [far, 2.0e15],
    [0, 4],
    (0, 2),
    (3, 4),
    [(0.125, 1), (1, 1)],
    legacy=true,
  )
  check_linear_clip_fractions(
    [0, 4],
    [2.0e15, far],
    (0, 1),
    (0, 2),
    [(1, 0), (1, 0.875)],
    legacy=true,
  )
}

///|
test "linear clip projects a fully visible precision-sensitive axis through deeper zooms" {
  for m in [1.7e15, -1.7e15] {
    let band = [m, m + 1]
    let view = (m, m + 1)
    check_linear_clip_fractions(band, [0, 100], view, (49, 51), [
      (0.49, 1),
      (0.51, 0),
    ])
    check_linear_clip_fractions(band, [100, 0], view, (49, 51), [
      (0.49, 0),
      (0.51, 1),
    ])
    check_linear_clip_fractions([0, 100], band, (49, 51), view, [
      (0, 0.51),
      (1, 0.49),
    ])
    check_linear_clip_fractions([0, 100], [m + 1, m], (49, 51), view, [
      (0, 0.49),
      (1, 0.51),
    ])
    for upper in [64.0, 65.0] {
      check_linear_clip_fractions(band, [0, upper], view, (0, 4), [
        (0, 1),
        (4 / upper, 0),
      ])
    }
  }
  for scale in [1.0e-290, 1.0e150, 1.0e308] {
    let m = 1.7e15
    for half_visible in [0.2, 0.02] {
      let limit = scale * half_visible
      check_linear_clip_fractions(
        [m, m + 1],
        [-scale, scale],
        (m, m + 1),
        (-limit, limit),
        [((1 - half_visible) / 2, 1), ((1 + half_visible) / 2, 0)],
      )
    }
  }
  let u = 5.0e-324
  check_linear_clip_fractions([u, 3 * u], [0, 100], (u, 3 * u), (49, 51), [
    (0.49, 1),
    (0.51, 0),
  ])
}

///|
test "linear clip clamps rounded raw endpoints to exact chart edges" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 36, 50)
  let m = 1.7e15
  let band = Explicit({ min: m, max: m + 1, })
  let unit = Explicit({ min: 0, max: 1, })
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
    chart.set_view(unit, band)
    chart.set_data_preserving_view([-1, 1 + EPSILON], [[Value(m), Value(m + 1)]])
    let { plot, paths, .. } = chart.layout()
    assert_eq(paths[0][0][1].x, plot.left + plot.width)
    chart.set_view(band, unit)
    chart.set_data_preserving_view([m, m + 1], [
      [Value(-14), Value(1 + EPSILON)],
    ])
    let { plot, paths, .. } = chart.layout()
    assert_eq(paths[0][0][1].y, plot.top)
  }
}

///|
test "linear clip shares the original join across segments and preserves the fallback slice" {
  let plot = { left: 48, top: 12, width: 580, height: 300, }
  let m = 1.7e15
  let x = { min: m - 1, max: m + 1, }
  let y = { min: -1, max: 1, }
  let join = { x: 338, y: 162, }
  let path = series_paths(
    [m - 1, m, m + 2],
    [Value(-20), Value(0), Value(40)],
    x,
    y,
    plot,
    false,
  )
  assert_true(path == [[{ x: 323.5, y: 312, }, join, { x: 338, y: 12, }]])
  let fallback = clip_segment(
    { x: m, y: 0, },
    { x: m + 2, y: 40, },
    x,
    y,
    plot,
    false,
  )
  assert_true(fallback == Some((join, path[0][2])))

  let path = series_paths(
    [m - 1, m, m + 1],
    [Value(-40), Value(0), Value(40)],
    x,
    y,
    plot,
    false,
  )
  assert_eq(path.length(), 1)
  assert_eq(path[0].length(), 3)
  let start = path[0][0]
  let middle = path[0][1]
  let stop = path[0][2]
  assert_true(middle == join)
  assert_eq((start.y, stop.y), (312.0, 12.0))
  assert_true((start.x - 330.75).abs() < 1.0e-10)
  assert_true((stop.x - 345.25).abs() < 1.0e-10)
  assert_true(((start.x + stop.x) / 2 - middle.x).abs() < 1.0e-10)
}

///|
test "reversed Y preserves the relative clip in translated numeric domains" {
  let m = 1.7e15
  let plot = { left: 48, top: 12, width: 580, height: 300, }
  let x = { min: m - 1, max: m + 1, }
  let y = { min: m - 1, max: m + 1, }
  let paths = series_paths(
    [m - 2, m, m + 2],
    [Value(m - 2), Value(m), Value(m + 2)],
    x,
    y,
    plot,
    false,
    reverse_y=true,
  )
  assert_true(
    paths == [[{ x: 48, y: 12, }, { x: 338, y: 162, }, { x: 628, y: 312, }]],
  )
}
