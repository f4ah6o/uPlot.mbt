///|
fn isolated_points_chart(
  font : Bytes,
  show_isolated_points~ : Array[Bool] = [],
  span_gaps~ : Array[Bool] = [],
  dpr~ : Double = 1,
) -> Chart raise ChartError {
  Chart::new_with_options(
    320,
    200,
    dpr,
    Axis::new("", 28, 50),
    Axis::new("", 56, 30),
    [{ color: @canvas.Color::rgb(255, 0, 0), width: 2, }],
    font,
    show_isolated_points~,
    span_gaps~,
  )
}

///|
test "null-isolated points follow whole runs and leave layouts intact" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let options = [true]
  let enabled = isolated_points_chart(font, show_isolated_points=options)
  options[0] = false
  let disabled = isolated_points_chart(font, show_isolated_points=[false])
  let legacy = isolated_points_chart(font)
  let spanning = isolated_points_chart(font, show_isolated_points=[true], span_gaps=[
    true,
  ])
  let view = Explicit({ min: -1, max: 6, })
  let y_view = Explicit({ min: -1, max: 2, })
  for
    (label, values, markers, has_line) in [
      ("right border", [Value(0), Null], [0], false),
      ("two borders", [Null, Value(0), Null], [1], false),
      ("both end runs", [Value(0), Null, Value(1)], [0, 2], false),
      (
        "undefined within a run",
        [Undefined, Value(0), Undefined, Null, Undefined, Value(1)],
        [1, 5],
        false,
      ),
      ("undefined joins a line", [Value(0), Undefined, Value(1)], [], true),
      ("no null border", [Undefined, Value(0)], [], false),
      ("no values", [Undefined, Null, Null], [], false),
      (
        "mixed line and marker",
        [Value(0), Undefined, Value(1), Null, Null, Value(0)],
        [5],
        true,
      ),
    ] {
    let x = values.mapi((i, _) => i.to_double())
    for chart in [enabled, disabled, legacy] {
      chart.set_data(x, [values])
      chart.set_view(view, y_view)
    }
    assert_true(enabled.current.paths == disabled.current.paths, msg=label)
    assert_eq(!enabled.current.paths[0].is_empty(), has_line, msg=label)
    let baseline = singleton_ink(disabled, red=true)
    let actual = singleton_ink(enabled, red=true)
    assert_true(legacy.draw().pixels == disabled.draw().pixels, msg=label)
    assert_true(baseline.all(p => actual.contains(p)), msg=label)
    let added = actual.filter(p => !baseline.contains(p))
    let centers = markers.map(i => {
      let y = match values[i] {
        Value(y) => y
        _ => abort("expected value")
      }
      {
        x: enabled.val_to_pos(x[i], X, canvas=true),
        y: enabled.val_to_pos(y, Y, canvas=true),
      }
    })
    assert_true(
      added.all(p => {
        centers.any(c => (p.x - c.x).abs() <= 3.5 && (p.y - c.y).abs() <= 3.5)
      }),
      msg=label,
    )
    assert_true(
      centers.all(c => {
        added.any(p => (p.x - c.x).abs() <= 1 && (p.y - c.y).abs() <= 1)
      }),
      msg=label,
    )
  }
  spanning.set_data([0, 1], [[Value(0), Null]])
  assert_true(singleton_ink(spanning, red=true).is_empty())
  let rejected = try {
    ignore(isolated_points_chart(font, show_isolated_points=[true, false]))
    false
  } catch {
    InvalidSeries => true
    _ => false
  }
  assert_true(rejected)
}

///|
test "isolated point raster matches singleton through range visibility and resize" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  for dpr in [1.25, 0.25, 0.125] {
    let enabled = isolated_points_chart(font, show_isolated_points=[true], dpr~)
    let legacy = isolated_points_chart(font, dpr~)
    let view = Explicit({ min: -1, max: 1, })
    let edge = Explicit({ min: 0, max: 1, })
    let opposite = Explicit({ min: -1, max: 0, })
    let outside = Explicit({ min: 0.001, max: 1, })
    for chart in [enabled, legacy] {
      chart.set_data([0], [[Value(3)]])
      chart.set_view(view, Explicit({ min: 1, max: 5, }))
    }
    assert_true(enabled.draw().pixels == legacy.draw().pixels)
    enabled.set_data_preserving_view([0, 1], [[Value(3), Null]])
    assert_true(enabled.draw().pixels == legacy.draw().pixels)
    for chart in [enabled, legacy] {
      chart.set_data_preserving_view([0], [[Value(0)]])
      chart.set_size(317.5, 201.25)
    }
    enabled.set_data_preserving_view([0, 1], [[Value(0), Null]])
    for
      (x, y, visible) in [
        (edge, opposite, true),
        (opposite, edge, true),
        (outside, view, false),
        (view, outside, false),
      ] {
      for chart in [enabled, legacy] {
        chart.set_view(x, y)
      }
      assert_true(enabled.draw().pixels == legacy.draw().pixels)
      if visible {
        check_fractional_singleton(enabled, "inclusive clip after resize")
      } else {
        assert_true(singleton_ink(enabled, red=true).is_empty())
      }
    }
    enabled.set_view(view, view)
    assert_true(enabled.set_series_visible(0, false))
    assert_true(singleton_ink(enabled, red=true).is_empty())
    assert_true(enabled.set_series_visible(0, true))
    check_fractional_singleton(enabled, "restored series")
    for chart in [enabled, legacy] {
      chart.set_data_preserving_view([0, 1, 2, 3], [
        [Value(0), Undefined, Value(1), Null],
      ])
      chart.set_view(Explicit({ min: -0.001, max: 0.001, }), view)
    }
    assert_true(enabled.draw().pixels == legacy.draw().pixels)
  }
}

///|
test "isolated point flags apply independently to each series" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let chart = Chart::new_with_options(
    320,
    200,
    1,
    Axis::new("", 28, 50),
    Axis::new("", 56, 30),
    [
      { color: @canvas.Color::rgb(255, 0, 0), width: 2, },
      { color: @canvas.Color::rgb(0, 0, 255), width: 2, },
    ],
    font,
    show_isolated_points=[true, false],
  )
  chart.set_data([0, 1], [[Value(0), Null], [Value(1), Null]])
  chart.set_view(Explicit({ min: -1, max: 2, }), Explicit({ min: -1, max: 2, }))
  assert_true(!singleton_ink(chart, red=true).is_empty())
  assert_true(singleton_ink(chart, red=false).is_empty())
}
