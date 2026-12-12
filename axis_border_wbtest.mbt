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

///|
test "border widths are applied and reset as a pair" {
  let chart = coordinate_test_chart(1.25)
  chart.set_border_visibility(x=true, y=true)
  let geometry = @json.ToJson::to_json(chart.layout())
  let default_pixels = chart.draw().pixels
  assert_true(chart.set_border_widths(x=Some(1), y=Some(2.5)))
  let custom_pixels = chart.draw().pixels
  assert_true(custom_pixels != default_pixels)
  assert_false(chart.set_border_widths(x=None, y=Some(0.0001)))
  assert_true(chart.draw().pixels == custom_pixels)
  assert_true(chart.set_border_widths(x=None, y=None))
  assert_true(chart.draw().pixels == default_pixels)
  assert_eq(@json.ToJson::to_json(chart.layout()), geometry)
}

///|
test "omitted border widths preserve the legacy DPR range" {
  let axis : Axis = {
    title: "",
    size: 0,
    title_size: 0,
    spacing: 20,
    font_size: 1,
  }
  let chart = Chart::new(
    25,
    25,
    1,
    axis,
    axis,
    [{ color: @canvas.Color::black(), width: 0, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
  )
  chart.set_border_visibility(x=true, y=true)
  assert_true(chart.set_border_widths(x=Some(2), y=None))
  let before = chart.plot_box()
  let failed = Ok(chart.set_size_with_dpr(25, 25, 129)) catch {
    error => Err(error)
  }
  assert_true(failed is Err(InvalidAxis))
  assert_eq(chart.plot_box().width, before.width)
  assert_true(chart.set_border_widths(x=None, y=None))
  chart.set_size_with_dpr(25, 25, 129)
  assert_eq(chart.plot_box().width, 129)
}
