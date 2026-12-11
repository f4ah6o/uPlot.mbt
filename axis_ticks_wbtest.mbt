///|
test "tick visibility redraws independently and restores the original raster" {
  let chart = coordinate_test_chart(1.25)
  chart.set_data([0, 1, 2], [[Value(0), Value(5), Value(2)]])
  chart.set_grid_visibility(x=false, y=true)
  let layout = @json.ToJson::to_json(chart.layout())
  let original = chart.draw().pixels
  chart.set_tick_visibility(x=false, y=true)
  let x_hidden = chart.draw().pixels
  chart.set_tick_visibility(x=true, y=false)
  let y_hidden = chart.draw().pixels
  chart.set_tick_visibility(x=false, y=false)
  let both_hidden = chart.draw().pixels
  assert_true(x_hidden != original && y_hidden != original)
  assert_true(x_hidden != y_hidden)
  assert_true(
    both_hidden != original &&
    both_hidden != x_hidden &&
    both_hidden != y_hidden,
  )
  assert_true(@json.ToJson::to_json(chart.layout()) == layout)
  chart.set_tick_visibility(x=true, y=true)
  assert_true(chart.draw().pixels == original)
}

///|
test "tick sizes redraw without layout changes and reject invalid updates atomically" {
  let chart = coordinate_test_chart(1.25)
  chart.set_data([0, 1, 2], [[Value(0), Value(5), Value(2)]])
  let layout = @json.ToJson::to_json(chart.layout())
  let original = chart.draw().pixels
  assert_true(chart.set_tick_sizes(x=2.5, y=128))
  let sized = chart.draw().pixels
  assert_true(sized != original)
  for bad in [-1.0, 128.01, @double.not_a_number, @double.infinity] {
    assert_false(chart.set_tick_sizes(x=0, y=bad))
    assert_false(chart.set_tick_sizes(x=bad, y=0))
    assert_true(chart.draw().pixels == sized)
  }
  assert_true(chart.set_tick_sizes(x=0, y=8))
  let zero = chart.draw().pixels
  assert_true(chart.set_tick_sizes(x=0.1, y=8))
  assert_true(chart.draw().pixels == zero)
  assert_true(chart.set_tick_sizes(x=8, y=8))
  chart.set_tick_visibility(x=false, y=true)
  assert_true(chart.draw().pixels == zero)
  chart.set_tick_visibility(x=true, y=true)
  assert_true(chart.set_tick_sizes())
  assert_true(chart.draw().pixels == original)
  assert_true(@json.ToJson::to_json(chart.layout()) == layout)
}
