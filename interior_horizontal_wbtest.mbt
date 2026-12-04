///|
test "missing horizontal butt stroke retains fractional coverage and clip" {
  let plot = { left: 1.0, top: 1.0, width: 5.25, height: 7.0, }
  let color = @canvas.Color::rgba(193, 18, 31, 0.6)
  for
    (css_width, y, xs, rows, columns) in [
      (
        0.5,
        5.0625,
        [2.25, 4.0, 6.625],
        [(4, 0.25), (5, 0.375)],
        // Rightmost column: 160/256 endpoint coverage, masked by 63/255.
        [(2, 192), (3, 256), (4, 256), (5, 256), (6, 40)],
      ),
      // Both endpoints lie in one column and are composited together.
      (0.2, 5.125, [2.25, 2.625], [(5, 0.25)], [(2, 96)]),
    ] {
    let target = @canvas.Canvas::new(10, 10)
    let ctx = target.context()
    ctx.rect(plot.left, plot.top, plot.width, plot.height)
    ctx.clip()
    let raw = @canvas.Path2D::new()
    raw.move_to(xs[0], y)
    for i in 1..<xs.length() {
      raw.line_to(xs[i], y)
    }
    stroke(ctx, raw, color, css_width * 1.25)
    assert_true(target.pixels.all(channel => channel == b'\x00'))

    stroke_series(
      target,
      ctx,
      [xs.map(x => { x, y, })],
      { color, width: css_width, },
      plot,
      1.25,
    )
    let expected = @canvas.Canvas::new(10, 10)
    for (row, height) in rows {
      for (col, coverage) in columns {
        @canvas.blend_over(
          expected.pixels,
          (row * 10 + col) * 4,
          color,
          coverage,
          height,
        )
      }
    }
    assert_true(target.pixels == expected.pixels)
  }
}

///|
test "zero width leaves the stroke and recovery fill state untouched" {
  let plot = { left: 1.0, top: 1.0, width: 8.0, height: 8.0, }
  let color = @canvas.Color::rgba(193, 18, 31, 0.6)
  let untouched = @canvas.Color::rgb(0, 0, 255)
  for y in [plot.top, 5.0, plot.top + plot.height] {
    let target = @canvas.Canvas::new(10, 10)
    let ctx = target.context()
    let paths = [[{ x: 2.0, y, }, { x: 8.0, y, }]]
    ctx.set_fill_style(untouched)
    ctx.set_line_width(2)
    stroke_series(target, ctx, paths, { color, width: 0, }, plot, 1)
    assert_true(ctx.state.fill_style is Solid(fill) && fill == untouched)
    assert_eq(ctx.state.line_width, 2.0)
    assert_true(target.pixels.all(channel => channel == b'\x00'))
  }
}

///|
test "other horizontal and sloping paths keep the exact Canvas stroke" {
  let color = @canvas.Color::rgba(193, 18, 31, 0.6)
  let plot = { left: 1.0, top: 1.0, width: 8.0, height: 8.0, }
  for
    points in [
      [[{ x: 2.25, y: 5.5, }, { x: 6.625, y: 5.5, }]], // Retained edge bin
      [[{ x: 2.25, y: 1.125, }, { x: 6.625, y: 1.125, }]], // Stroke crosses clip
      [[{ x: 2.25, y: 5.0, }, { x: 6.625, y: 5.25, }]], // Sloping
      [
        [{ x: 2.25, y: 5.0, }, { x: 3.625, y: 5.0, }],
        [{ x: 3.875, y: 5.0, }, { x: 6.625, y: 5.0, }],
      ], // Fractional gap within one backing column
      [
        [{ x: 2.25, y: 5.0, }, { x: 5.625, y: 5.0, }],
        [{ x: 4.25, y: 5.0, }, { x: 6.625, y: 5.0, }],
      ], // Physical overlap
      [
        [{ x: 2.25, y: 5.0, }, { x: 4.0, y: 5.0, }],
        [{ x: 4.0, y: 5.0, }, { x: 6.625, y: 5.0, }],
      ], // Exact touch conservatively uses the original stroke
      [
        [{ x: 2.25, y: 5.0, }, { x: 3.625, y: 5.0, }],
        [{ x: 4.25, y: 6.0, }, { x: 6.625, y: 6.0, }],
      ], // Mixed rows, individually eligible
      [
        [{ x: 2.25, y: 5.0, }, { x: 3.625, y: 5.0, }],
        [{ x: 4.25, y: 5.0, }, { x: 6.625, y: 5.25, }],
      ], // Sloping second span
      [
        [{ x: 2.25, y: 5.0, }, { x: 3.625, y: 5.0, }],
        [{ x: 4.25, y: 5.0, }, { x: 4.251, y: 5.0, }],
      ], // Second span rounds to zero coverage
    ] {
    let painted = @canvas.Canvas::new(10, 10)
    let reference = @canvas.Canvas::new(10, 10)
    let ctx = painted.context()
    let original = reference.context()
    for clipped in [ctx, original] {
      clipped.rect(plot.left, plot.top, plot.width, plot.height)
      clipped.clip()
    }
    let path = @canvas.Path2D::new()
    for span in points {
      line(path, span[0].x, span[0].y, span[1].x, span[1].y)
    }
    stroke(original, path, color, 0.5)
    stroke_series(painted, ctx, points, { color, width: 0.5, }, plot, 1.0)
    assert_true(painted.pixels == reference.pixels)
  }
}

