///|
fn sparse_test_chart() -> Chart raise {
  let axis = Axis::new("", 40, 40)
  let color = @canvas.Color::black()
  Chart::new_with_options(
    424,
    160,
    1.25,
    axis,
    axis,
    [{ color, width: 1, }, { color, width: 1, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    x_axis_visible=false,
    y_axis_visible=false,
  )
}

///|
test "nearest series search reuses its committed sparse index across zoom and rejects unchanged data" {
  let chart = sparse_test_chart()
  let x = [0.0, 2.0, 2.0, 5.0, 8.0, 8.0, 10.0]
  chart.set_data(x, [
    [Value(3), Value(3), Value(3), Value(3), Value(3), Value(3), Value(3)],
    [Value(-12), Undefined, Value(0), Null, Value(90), Value(91), Null],
  ])
  let y_view = Explicit({ min: 0, max: 10, })
  chart.set_view(Explicit({ min: 0, max: 10, }), y_view)
  assert_eq(chart.nearest_series_sample(1, -1, 200), None)
  assert_true(chart.series_sample_indices[0] is None)
  assert_true(chart.series_sample_indices[1] is None)
  assert_eq(chart.nearest_series_sample(1, 200, 119.999), None)
  assert_eq(chart.nearest_series_sample(1, 200, 120), Some((2, 2.0, 0.0)))
  assert_eq(chart.nearest_series_sample(1, 320, 0), Some((4, 8.0, 90.0)))
  assert_eq(chart.nearest_series_sample(1, 0, 0), Some((0, 0.0, -12.0)))
  assert_true(chart.series_sample_indices[0] is None)
  guard chart.series_sample_indices[1] is Some(ObservedRows(cache)) else {
    fail("missing sparse index")
  }
  assert_eq(cache, [0, 2, 4, 5])
  assert_true(chart.set_series_visible(1, false))
  chart.set_size(624, 160)
  chart.set_view(Explicit({ min: 2, max: 8, }), y_view)
  assert_eq(chart.nearest_series_sample(1, 0, 0), Some((2, 2.0, 0.0)))
  assert_eq(chart.nearest_series_sample(1, 600, 0), Some((4, 8.0, 90.0)))
  chart.set_view(Explicit({ min: 3, max: 7, }), y_view)
  assert_eq(chart.nearest_series_sample(1, 0, 1000), None)
  chart.set_view(Explicit({ min: 2, max: 8, }), y_view)
  try {
    chart.set_data([-1.7e308, 1.7e308], [[Value(1), Value(2)], [Null, Value(1)]])
    fail("nonfinite proposed span accepted")
  } catch {
    InvalidRange => ()
    _ => fail("unexpected replacement failure")
  }
  guard chart.series_sample_indices[1] is Some(ObservedRows(after)) else {
    fail("a failed update evicted the index")
  }
  assert_true(physical_equal(cache, after))
  assert_eq(chart.nearest_series_sample(1, 600, 0), Some((4, 8.0, 90.0)))
  chart.set_data_preserving_view(x, [
    [Value(1), Value(2), Value(3), Value(4), Value(5), Value(6), Value(7)],
    [Null, Null, Null, Value(6), Undefined, Null, Null],
  ])
  assert_true(chart.series_sample_indices[1] is None)
  assert_eq(chart.nearest_series_sample(1, 300, 0), Some((3, 5.0, 6.0)))
  assert_eq(chart.nearest_series_sample(0, 0, 0), Some((1, 2.0, 2.0)))
  assert_true(chart.series_sample_indices[0] is Some(AllRows(7)))
}

///|
test "nearest series search breaks ties between distinct Xs that share a CSS position" {
  let chart = sparse_test_chart()
  chart.set_data([0, 1.0e-20, 2.0e-20, 0.5], [
    [Null, Null, Null, Null],
    [Undefined, Value(0), Value(1), Value(2)],
  ])
  chart.set_view(Explicit({ min: -1, max: 1, }), Auto)
  assert_eq(chart.val_to_pos(1.0e-20, X), chart.val_to_pos(2.0e-20, X))
  assert_eq(chart.nearest_series_sample(1, 200, 0), Some((1, 1.0e-20, 0.0)))
  assert_eq(chart.nearest_series_sample(0, 200, 300), None)
  assert_eq(chart.nearest_series_sample(2, 200, 300), None)
}
