///|
test "text bounds admit only the smallest whole-pixel translation" {
  assert_eq(text_fit_offset(-2.25, 6.75, 10), 3)
  assert_eq(text_fit_offset(3.25, 12.25, 10), -3)
  assert_eq(text_fit_offset(0, 10, 10), 0)
  assert_eq(text_fit_offset(-2, 8, 10), 2)
  assert_eq(text_fit_offset(-2.25, 7.75, 10), 0) // no integer fit
  assert_eq(text_fit_offset(-1, 11, 10), 0) // too wide
  assert_eq(text_fit_offset(-2, -2, 10), 0) // zero width
}

///|
test "text without ink or a whole-pixel fit preserves the old mask" {
  let font = @font.parse_font(
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
  ).unwrap()
  for label in ["", " ", "1,700,000,100"] {
    let old = @canvas.Canvas::new(40, 26)
    let fit = @canvas.Canvas::new(40, 26)
    text(old.context(), font, 12, label, 10.25, 0, Center, Top)
    text(fit.context(), font, 12, label, 10.25, 0, Center, Top, fit_x=true)
    assert_true(fit.pixels == old.pixels, msg=label)
    assert_eq(old.pixels.any(byte => byte != b'\x00'), label.length() > 1)
  }
}

///|
test "only the outside X labels can move while the tick geometry stays put" {
  let chart = Chart::new(
    240,
    160,
    1.25,
    Axis::new("Horizontal", 36, 50),
    Axis::new("Vertical", 32, 30),
    [{ color: @canvas.Color::rgb(0, 90, 220), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
  )
  chart.set_data([0, 5, 10], [[Value(1), Value(3), Value(2)]])
  let label = "1,700,000,100"
  let layout = chart.layout()
  let ticks = layout.x_ticks
  // Put the same string at three separated positions, including an interior
  // tick close enough to clip. Only the first and last entries are eligible.
  ticks.clear()
  ticks.push({ value: 0, label, position: 5.5, })
  ticks.push({ value: 1, label, position: 47.5, })
  ticks.push({ value: 2, label, position: 289.5, })
  let { plot, .. } = layout
  chart.current = layout
  let before = @json.ToJson::to_json(chart.layout())
  let actual = chart.draw()
  assert_eq(@json.ToJson::to_json(chart.layout()), before)
  for i, tick in ticks {
    ticks[i] = { ..tick, label: "", }
  }
  let expected = chart.draw()
  let y = plot.top +
    plot.height +
    pixel(TICK_SIZE * 1.25) +
    pixel(TICK_GAP * 1.25)
  let pen = expected.context()
  // These positions put the measured Cousine ink against each backing edge
  // and keep the same half-pixel phase as the original tick centers.
  for x in [57.5, 47.5, 241.5] {
    text(pen, chart.font, 15, label, x, y, Center, Top)
  }
  assert_true(actual.pixels == expected.pixels)
}
