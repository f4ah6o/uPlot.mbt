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
test "a clipped outline that crosses one column keeps its backing pixel phase" {
  let ctx = @canvas.Canvas::new(8, 4).context()
  let path = @canvas.Path2D::new()
  path.move_to(1.25, -2)
  path.line_to(1.75, -2)
  path.line_to(1.75, 6)
  path.line_to(1.25, 6)
  path.close()
  let matrix = @canvas.Matrix2D::identity()
  let outline : TextOutline = {
    path,
    matrix,
    left: 1.25,
    top: -2,
    right: 1.75,
    bottom: 6,
  }
  guard outline.make_mask(ctx, 2, track_columns=true) is Some(mask) else {
    fail("missing clipped mask")
  }
  assert_eq(mask.columns, Some((3.0, 4.0)))
  assert_true(outline.make_mask(ctx, -2, track_columns=true) is None)
  mask.paint(ctx)
  for y in 0..<4 {
    for x in 0..<8 {
      assert_eq(ctx.canvas.pixels[(y * 8 + x) * 4 + 3] != b'\x00', x == 3)
    }
  }
}

///|
test "Cousine 210 has an allocated mask with zero visible alpha" {
  let font = @font.parse_font(
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
  ).unwrap()
  let ctx = @canvas.Canvas::new(64, 100).context()
  let outline = text_outline(ctx, font, 128, "210", 12, 78, Center, Top, false)
  assert_eq(outline.fit_offset(ctx), 0)
  guard outline.make_mask(ctx, 0, track_columns=true) is Some(mask) else {
    fail("expected visible outline bounds")
  }
  assert_eq(mask.columns, None)
  assert_true(mask.canvas.pixels.all(byte => byte == b'\x00'))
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
  font_path~ : String = "vendor/cousine/Cousine-Regular.ttf",
  font_size~ : Double = 12,
  hide_overlapping~ : Bool = false,
  omitted~ : Array[Int32] = [],
) -> Unit raise {
  let x_axis = Axis::new("Horizontal", 36, 50)
  let chart = Chart::new_with_options(
    pixel_width.to_double() / 1.25,
    160,
    1.25,
    { ..x_axis, font_size, },
    Axis::new("Vertical", 32, 30),
    [{ color: @canvas.Color::rgb(0, 90, 220), width: 2, }],
    @test_fs.read_file_to_bytes(font_path),
    hide_overlapping_x_labels=hide_overlapping,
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
  for index, entry in labels {
    guard !omitted.contains(index) else { continue }
    let (label, _, expected_x) = entry
    text(
      pen,
      chart.font,
      pixel(font_size * 1.25),
      label,
      expected_x,
      y,
      Center,
      Top,
    )
  }
  assert_true(actual.pixels == expected.pixels)
}

///|
test "outer labels check distant visible ink" {
  let font_path = "fixtures/x-edge-labels.ttf"
  let font_size = 32.0 // 40 backing pixels at the helper's DPR.
  // The narrow 9 leaves room for 8 to fit against it. The original 10
  // reaches across 9 and intersects the proposed 8 columns [0, 60).
  let labels = [("8", 12.0, 12.0), ("9", 67.0, 67.0), ("10", 122.0, 122.0)]
  check_x_label_placements(134, labels, font_path~, font_size~)
  // Make the far visible label interior, with an inkless outer label.
  labels.push(("", 123, 123))
  check_x_label_placements(134, labels, font_path~, font_size~)
  check_x_label_placements(
    134,
    [("10", 12, 12), ("9", 67, 67), ("8", 122, 122)],
    font_path~,
    font_size~,
  )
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

///|
test "X label suppression requires one empty backing column" {
  // At DPR 1.25 and 32 CSS px, 9 occupies four backing columns.
  // [38, 42) wins, [42, 46) touches, and [43, 47) leaves a column.
  check_x_label_placements(
    134,
    [("9", 40, 40), ("9", 44, 44), ("9", 45, 45)],
    font_path="fixtures/x-edge-labels.ttf",
    font_size=32,
    hide_overlapping=true,
    omitted=[1],
  )
}

///|
test "only forward visible X labels can reserve columns" {
  check_x_label_placements(
    300,
    [
      (" ", -100, -100),
      ("1", -50, -50),
      ("1", 0, 0),
      ("          ", 119, 119),
      ("1", 120, 120),
      ("1                   ", 121, 121),
      ("1", 200, 200),
    ],
    hide_overlapping=true,
    omitted=[5],
  )
}

///|
test "suppression leaves original edge fitting in place" {
  let label = "1,700,000,100"
  // The interior outline vetoes the left fit before it is suppressed.
  check_x_label_placements(
    400,
    [(label, 5.5, 5.5), (label, 100.5, 100.5), (label, 389.5, 341.5)],
    hide_overlapping=true,
    omitted=[1],
  )
  check_x_label_placements(
    200,
    [(label, 5.5, 5.5), (label, 65.5, 65.5)],
    hide_overlapping=true,
    omitted=[1],
  )
  check_x_label_placements(200, [(label, 5.5, 57.5)], hide_overlapping=true)
  check_x_label_placements(200, [], hide_overlapping=true)
}
