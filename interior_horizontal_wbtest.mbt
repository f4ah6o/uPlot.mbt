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
test "other horizontal and sloping paths keep the exact Canvas stroke" {
  let color = @canvas.Color::rgba(193, 18, 31, 0.6)
  let plot = { left: 1.0, top: 1.0, width: 8.0, height: 8.0, }
  for
    points in [
      [[{ x: 2.25, y: 5.5, }, { x: 6.625, y: 5.5, }]], // Retained edge bin
      [[{ x: 2.25, y: 1.125, }, { x: 6.625, y: 1.125, }]], // Stroke crosses clip
      [[{ x: 2.25, y: 9.0, }, { x: 6.625, y: 9.0, }]], // Bottom boundary
      [[{ x: 2.25, y: 5.0, }, { x: 6.625, y: 5.25, }]], // Sloping
      [
        [{ x: 2.25, y: 5.0, }, { x: 3.625, y: 5.0, }],
        [{ x: 4.25, y: 5.0, }, { x: 6.625, y: 5.0, }],
      ], // Multiple subpaths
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
