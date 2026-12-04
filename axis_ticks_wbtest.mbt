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
