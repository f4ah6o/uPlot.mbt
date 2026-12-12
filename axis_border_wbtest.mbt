///|
test "border setter redraws both plot edges without changing layout" {
  let chart = coordinate_test_chart(1.25)
  chart.set_data([0, 1, 2], [[Value(0), Value(5), Value(2)]])
  chart.set_grid_visibility(x=false, y=false)
  chart.set_tick_visibility(x=false, y=false)
  let layout = @json.ToJson::to_json(chart.layout())
  let original = chart.draw().pixels
  chart.set_border_visibility(x=true, y=false)
  let bottom = chart.draw().pixels
  chart.set_border_visibility(x=false, y=true)
  let left = chart.draw().pixels
  chart.set_border_visibility(x=true, y=true)
  let both = chart.draw().pixels
  assert_true(bottom != original && left != original && bottom != left)
  assert_true(both != bottom && both != left)
  assert_eq(@json.ToJson::to_json(chart.layout()), layout)
  chart.set_border_visibility(x=false, y=false)
  assert_true(chart.draw().pixels == original)
  chart.set_border_strokes(x=Some(@canvas.Color::rgb(255, 0, 0)), y=None)
  assert_true(chart.draw().pixels == original)
  chart.set_border_visibility(x=true, y=false)
  assert_true(chart.draw().pixels != bottom)
  chart.set_border_strokes(x=None, y=None)
  assert_true(chart.draw().pixels == bottom)
}
