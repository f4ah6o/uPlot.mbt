///|
test "steps keep join continuity across equal X, equal Y, and identical samples" {
  let x = [0.0, 2.0, 2.0, 2.0, 4.0, 6.0]
  let samples = [Value(2), Value(2), Value(6), Value(6), Value(6), Value(2)]
  let domain = { min: 0, max: 10, }
  let plot = { left: 0, top: 0, width: 100, height: 100, }
  let start = { x: 0, y: 80, }
  let plateau_end = { x: 20, y: 80, }
  let rising_end = { x: 20, y: 40, }
  let plateau_middle = { x: 40, y: 40, }
  let end = { x: 60, y: 80, }
  assert_true(
    series_paths(x, samples, domain, domain, plot, false, path_style=StepAfter) ==
    [[start, plateau_end, rising_end, plateau_middle, { x: 60, y: 40, }, end]],
  )
  assert_true(
    series_paths(x, samples, domain, domain, plot, false, path_style=StepBefore) ==
    [[start, plateau_end, rising_end, plateau_middle, { x: 40, y: 80, }, end]],
  )
}

///|
test "steps skip undefined and split at null according to span_gaps" {
  let x = [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]
  let samples = [
    Value(2),
    Undefined,
    Value(6),
    Null,
    Null,
    Undefined,
    Value(2),
    Value(6),
    Undefined,
  ]
  let domain = { min: 0, max: 10, }
  let plot = { left: 0, top: 0, width: 100, height: 100, }
  let a = { x: 0, y: 80, }
  let b = { x: 20, y: 40, }
  let c = { x: 60, y: 80, }
  let d = { x: 70, y: 40, }
  for style in [StepAfter, StepBefore] {
    let (first, middle, last) = match style {
      StepAfter => ({ x: 20, y: 80, }, { x: 60, y: 40, }, { x: 70, y: 80, })
      StepBefore => ({ x: 0, y: 40, }, { x: 20, y: 80, }, { x: 60, y: 40, })
      Linear => abort("expected a step style")
    }
    assert_true(
      series_paths(x, samples, domain, domain, plot, false, path_style=style) ==
      [[a, first, b], [c, last, d]],
    )
    assert_true(
      series_paths(x, samples, domain, domain, plot, true, path_style=style) ==
      [[a, first, b, middle, c, last, d]],
    )
  }
}

///|
test "steps clip their horizontal and vertical legs to the visible ranges" {
  let x = [0.0, 5.0, 10.0]
  let samples = [Value(2), Value(8), Value(2)]
  let x_range = { min: 2, max: 8, }
  let y_range = { min: 4, max: 8, }
  let plot = { left: 10, top: 20, width: 100, height: 100, }
  let bottom_middle = { x: 60, y: 120, }
  let top_middle = { x: 60, y: 20, }
  assert_true(
    series_paths(
      x,
      samples,
      x_range,
      y_range,
      plot,
      false,
      path_style=StepAfter,
    ) ==
    [[bottom_middle, top_middle, { x: 110, y: 20, }]],
  )
  assert_true(
    series_paths(
      x,
      samples,
      x_range,
      y_range,
      plot,
      false,
      path_style=StepBefore,
    ) ==
    [[{ x: 10, y: 20, }, top_middle, bottom_middle]],
  )
}

///|
test "steps keep join continuity when pixel projection collapses a leg" {
  let x = [0.0, 0.0, 1.0e-20, 5.0]
  let samples = [Value(2), Value(6), Value(6), Value(6)]
  let domain = { min: 0, max: 10, }
  let plot = { left: 10, top: 20, width: 100, height: 100, }
  let expected = [[{ x: 10, y: 100, }, { x: 10, y: 60, }, { x: 60, y: 60, }]]
  for style in [StepAfter, StepBefore] {
    assert_true(
      series_paths(x, samples, domain, domain, plot, false, path_style=style) ==
      expected,
    )
  }
}

///|
test "clipped steps retain an exact constant coordinate" {
  let domain = { min: 0, max: 10, }
  let clipped = { min: 2, max: 10, }
  let plot = { left: 0, top: 0, width: 100, height: 100, }
  for style in [StepAfter, StepBefore] {
    let horizontal = series_paths(
      [0.0, 10.0],
      [Value(3.3), Value(3.3)],
      clipped,
      { min: 0, max: 5, },
      plot,
      false,
      path_style=style,
    )
    assert_eq(horizontal[0][0].y, horizontal[0][1].y)
    let vertical = series_paths(
      [3.3, 3.3],
      [Value(0), Value(10)],
      domain,
      clipped,
      plot,
      false,
      path_style=style,
    )
    assert_eq(vertical[0][0].x, vertical[0][1].x)
  }
}

///|
test "steps split clipped paths at an offscreen plateau" {
  let x = [0.0, 2.0, 6.0, 10.0]
  let samples = [Value(2), Value(10), Value(10), Value(2)]
  let x_range = { min: 0, max: 10, }
  let y_range = { min: 0, max: 8, }
  let plot = { left: 0, top: 0, width: 100, height: 100, }
  let start = { x: 0, y: 75, }
  let end = { x: 100, y: 75, }
  assert_true(
    series_paths(x, samples, x_range, y_range, plot, true, path_style=StepAfter) ==
    [[start, { x: 20, y: 75, }, { x: 20, y: 0, }], [{ x: 100, y: 0, }, end]],
  )
  assert_true(
    series_paths(
      x,
      samples,
      x_range,
      y_range,
      plot,
      true,
      path_style=StepBefore,
    ) ==
    [[start, { x: 0, y: 0, }], [{ x: 60, y: 0, }, { x: 60, y: 75, }, end]],
  )
}
