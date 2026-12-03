///|
test "linear duplicates preserve the joined frame and raw sample indices" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  for dpr in [1.0, 1.25, 2.0] {
    let chart = Chart::new(
      320,
      200,
      dpr,
      Axis::new("", 44, 50),
      Axis::new("", 44, 50),
      [{ color: @canvas.Color::rgb(193, 18, 31), width: 6, }],
      font,
    )
    let x_view = Explicit({ min: 0, max: 2, })
    for
      (x, y, repeated_x, repeated_y, y_view, first_tie) in [
        (
          [0.0, 1.0, 2.0],
          [Value(0), Value(1), Value(0)],
          [0.0, 1.0, 1.0, 2.0],
          [Value(0), Value(1), Value(1), Value(0)],
          Explicit({ min: -0.25, max: 1.25, }),
          1,
        ),
        (
          [1.0, 1.0, 1.0],
          [Value(0), Value(2), Value(1)],
          [1.0, 1.0, 1.0, 1.0],
          [Value(0), Value(2), Value(2), Value(1)],
          Explicit({ min: -0.2, max: 1.5, }),
          0,
        ),
      ] {
      chart.set_data(x, [y])
      chart.set_view(x_view, y_view)
      let paths = chart.layout().paths
      let pixels = chart.draw().pixels
      assert_eq(paths[0].map(path => path.length()), [3])
      chart.set_data(repeated_x, [repeated_y])
      chart.set_view(x_view, y_view)
      assert_eq(
        chart.layout().paths[0].map(path => path.length()),
        [3],
        msg="DPR \{dpr}, tie index \{first_tie}",
      )
      assert_true(chart.layout().paths == paths)
      assert_true(chart.draw().pixels == pixels, msg="full RGBA at DPR \{dpr}")
      for i, raw_x in repeated_x {
        assert_true(chart.sample_at(i) == Some((raw_x, [repeated_y[i]])))
      }
      assert_true(chart.sample_at(repeated_x.length()) is None)
      assert_eq(
        chart.nearest_x_sample(chart.val_to_pos(1, X)),
        Some((first_tie, 1.0)),
      )
    }
  }
}

///|
test "linear distinct raw pairs can still break at coincident projected points" {
  let domain = { min: -1, max: 1, }
  let plot = { left: 10, top: 20, width: 100, height: 100, }
  let a = { x: 10, y: 95, }
  let b = { x: 60, y: 70, }
  let c = { x: 110, y: 95, }
  for
    (x, y) in [
      (
        [-1.0, 0.0, 1.0e-20, 1.0],
        [Value(-0.5), Value(0), Value(0), Value(-0.5)],
      ),
      (
        [-1.0, 0.0, 0.0, 1.0],
        [Value(-0.5), Value(0), Value(1.0e-20), Value(-0.5)],
      ),
    ] {
    assert_true(
      series_paths(x, y, domain, domain, plot, false) == [[a, b], [b, c]],
    )
  }
  let vertical = { x: 60, y: 57.5, }
  assert_true(
    series_paths(
      [-1, 0, 0, 1],
      [Value(-0.5), Value(0), Value(0.25), Value(-0.5)],
      domain,
      domain,
      plot,
      false,
    ) ==
    [[a, b, vertical, c]],
  )
}

///|
test "linear outside segments still break the path at a shared clip endpoint" {
  let x = [1.0, 1.0, 1.0, 1.0]
  let domain = { min: 0, max: 2, }
  let y_view = { min: 0, max: 1, }
  let plot = { left: 10, top: 20, width: 100, height: 100, }
  let a = { x: 60, y: 120, }
  let b = { x: 60, y: 20, }
  let c = { x: 60, y: 70, }
  let repeated = [Value(0), Value(2), Value(2), Value(0.5)]
  let outside = [Value(0), Value(2), Value(2.5), Value(0.5)]
  for span_gaps in [false, true] {
    assert_true(
      series_paths(x, repeated, domain, y_view, plot, span_gaps) == [[a, b, c]],
    )
    assert_true(
      series_paths(x, outside, domain, y_view, plot, span_gaps) ==
      [[a, b], [b, c]],
    )
    for path_style in [StepAfter, StepBefore] {
      assert_true(
        series_paths(x, repeated, domain, y_view, plot, span_gaps, path_style~) ==
        [[a, b, c]],
      )
      assert_true(
        series_paths(x, outside, domain, y_view, plot, span_gaps, path_style~) ==
        [[a, b], [b, c]],
      )
    }
  }
}

///|
test "linear duplicate handling keeps raw gap boundaries and per-series spanning" {
  let domain = { min: 0, max: 2, }
  let plot = { left: 10, top: 20, width: 100, height: 100, }
  let x = [0.0, 1.0, 1.0, 1.0, 1.0, 2.0]
  let a = { x: 10, y: 120, }
  let b = { x: 60, y: 70, }
  let c = { x: 60, y: 95, }
  let d = { x: 110, y: 120, }
  let null_gap = [Value(0), Value(1), Value(1), Null, Value(0.5), Value(0)]
  assert_true(
    series_paths(x, null_gap, domain, domain, plot, false) == [[a, b], [c, d]],
  )
  assert_true(
    series_paths(x, null_gap, domain, domain, plot, true) == [[a, b, c, d]],
  )
  for skipped in [Null, Undefined] {
    let samples = [Value(0), Value(1), Value(1), skipped, Value(1), Value(0)]
    assert_true(
      series_paths(x, samples, domain, domain, plot, true) == [[a, b], [b, d]],
    )
  }
}

///|
test "linear stroke duplicates still count as raw values for isolated markers" {
  let chart = isolated_points_chart(
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    show_isolated_points=[true],
  )
  let x = [0.0, 1.0, 1.0, 2.0]
  let view = Explicit({ min: 0, max: 2, })
  chart.set_data(x, [[Null, Null, Null, Null]])
  chart.set_view(view, view)
  let empty = chart.draw().pixels
  chart.set_data(x, [[Null, Value(1), Value(1), Null]])
  chart.set_view(view, view)
  assert_true(chart.layout().paths[0].is_empty())
  assert_true(chart.draw().pixels == empty)
  chart.set_data(x, [[Null, Value(1), Undefined, Null]])
  chart.set_view(view, view)
  assert_true(chart.draw().pixels != empty)
}
