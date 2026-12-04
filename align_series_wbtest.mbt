///|
test "align_series matches the timestamp union and preserves unknown versus missing" {
  let inputs : Array[UnalignedSeries] = [
    {
      x: [0.0, 2.0, 4.0, 6.0],
      values: [Value(0.0), Null, Value(4.0), Value(6.0)],
    },
    { x: [1.0, 4.0, 5.0], values: [Value(10.0), Value(40.0), Value(50.0)], },
    { x: [], values: [], },
  ]
  let data = align_series(inputs)
  assert_eq(data.x, [0.0, 1.0, 2.0, 4.0, 5.0, 6.0])
  assert_true(
    data.series[0] ==
    [Value(0.0), Undefined, Null, Value(4.0), Undefined, Value(6.0)],
  )
  assert_true(
    data.series[1] ==
    [Undefined, Value(10.0), Undefined, Value(40.0), Value(50.0), Undefined],
  )
  assert_true(data.series[2] == Array::make(6, Undefined))
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let color = @canvas.Color::rgba(0, 90, 221, 1.0)
  let chart = Chart::new(
    320,
    192,
    1,
    Axis::new("", 40, 50),
    Axis::new("", 40, 50),
    Array::make(3, { color, width: 1, }),
    font,
  )
  chart.set_data(data.x, data.series)
  assert_true(chart.sample_at(2) == Some((2.0, [Null, Undefined, Undefined])))
  // The missing timestamp at X=5 is skipped rather than breaking the path.
  assert_eq(chart.layout().paths[0].length(), 1)
  assert_eq(chart.layout().paths[0][0].length(), 2)
  data.x[0] = -12
  data.series[0][0] = Value(12)
  data.series[0][1] = Value(42)
  assert_eq(inputs[0].x[0], 0.0)
  assert_true(inputs[0].values[0] == Value(0))
  assert_true(data.series[1][1] == Value(10))
  assert_true(
    chart.sample_at(0) == Some((0.0, [Value(0), Undefined, Undefined])),
  )
}

///|
fn rejects_alignment(inputs : Array[UnalignedSeries]) -> Bool {
  try {
    ignore(align_series(inputs))
    false
  } catch {
    InvalidData => true
    _ => false
  }
}

///|
test "align_series rejects malformed columns and counts the actual dense union" {
  let empty = align_series([])
  assert_eq(empty.x.length(), 0)
  assert_eq(empty.series.length(), 0)
  let empty_pair = align_series([{ x: [], values: [], }])
  assert_eq(empty_pair.series.length(), 1)
  assert_eq(empty_pair.series[0].length(), 0)

  let invalid : Array[UnalignedSeries] = [
    { x: [0.0], values: [], },
    { x: [0.0, -1.0], values: [Undefined, Null], },
    { x: [0.0, -0.0], values: [Undefined, Null], },
    { x: [@double.infinity], values: [Null], },
    { x: [0.0], values: [Value(@double.not_a_number)], },
  ]
  for input in invalid {
    assert_true(rejects_alignment([input]))
  }
  assert_true(rejects_alignment(Array::make(65, { x: [], values: [], })))

  let x = Array::makei(15_384, i => i.to_double())
  let y = Array::make(15_384, Undefined)
  let all = Array::make(64, { x, values: y, })
  let dense = align_series(all)
  assert_eq(dense.x.length(), 15_384)
  assert_eq(dense.series[63].length(), 15_384)
  let shifted = { x: [15_384.0], values: [Undefined], }
  all[63] = shifted
  assert_true(rejects_alignment(all))
}
