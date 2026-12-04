///|
test "missing boundary butt stroke blends only its inside half" {
  let plot = { left: 1.25, top: 1.0, width: 5.0, height: 7.0, }
  let background = @canvas.Color::rgba(24, 160, 80, 0.55)
  let color = @canvas.Color::rgba(193, 18, 31, 0.6)
  for (y, row) in [(1.0, 1), (8.0, 7)] {
    for css_width in [0.5, 1.0, 1.0e-20] {
      let target = @canvas.Canvas::new(10, 10)
      let expected = @canvas.Canvas::new(10, 10)
      for canvas in [target, expected] {
        let ctx = canvas.context()
        ctx.set_fill_style(background)
        ctx.fill_rect(0, 0, 10, 10)
      }
      let ctx = target.context()
      ctx.rect(plot.left, plot.top, plot.width, plot.height)
      ctx.clip()
      let raw = @canvas.Path2D::new()
      line(raw, 1.5, y, 6.625, y)
      stroke(ctx, raw, color, css_width * 0.75)
      assert_true(target.pixels == expected.pixels)

      stroke_series(
        target,
        ctx,
        [[{ x: 1.5, y, }, { x: 6.625, y, }]],
        { color, width: css_width, },
        plot,
        0.75,
      )
      let half = css_width * 0.375
      // Fractional endpoints have 128 and 160 units of coverage. The
      // fractional plot columns mask those by 191/255 and 63/255.
      for
        (col, coverage) in [
          (1, 96),
          (2, 256),
          (3, 256),
          (4, 256),
          (5, 256),
          (6, 40),
        ] {
        @canvas.blend_over(
          expected.pixels,
          (row * 10 + col) * 4,
          color,
          coverage,
          half,
        )
      }
      assert_true(target.pixels == expected.pixels)
    }
  }
}

///|
test "boundary recovery leaves the exact Canvas stroke outside its guard" {
  let color = @canvas.Color::rgba(193, 18, 31, 0.6)
  let top = [{ x: 2.25, y: 1.0, }, { x: 3.625, y: 1.0, }]
  let top_at_eight = [{ x: 2.25, y: 8.0, }, { x: 6.625, y: 8.0, }]
  let bottom = [{ x: 2.25, y: 9.0, }, { x: 6.625, y: 9.0, }]
  let fractional = [{ x: 2.25, y: 8.75, }, { x: 6.625, y: 8.75, }]
  for
    (plot_top, height, width, paths) in [
      (1.0, 8.0, 1.0, [bottom]), // A full pixel survives edge binning.
      (1.0, 8.0, 0.9999999999999999, [bottom]), // Rounded edges still occupy separate bins.
      (1.0, 7.75, 0.75, [fractional]), // Visible fractional bottom.
      (1.0, 8.0, 0.75, [top, [{ x: 4.25, y: 1.0, }, { x: 6.625, y: 1.0, }]]),
      (1.0, 8.0, 0.75, [top, [{ x: 4.25, y: 1.0, }, { x: 6.625, y: 5.25, }]]),
      (1.0, 8.0, 0.75, [[top[0], top[1], { x: 6.625, y: 1.0, }]]),
      (1.0, 8.0, 0.75, [[top[1], top[0]]]),
      (1.0, 8.0, 0.75, [[top[0], top[0]]]),
      (1.0, 8.0, 0.75, [[{ x: 0.0, y: 1.0, }, { x: 1.0e-170, y: 1.0, }]]),
      (1.0, 8.0, 0.75, [[{ x: 0.0, y: 1.0, }, { x: 1.0e170, y: 1.0, }]]),
      (1.0, 0.75, 0.75, [top]), // Clip ends within the adjacent backing row.
      // At top 8, this subpixel height rounds the bottom to 9.
      (8.0, 0.9999999999999991, 0.5, [top_at_eight]),
      (8.0, 0.9999999999999991, 0.5, [bottom]),
      (10.0, 1.0, 0.75, [[{ x: 2.25, y: 10.0, }, { x: 3.625, y: 10.0, }]]),
    ] {
    let plot = { left: 0.0, top: plot_top, width: 9.0, height, }
    let target = @canvas.Canvas::new(10, 10)
    let expected = @canvas.Canvas::new(10, 10)
    let ctx = target.context()
    let original = expected.context()
    for clipped in [ctx, original] {
      clipped.rect(plot.left, plot.top, plot.width, plot.height)
      clipped.clip()
    }
    let raw = @canvas.Path2D::new()
    for points in paths {
      raw.move_to(points[0].x, points[0].y)
      for i in 1..<points.length() {
        raw.line_to(points[i].x, points[i].y)
      }
    }
    stroke(original, raw, color, width)
    stroke_series(target, ctx, paths, { color, width: width * 2.0, }, plot, 0.5)
    assert_true(target.pixels == expected.pixels)
  }
}
