///|
test "raw rows own their samples and survive view and rejected data updates" {
  let style = { color: @canvas.Color::black(), width: 2.0, }
  let chart = Chart::new(
    640,
    360,
    1,
    Axis::new("X", 28, 50),
    Axis::new("Y", 56, 30),
    [style, style],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
  )
  assert_true(chart.sample_at(0) is None)
  let x = [0.0, 1.0, 1.0]
  let first : Array[Sample] = [Value(1.25), Null, Undefined]
  let second : Array[Sample] = [Value(2), Undefined, Value(-0.125)]
  let input = [first, second]
  chart.set_data(x, input)
  let row0 = chart.sample_at(0).unwrap()
  let row1 = chart.sample_at(1).unwrap()
  x[0] = 99
  first[0] = Value(99)
  second[1] = Value(99)
  input[0] = second
  row0.1[0] = Undefined
  row0.1.push(Null)
  assert_true(row1 == (1.0, [Null, Undefined]))
  assert_true(chart.sample_at(-1) is None)
  assert_true(chart.sample_at(3) is None)

  // The view excludes row 0 and clips row 2's number.
  chart.set_view(
    Explicit({ min: 0.5, max: 1.5, }),
    Explicit({ min: 0, max: 1, }),
  )
  assert_true(chart.sample_at(0) == Some((0.0, [Value(1.25), Value(2)])))
  assert_true(chart.sample_at(1) == Some(row1))
  assert_true(chart.sample_at(2) == Some((1.0, [Undefined, Value(-0.125)])))
  for (bad_x, bad_y) in [(0.0 / 0.0, 8.0), (8.0, 1.0 / 0.0)] {
    let rejected = try {
      chart.set_data([bad_x], [[Value(8)], [Value(bad_y)]])
      false
    } catch {
      InvalidData => true
      _ => false
    }
    assert_true(rejected)
    assert_true(chart.sample_at(0) == Some((0.0, [Value(1.25), Value(2)])))
    assert_true(chart.sample_at(1) == Some(row1))
    assert_true(chart.sample_at(2) == Some((1.0, [Undefined, Value(-0.125)])))
  }
  chart.set_data([], [[], []])
  assert_true(chart.sample_at(0) is None)
  assert_true(row1 == (1.0, [Null, Undefined]))
}
