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
    let pen = fit.context()
    let outline = text_outline(
      pen,
      font,
      12,
      label,
      10.25,
      0,
      Center,
      Top,
      false,
    )
    outline.paint(pen, outline.fit_offset(pen))
    assert_true(fit.pixels == old.pixels, msg=label)
    assert_eq(old.pixels.any(byte => byte != b'\x00'), label.length() > 1)
  }
}

///|
fn check_x_label_placements(
  pixel_width : Int32,
  labels : Array[(String, Double, Double)],
) -> Unit raise {
  let chart = Chart::new(
    pixel_width.to_double() / 1.25,
    160,
    1.25,
    Axis::new("Horizontal", 36, 50),
    Axis::new("Vertical", 32, 30),
    [{ color: @canvas.Color::rgb(0, 90, 220), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
  )
  chart.set_data([0, 5, 10], [[Value(1), Value(3), Value(2)]])
  let layout = chart.layout()
  let ticks = layout.x_ticks
  ticks.clear()
  for index, entry in labels {
    let (label, original_x, _) = entry
    ticks.push({ value: index.to_double(), label, position: original_x, })
  }
  chart.current = layout
  let before = @json.ToJson::to_json(chart.layout())
  let actual = chart.draw()
  assert_eq(@json.ToJson::to_json(chart.layout()), before)
  for index, tick in ticks {
    ticks[index] = { ..tick, label: "", }
  }
  let expected = chart.draw()
  let { plot, .. } = layout
  let y = plot.top +
    plot.height +
    pixel(TICK_SIZE * 1.25) +
    pixel(TICK_GAP * 1.25)
  let pen = expected.context()
  for entry in labels {
    let (label, _, expected_x) = entry
    text(pen, chart.font, 15, label, expected_x, y, Center, Top)
  }
  assert_true(actual.pixels == expected.pixels)
}

///|
test "outer labels move only when their adjacent label leaves room" {
  let label = "1,700,000,100"
  // The tight left pair has separate original masks. A fitted left label
  // reaches the interior label, while the right label still has room.
  check_x_label_placements(400, [
    (label, 5.5, 5.5),
    (label, 124.5, 124.5),
    (label, 389.5, 341.5),
  ])
  check_x_label_placements(400, [
    (label, 5.5, 57.5),
    (label, 270.5, 270.5),
    (label, 389.5, 389.5),
  ])
  check_x_label_placements(400, [
    (label, 5.5, 57.5),
    (label, 200.5, 200.5),
    (label, 389.5, 341.5),
  ])
  // Even an interior tick close enough to clip stays centered.
  check_x_label_placements(400, [
    ("", 4.5, 4.5),
    (label, 5.5, 5.5),
    (label, 389.5, 341.5),
  ])
}

///|
test "two outer labels check their proposed placements together" {
  let label = "1,700,000,100"
  // Each move fits beside the other's original mask, but the two full
  // masks cannot fit together on this backing store.
  check_x_label_placements(200, [(label, 5.5, 5.5), (label, 189.5, 189.5)])
  check_x_label_placements(300, [(label, 5.5, 57.5), (label, 289.5, 241.5)])
}

///|
test "sole labels and inkless neighbors allow independent fit" {
  let label = "1,700,000,100"
  check_x_label_placements(200, [(label, 5.5, 57.5)])
  check_x_label_placements(200, [(label, 189.5, 141.5)])
  check_x_label_placements(200, [(label, 5.5, 57.5), (" ", 60.5, 60.5)])
  check_x_label_placements(200, [("", 140.5, 140.5), (label, 189.5, 141.5)])
  check_x_label_placements(200, [])
}
