///|
test "zoomed linear axis-aligned strokes match exact preclipped frames" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let stamp = 1_700_000_000_000_001.0
  let time = Explicit({ min: stamp - 1, max: stamp + 1, })
  let zoom = Explicit({ min: 1, max: 2, })
  for dpr in [1.0, 1.25, 2.0] {
    let chart = Chart::new(
      320,
      200,
      dpr,
      Axis::new("", 44, 50),
      Axis::new("", 44, 50),
      [{ color: @canvas.Color::rgb(193, 18, 31), width: 2, }],
      font,
    )
    for axis in [X, Y] {
      let vertical = axis is X
      let orientation = if vertical { "vertical" } else { "horizontal" }
      let label = "\{orientation}, DPR \{dpr}"
      let x = if vertical { [stamp, stamp] } else { [0.0, 3.0] }
      let y = if vertical {
        [Value(0), Value(3)]
      } else {
        [Value(stamp), Value(stamp)]
      }
      chart.set_data(x, [y])
      chart.set_view(
        if vertical {
          time
        } else {
          zoom
        },
        if vertical {
          zoom
        } else {
          time
        },
      )
      let { paths, x_range, y_range, plot, .. } = chart.layout()
      let actual = chart.draw().pixels
      for i, raw_x in x {
        assert_true(chart.sample_at(i) == Some((raw_x, [y[i]])))
      }
      assert_true(chart.sample_at(2) is None)
      assert_eq(
        chart.nearest_x_sample(
          chart.val_to_pos(if vertical { stamp } else { 1.5 }, X),
        ),
        if vertical {
          Some((0, stamp))
        } else {
          None
        },
      )

      let control_x = if vertical { x } else { [1.0, 2.0] }
      let control_y = if vertical { [Value(1), Value(2)] } else { y }
      chart.set_data_preserving_view(control_x, [control_y])
      let control = chart.draw().pixels
      assert_true(actual == control, msg="full RGBA: \{label}")
      let { left, top, width, height, } = plot
      let constant = chart.val_to_pos(stamp, axis, canvas=true)
      let expected = if vertical {
        [{ x: constant, y: top + height, }, { x: constant, y: top, }]
      } else {
        [{ x: left, y: constant, }, { x: left + width, y: constant, }]
      }
      assert_true(paths == [[expected]], msg="exact projection: \{label}")
      for path_style in [StepAfter, StepBefore] {
        assert_true(
          series_paths(x, y, x_range, y_range, plot, false, path_style~) ==
          [expected],
          msg="exact step projection: \{label}",
        )
      }

      chart.set_data_preserving_view(x, [[Null, Null]])
      let empty = chart.draw().pixels
      assert_true(control != empty, msg="visible stroke: \{label}")
      for outside in [stamp - 2, stamp + 2] {
        chart.set_data_preserving_view(
          if vertical {
            [outside, outside]
          } else {
            x
          },
          [if vertical { y } else { [Value(outside), Value(outside)] }],
        )
        assert_true(chart.layout().paths[0].is_empty(), msg=label)
        assert_true(chart.draw().pixels == empty, msg="outside RGBA: \{label}")
      }
    }
  }
}

///|
test "clipping still interpolates diagonal and near-but-distinct coordinates" {
  let plot = { left: 10, top: 20, width: 100, height: 80, }
  let unit = { min: 0, max: 1, }
  let zoom = { min: 1, max: 2, }
  let delta = 1.0 / 1_099_511_627_776.0 // 2^-40
  let narrow = { min: 1, max: 1 + 2 * delta, }
  assert_true(
    series_paths(
      [-1, 3],
      [Value(-1), Value(1)],
      unit,
      { min: -1, max: 1, },
      plot,
      false,
    ) ==
    [[{ x: 10, y: 80, }, { x: 110, y: 60, }]],
  )
  assert_true(
    series_paths(
      [1, 1 + delta],
      [Value(0), Value(2)],
      narrow,
      zoom,
      plot,
      false,
    ) ==
    [[{ x: 35, y: 100, }, { x: 60, y: 20, }]],
  )
  assert_true(
    series_paths(
      [0, 2],
      [Value(1), Value(1 + delta)],
      zoom,
      narrow,
      plot,
      false,
    ) ==
    [[{ x: 10, y: 80, }, { x: 110, y: 60, }]],
  )
}

///|
test "thin horizontal strokes retain only their inside coverage at the plot top" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let red = @canvas.Color::rgb(255, 0, 0)
  let axis = Axis::new("", 40, 50)
  for
    (width, x, samples, spans) in [
      (1.0, [0.0, 1.0], [Value(100), Value(100)], [(52, 308)]),
      (0.25, [0.25, 0.75], [Value(100), Value(100)], [(116, 244)]),
      (
        1.0,
        [-0.25, 0.25, 0.5, 0.75, 1.25],
        [Value(100), Value(100), Null, Value(100), Value(100)],
        [(52, 116), (244, 308)],
      ),
    ] {
    let chart = Chart::new(
      320,
      200,
      1,
      axis,
      axis,
      [{ color: red, width, }],
      font,
    )
    chart.set_data(x, [samples])
    chart.set_view(
      Explicit({ min: 0, max: 1, }),
      Explicit({ min: 0, max: 100, }),
    )
    let { plot, paths, .. } = chart.layout()
    assert_eq(
      (plot.left, plot.top, plot.width, plot.height),
      (52, 12, 256, 136),
    )
    assert_eq(paths[0].length(), spans.length())
    for i, (start, end) in spans {
      assert_true(
        paths[0][i] ==
        [{ x: start.to_double(), y: 12, }, { x: end.to_double(), y: 12, }],
      )
    }
    let actual = chart.draw().pixels
    chart.set_data_preserving_view(x, [x.map(_ => Null)])
    let blank = chart.draw()
    // The dependency's unmodified stroke independently reproduces the loss.
    let ctx = blank.context()
    ctx.rect(plot.left, plot.top, plot.width, plot.height)
    ctx.clip()
    let path = @canvas.Path2D::new()
    for (start, end) in spans {
      line(path, start.to_double(), plot.top, end.to_double(), plot.top)
    }
    let control = blank.pixels.copy()
    stroke(ctx, path, red, width)
    assert_true(blank.pixels == control)
    for row in 0..<200 {
      for col in 0..<320 {
        let p = (row * 320 + col) * 4
        if row == 12 && spans.any(span => col >= span.0 && col < span.1) {
          let green = actual[p + 1].to_int()
          let expected = (control[p + 1].to_int().to_double() *
          (1.0 - width * 0.5) +
          0.5).to_int()
          assert_true(actual[p].to_int() > green && green == expected)
        } else {
          for channel in 0..<4 {
            assert_true(actual[p + channel] == control[p + channel])
          }
        }
      }
    }
  }
}
