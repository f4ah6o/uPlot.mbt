///|
test "span gaps bridges consecutive nulls while skipping undefined samples" {
  let x = [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0]
  let samples = [
    Null,
    Value(2),
    Undefined,
    Value(2),
    Null,
    Null,
    Undefined,
    Value(6),
    Value(6),
    Undefined,
    Null,
  ]
  let plot = { left: 10, top: 20, width: 100, height: 100, }
  let domain = { min: 0, max: 10, }
  let a = { x: 20, y: 100, }
  let b = { x: 40, y: 100, }
  let c = { x: 80, y: 60, }
  let d = { x: 90, y: 60, }
  assert_true(
    series_paths(x, samples, domain, domain, plot, false) == [[a, b], [c, d]],
  )
  assert_true(
    series_paths(x, samples, domain, domain, plot, true) == [[a, b, c, d]],
  )
}

///|
test "zoom clips a spanning line to both axes inside a null gap" {
  let x = [3.0, 4.0, 5.0, 6.0, 7.0]
  let samples = [Value(2), Null, Null, Undefined, Value(6)]
  let plot = { left: 10, top: 20, width: 100, height: 100, }
  let x_range = { min: 4, max: 6, }
  let y_range = { min: 3.5, max: 4.5, }
  assert_true(
    series_paths(x, samples, x_range, y_range, plot, false).is_empty(),
  )
  assert_true(
    series_paths(x, samples, x_range, y_range, plot, true) ==
    [[{ x: 35, y: 120, }, { x: 85, y: 20, }]],
  )
}
