///|
fn visibility_chart(mode : YAutoRange) -> Chart raise {
  Chart::new_with_options(
    313.5,
    196.25,
    1.25,
    Axis::new("X", 28, 50),
    Axis::new("Y", 56, 30),
    [
      { color: @canvas.Color::black(), width: 2, },
      { color: @canvas.Color::black(), width: 3, },
    ],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    y_auto_range=mode,
    path_styles=[Linear, StepAfter],
    span_gaps=[false, true],
  )
}

///|
test "visibility preserves path indices, X, raw rows and explicit Y" {
  let chart = visibility_chart(Padded)
  let x = [0.0, 1.0, 1.0, 2.0, 3.0, 4.0]
  let rows = [
    [Value(-900), Value(0), Null, Undefined, Value(10), Value(900)],
    [Value(100), Value(110), Null, Value(200), Value(300), Value(350)],
  ]
  let x_range = { min: 1.0, max: 3.0, }
  let y_range = { min: -30.0, max: 400.0, }
  chart.set_data(x, rows)
  chart.set_view(Explicit(x_range), Explicit(y_range))
  let before = chart.layout()
  assert_false(before.paths[1].is_empty())
  assert_false(chart.set_series_visible(-1, false))
  assert_false(chart.set_series_visible(2, false))
  assert_false(chart.set_series_visible(1, true))
  assert_true(chart.set_series_visible(1, false))
  assert_false(chart.set_series_visible(1, false))
  let hidden = chart.layout()
  assert_true(hidden.paths == [before.paths[0], []])
  assert_true(hidden.x_range == x_range)
  assert_true(hidden.y_range == y_range)
  assert_true(
    @json.ToJson::to_json(hidden.plot) == @json.ToJson::to_json(before.plot),
  )

  chart.set_view(Explicit(x_range), Auto)
  assert_true(chart.layout().y_range == range_num(0, 10, 0.1, true))
  assert_true(chart.sample_at(1) == Some((1.0, [Value(0), Value(110)])))
  assert_true(chart.sample_at(2) == Some((1.0, [Null, Null])))
  assert_true(chart.sample_at(3) == Some((2.0, [Undefined, Value(200)])))
  assert_true(chart.set_series_visible(0, false))
  assert_true(chart.layout().paths == [[], []])
  assert_true(chart.layout().x_range == x_range)
  assert_true(chart.layout().y_range == { min: 0, max: 100, })
  assert_true(chart.nearest_x_sample(0) == Some((1, 1.0)))

  assert_true(chart.set_series_visible(1, true))
  chart.set_view(Explicit(x_range), Explicit(y_range))
  assert_true(chart.layout().paths == [[], before.paths[1]])
  assert_true(chart.set_series_visible(0, true))
  assert_true(chart.layout().paths == before.paths)
}

///|
test "replacement and resize retain visibility and reject an invalid show atomically" {
  for mode in [Padded, TickAware] {
    let chart = visibility_chart(mode)
    let x = [0.0, 1.0, 2.0, 3.0]
    let rows = [
      [Value(-90), Value(20), Value(40), Value(90)],
      [Value(-1.7e308), Value(-1.7e308), Value(1.7e308), Value(1.7e308)],
    ]
    let range = { min: 1.0, max: 2.0, }
    assert_true(chart.set_series_visible(1, false))
    chart.set_view(Explicit(range), Auto)
    chart.set_data_preserving_view(x, rows)
    assert_true(chart.layout().x_range == range)
    assert_true(chart.layout().paths[1].is_empty())
    chart.set_data(x, rows)
    assert_true(chart.layout().x_range == { min: 0, max: 3, })
    chart.set_size(290.25, 207.5)
    chart.set_view(Explicit(range), Auto)
    let before = @json.ToJson::to_json(chart.layout())
    let pixels = chart.draw().pixels
    let failed = try {
      ignore(chart.set_series_visible(1, true))
      false
    } catch {
      InvalidRange => true
      _ => false
    }
    assert_true(failed)
    assert_false(chart.set_series_visible(1, false))
    assert_true(@json.ToJson::to_json(chart.layout()) == before)
    assert_true(chart.draw().pixels == pixels)
    assert_true(chart.sample_at(1) == Some((1.0, [Value(20), Value(-1.7e308)])))
    chart.set_view(Explicit(range), Explicit({ min: -100, max: 100, }))
    assert_true(chart.set_series_visible(1, true))
    assert_false(chart.set_series_visible(1, true))
    chart.set_data(x, [rows[0], [Value(0), Value(10), Value(20), Value(30)]])
    assert_false(chart.layout().paths[1].is_empty())
  }
}