///|
test "separated horizontal subpaths match standalone fills over an earlier layer" {
  let canvas_width = 14
  let style = { color: @canvas.Color::rgba(193, 18, 31, 0.6), width: 0.5, }
  let paths = [
    [1.25, 2.25, 3.625].map(x => { x, y: 5.0625, }),
    [5.125, 8.75].map(x => { x, y: 5.0625, }),
    [10.125, 12.75].map(x => { x, y: 5.0625, }),
  ]
  // At 4.625, row 4 has clip samples but no clip bin. At 4.25 both
  // rows survive with different stroke coverage and clip coverage.
  for (top, first_row) in [(4.625, 5), (4.25, 4)] {
    let plot = { left: 1.25, top, width: 11.5, height: 4.0, }
    let frames = [[], [paths[0]], [paths[1]], [paths[2]], paths].map(spans => {
      let target = @canvas.Canvas::new(canvas_width, 10)
      let ctx = target.context()
      ctx.set_fill_style(@canvas.Color::rgba(24, 160, 80, 0.55))
      ctx.fill_rect(0, 4, canvas_width.to_double(), 2)
      ctx.begin_path()
      ctx.rect(plot.left, plot.top, plot.width, plot.height)
      ctx.clip()
      stroke_series(target, ctx, spans, style, plot, 1)
      target.pixels
    })
    guard frames is [blank, left, middle, right, joint] else {
      fail("five frames")
    }
    for y in 0..<10 {
      for x in 0..<canvas_width {
        let offset = (y * canvas_width + x) * 4
        let in_rows = y >= first_row && y <= 5
        let in_left = in_rows && x >= 1 && x <= 3
        let in_middle = in_rows && x >= 5 && x <= 8
        let in_right = in_rows && x >= 10 && x <= 12
        assert_eq(left[offset] != blank[offset], in_left)
        assert_eq(middle[offset] != blank[offset], in_middle)
        assert_eq(right[offset] != blank[offset], in_right)
        let expected = if in_left {
          left
        } else if in_middle {
          middle
        } else if in_right {
          right
        } else {
          blank
        }
        for channel in 0..<4 {
          let i = offset + channel
          assert_eq(joint[i], expected[i])
        }
      }
    }
  }
}

///|
test "gapped thin horizontal chart draws both runs at the automatic range" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let axis = Axis::new("", 36, 50)
  let chart = Chart::new(
    480,
    240,
    1,
    axis,
    axis,
    [{ color: @canvas.Color::rgb(255, 0, 0), width: 0.5, }],
    font,
  )
  let x = [0.0, 1.0, 2.0, 3.0, 4.0]
  let value = Value(50)
  for
    (samples, columns) in [
      ([value, value, value, value, value], 420),
      ([value, value, Null, value, value], 210),
      ([value, value, Null, Null, Null], 105),
      ([Null, Null, Null, value, value], 105),
      ([Null, Null, Null, Null, Null], 0),
    ] {
    chart.set_data(x, [samples])
    if columns == 210 {
      assert_true(
        chart.layout().paths ==
        [
          [
            [{ x: 48, y: 102, }, { x: 153, y: 102, }],
            [{ x: 363, y: 102, }, { x: 468, y: 102, }],
          ],
        ],
      )
    }
    let pixels = chart.draw().pixels
    let mut visible = 0
    for col in 0..<480 {
      let mut ink = false
      for row in 0..<240 {
        let i = (row * 480 + col) * 4
        if pixels[i] > pixels[i + 1] && pixels[i] > pixels[i + 2] {
          assert_true(row == 101 || row == 102)
          assert_true(col >= 48 && col < 468)
          if columns == 210 {
            assert_true(col < 153 || col >= 363)
          }
          ink = true
        }
      }
      if ink {
        visible += 1
      }
    }
    assert_eq(visible, columns)
  }
}
