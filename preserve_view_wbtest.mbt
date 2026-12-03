///|
fn replacement_chart() -> Chart raise {
  Chart::new(
    313.5,
    196.25,
    1.25,
    Axis::new("X", 28, 50),
    Axis::new("Y", 56, 30),
    [{ color: @canvas.Color::black(), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
  )
}

///|
test "data replacement keeps explicit domains and the default resets them" {
  let chart = replacement_chart()
  let x_range = { min: 1.0, max: 3.0, }
  let y_range = { min: -10.0, max: 10.0, }
  chart.set_data([0, 1, 2, 3, 4], [
    [Value(5), Value(8), Value(2), Null, Undefined],
  ])
  chart.set_view(Explicit(x_range), Explicit(y_range))
  let plot = @json.ToJson::to_json(chart.layout().plot)
  let original_pixels = chart.draw().pixels
  chart.set_data_preserving_view([0, 1, 2, 3, 4], [
    [Value(900), Value(0), Value(5), Null, Undefined],
  ])
  assert_true(chart.layout().x_range == x_range)
  assert_true(chart.layout().y_range == y_range)
  assert_true(@json.ToJson::to_json(chart.layout().plot) == plot)
  assert_true(chart.draw().pixels != original_pixels)
  assert_true(chart.sample_at(1) == Some((1.0, [Value(0)])))
  assert_true(chart.sample_at(3) == Some((3.0, [Null])))
  assert_true(chart.sample_at(4) == Some((4.0, [Undefined])))
  chart.set_data_preserving_view([], [[]])
  assert_true(chart.layout().x_range == x_range)
  assert_true(chart.layout().y_range == y_range)
  assert_true(chart.sample_at(0) is None)

  chart.set_view(Auto, Explicit(y_range))
  chart.set_data_preserving_view([10, 20], [[Value(20), Value(30)]])
  assert_true(chart.layout().x_range == { min: 10, max: 20, })
  assert_true(chart.layout().y_range == y_range)
  chart.set_view(Explicit(x_range), Explicit(y_range))
  chart.set_data([40, 50], [[Value(20), Value(30)]])
  assert_true(chart.layout().x_range == { min: 40, max: 50, })
  assert_true(chart.layout().y_range == range_num(20, 30, 0.1, true))
  chart.set_data_preserving_view([60, 70], [[Value(40), Value(50)]])
  assert_true(chart.layout().x_range == { min: 60, max: 70, })
  assert_true(chart.layout().y_range == range_num(40, 50, 0.1, true))
}

///|
test "preserved X recalculates Auto Y and rejects bad replacements atomically" {
  let chart = replacement_chart()
  let x_range = { min: 1.0, max: 3.0, }
  let fallback = { min: 0.0, max: 100.0, }
  chart.set_data([0, 1, 2, 3, 4], [
    [Value(900), Value(0), Null, Value(10), Value(900)],
  ])
  chart.set_view(Explicit(x_range), Auto)
  assert_true(chart.layout().y_range == range_num(0, 10, 0.1, true))
  chart.set_data_preserving_view([0, 1, 2, 3, 4], [
    [Value(-900), Value(20), Undefined, Value(30), Value(900)],
  ])
  assert_true(chart.layout().x_range == x_range)
  assert_true(chart.layout().y_range == range_num(20, 30, 0.1, true))
  let accepted = @json.ToJson::to_json(chart.layout())
  let rows = [0, 1, 2, 3, 4, 5].map(i => chart.sample_at(i))
  let pixels = chart.draw().pixels
  let invalid_sample = try {
    chart.set_data_preserving_view([1], [[Value(0.0 / 0.0)]])
    false
  } catch {
    InvalidData => true
    _ => false
  }
  assert_true(invalid_sample)
  let invalid_layout = try {
    chart.set_data_preserving_view([1, 3], [[Value(-1.7e308), Value(1.7e308)]])
    false
  } catch {
    InvalidRange => true
    _ => false
  }
  assert_true(invalid_layout)
  assert_true(@json.ToJson::to_json(chart.layout()) == accepted)
  assert_true([0, 1, 2, 3, 4, 5].map(i => chart.sample_at(i)) == rows)
  assert_true(chart.draw().pixels == pixels)

  chart.set_data_preserving_view([10, 20], [[Value(10), Value(20)]])
  assert_true(chart.layout().x_range == x_range)
  assert_true(chart.layout().y_range == fallback)
  assert_true(chart.nearest_x_sample(0) is None)
  chart.set_data_preserving_view([1, 3], [[Null, Undefined]])
  assert_true(chart.layout().y_range == fallback)
  chart.set_data_preserving_view([], [[]])
  assert_true(chart.layout().x_range == x_range)
  assert_true(chart.layout().y_range == fallback)
  assert_true(chart.sample_at(0) is None)
  chart.set_data_preserving_view([1, 3], [[Value(-20), Value(-10)]])
  assert_true(chart.layout().x_range == x_range)
  assert_true(chart.layout().y_range == range_num(-20, -10, 0.1, true))
}
