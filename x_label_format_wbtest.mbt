///|
test "UTC tick labels wrap exactly at days and safe integer limits" {
  let values : Array[Double] = [
    -9007199254740991, -86401, -86400, -86399, -1, 0, 1, 86400, 9007199254740991,
  ]
  // Put each tick into a short viewport so the span guard is also exercised.
  let actual = values.map(value => {
    let ticks : Array[Tick] = [{ value, label: "numeric", }]
    format_x_ticks_as_utc({ min: value - 1, max: value + 1, }, ticks)
    ticks[0].label
  })
  assert_eq(actual, [
    "16:23:29", "23:59:59", "00:00:00", "00:00:01", "23:59:59", "00:00:00", "00:00:01",
    "00:00:00", "07:36:31",
  ])
}

///|
test "UTC tick validation preserves all original strings on fallback" {
  for
    invalid in [
      -9007199254740992.0, 0.5, 9007199254740992.0, @double.infinity, @double.not_a_number,
    ] {
    let ticks : Array[Tick] = [
      { value: 0, label: "0.0", },
      { value: invalid, label: "unchanged", },
    ]
    format_x_ticks_as_utc({ min: 0, max: 1, }, ticks)
    assert_eq(ticks.map(tick => tick.label), ["0.0", "unchanged"])
  }
  for span in [86400.0, 86401.0] {
    let ticks : Array[Tick] = [{ value: 0, label: "0", }]
    format_x_ticks_as_utc({ min: 0, max: span, }, ticks)
    assert_eq(ticks[0].label, "0")
  }
  let ticks : Array[Tick] = [{ value: 0, label: "0", }]
  format_x_ticks_as_utc({ min: 0, max: 86399, }, ticks)
  assert_eq(ticks[0].label, "00:00:00")
}

///|
test "UTC tick helper distinguishes neighboring Double widths at one day" {
  for
    (min, width, expected) in [
      (-43199.999999999985, 86399.99999999999, "00:00:00"),
      (-43199.99999999999, 86400.0, "00:00:00"),
      (-43200.0, 86400.0, "0"),
      (-43200.00000000001, 86400.0, "0"),
    ] {
    assert_eq(43200.0 - min, width)
    let ticks : Array[Tick] = [{ value: 0, label: "0", }]
    format_x_ticks_as_utc({ min, max: 43200, }, ticks)
    assert_eq(ticks[0].label, expected)
  }
}

///|
test "UTC X day threshold uses the generated ticks after set_view" {
  let axis = { ..Axis::new("", 36, 50), title_size: 0, }
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  let series = [{ color: @canvas.Color::rgb(0, 90, 220), width: 2, }]
  let numeric = Chart::new(360, 200, 1, axis, axis, series, font)
  let utc = Chart::new_with_options(
    360,
    200,
    1,
    axis,
    axis,
    series,
    font,
    x_label_format=UtcUnixSeconds,
  )
  for
    (min, use_utc) in [
      (-43199.999999999985, true),
      (-43199.99999999999, true),
      (-43200.0, false),
      (-43200.00000000001, false),
    ] {
    let x = Explicit({ min, max: 43200, })
    let y = Explicit({ min: 0, max: 4, })
    numeric.set_view(x, y)
    utc.set_view(x, y)
    let ticks = utc.layout().x_ticks
    let numeric_ticks = numeric.layout().x_ticks
    assert_eq(ticks.map(tick => tick.value), [-40000, -20000, 0, 20000, 40000])
    assert_eq(
      ticks.map(tick => tick.position),
      numeric_ticks.map(tick => tick.position),
    )
    let labels = if use_utc {
      ["12:53:20", "18:26:40", "00:00:00", "05:33:20", "11:06:40"]
    } else {
      ["-40,000", "-20,000", "0", "20,000", "40,000"]
    }
    assert_eq(ticks.map(tick => tick.label), labels)
    if !use_utc {
      assert_true(utc.draw().pixels == numeric.draw().pixels)
    }
  }
}

///|
test "UTC label band matches independently painted clock strings" {
  let axis = { ..Axis::new("", 36, 50), title_size: 0, }
  let chart = Chart::new_with_options(
    360,
    200,
    1,
    axis,
    axis,
    [{ color: @canvas.Color::rgb(0, 90, 220), width: 2, }],
    @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf"),
    x_label_format=UtcUnixSeconds,
    hide_overlapping_x_labels=true,
  )
  chart.set_data([1700000000, 1700000001, 1700000002, 1700000003, 1700000004], [
    [Value(1), Value(3), Value(2), Value(3), Value(1)],
  ])
  chart.set_view(
    Explicit({ min: 1699999999.75, max: 1700000004.75, }),
    Explicit({ min: 0, max: 4, }),
  )
  let expected = @canvas.Canvas::new(360, 200)
  expected.pixels.fill(b'\xff')
  let pen = expected.context()
  pen.set_fill_style(@canvas.Color::black())
  for
    (label, x) in [
      ("22:13:20", 63),
      ("22:13:21", 123),
      ("22:13:22", 183),
      ("22:13:23", 243),
      ("22:13:24", 303),
    ] {
    text(pen, chart.font, 12, label, x.to_double(), 161, Center, Top)
  }
  let split = 161 * 360 * 4
  assert_true(chart.draw().pixels[split:] == expected.pixels[split:])
}

///|
test "UTC date-time ticks follow Gregorian day, month and year boundaries" {
  let cases : Array[(Double, String)] = [
    (-62167219200, "0000-01-01 00:00:00"),
    (-62162076304, "0000-02-29 12:34:56"),
    (-62135596800, "0001-01-01 00:00:00"),
    (-11670912001, "1600-02-29 23:59:59"),
    (-2203891201, "1900-02-28 23:59:59"),
    (-2203891200, "1900-03-01 00:00:00"),
    (-1, "1969-12-31 23:59:59"),
    (0, "1970-01-01 00:00:00"),
    (946684799, "1999-12-31 23:59:59"),
    (946684800, "2000-01-01 00:00:00"),
    (951782401, "2000-02-29 00:00:01"),
    (1709251199, "2024-02-29 23:59:59"),
    (1709251200, "2024-03-01 00:00:00"),
    (253402300799, "9999-12-31 23:59:59"),
  ]
  let ticks : Array[Tick] = cases.map(pair => { value: pair.0, label: "old", })
  format_x_ticks_as_utc_date_time(ticks)
  assert_eq(ticks.map(tick => (tick.value, tick.label)), cases)
}

///|
test "UTC date-time fallback never truncates or mixes unsupported ticks" {
  for
    invalid in [
      -62167219201.0, 253402300799.5, 253402300800.0, -0.5, 0.5, @double.infinity,
      @double.not_a_number,
    ] {
    let ticks : Array[Tick] = [
      { value: -1, label: "first", },
      { value: invalid, label: "unchanged", },
    ]
    format_x_ticks_as_utc_date_time(ticks)
    assert_eq(ticks.map(tick => tick.label), ["first", "unchanged"])
  }
}
