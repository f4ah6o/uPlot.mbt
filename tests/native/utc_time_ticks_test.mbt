///|
async test "UTC minute and hour ticks follow data, zoom, and resize" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis =
    #|{"title":"","size":40,"titleSize":0,"spacing":70,"fontSize":12}
  fn prepare(
    option : String,
    dpr : Int32,
  ) -> (@support.Case, @uplot.Chart) raise {
    let config =
      $|{"width":640,"height":220,"dpr":\{dpr},"xAxis":\{axis},"yAxis":\{axis}\{option},"series":[{"color":"#005adc","width":2}],"operations":[
      $|{"kind":"data","x":[1736931600,1736931900,1736932200,1736932500,1736932800,1736933100,1736933400,1736933700,1736934000,1736934300,1736934600,1736934900,1736935200],"series":[[18,19,21,20,22,24,23,25,24,23,22,21,20]]},
      $|{"kind":"view","x":[1736932020,1736933820],"y":null},
      $|{"kind":"view","x":null,"y":null},
      $|{"kind":"resize","width":400,"height":220}]}
    let fixture = @support.Case::parse(config)
    (fixture, fixture.new_chart(font))
  }
  let start = 1736931600.0
  for dpr in [1, 2] {
    let (enabled, utc) = prepare(",\"utcTimeTicks\":true", dpr)
    let (disabled, numeric) = prepare(",\"utcTimeTicks\":false", dpr)
    let (omitted, default_chart) = prepare("", dpr)
    for
      (index, expected, previous) in [
        (
          0,
          [0, 600, 1200, 1800, 2400, 3000, 3600],
          [400, 900, 1400, 1900, 2400, 2900, 3400],
        ),
        (
          1,
          [600, 900, 1200, 1500, 1800, 2100],
          [650, 900, 1150, 1400, 1650, 1900, 2150],
        ),
        (
          2,
          [0, 600, 1200, 1800, 2400, 3000, 3600],
          [400, 900, 1400, 1900, 2400, 2900, 3400],
        ),
        (3, [0, 900, 1800, 2700, 3600], [400, 1400, 2400, 3400]),
      ] {
      enabled.apply(utc, index)
      disabled.apply(numeric, index)
      omitted.apply(default_chart, index)
      let time = utc.layout()
      let baseline = numeric.layout()
      assert_eq(time.x_ticks.map(t => (t.value - start).to_int()), expected)
      assert_eq(baseline.x_ticks.map(t => (t.value - start).to_int()), previous)
      assert_eq(
        @json.ToJson::to_json(baseline),
        @json.ToJson::to_json(default_chart.layout()),
      )
      assert_eq(
        @json.ToJson::to_json({ ..time, x_ticks: baseline.x_ticks, }),
        @json.ToJson::to_json(baseline),
      )
      if index == 0 {
        assert_true(numeric.draw().pixels == default_chart.draw().pixels)
      }
      assert_true(utc.sample_at(6) == Some((start + 1800, [Value(23)])))
      for tick in time.x_ticks {
        let fraction = (tick.value - time.x_range.min) /
          (time.x_range.max - time.x_range.min)
        assert_eq(tick.position, time.plot.left + fraction * time.plot.width)
      }
      assert_eq(
        time.x_ticks[0].label,
        if index == 1 {
          "09:10:00"
        } else {
          "09:00:00"
        },
      )
    }
  }
}

///|
async test "UTC tick spacing includes the exact CSS width threshold" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis =
    #|{"title":"","size":40,"titleSize":0,"spacing":60,"fontSize":12}
  let start = 1736931600.0
  for dpr in [1, 2] {
    let config =
      $|{"width":503,"height":220,"dpr":\{dpr},"xAxis":\{axis},"yAxis":\{axis},"utcTimeTicks":true,"series":[{"color":"#005adc","width":2}],"operations":[
      $|{"kind":"data","x":[1736931600,1736938200],"series":[[1,2]]},
      $|{"kind":"resize","width":504,"height":220},
      $|{"kind":"resize","width":505,"height":220}]}
    let fixture = @support.Case::parse(config)
    let chart = fixture.new_chart(font)
    for
      (index, plot_width, expected) in [
        (0, 439, [0, 1800, 3600, 5400]),
        (1, 440, [0, 900, 1800, 2700, 3600, 4500, 5400, 6300]),
        (2, 441, [0, 900, 1800, 2700, 3600, 4500, 5400, 6300]),
      ] {
      fixture.apply(chart, index)
      let layout = chart.layout()
      assert_eq(layout.plot.width, (plot_width * dpr).to_double())
      assert_eq(
        layout.x_ticks.map(tick => (tick.value - start).to_int()),
        expected,
      )
    }
  }
}

///|
async test "UTC minute ticks include the exact fractional CSS width" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis = @uplot.Axis::new("", 40, 60)
  let width = 344.1
  let below = (width.reinterpret_as_uint64() - 1UL).reinterpret_as_double()
  let chart = @uplot.Chart::new_with_options(
    width,
    220,
    1,
    axis,
    axis,
    [],
    font,
    utc_time_ticks=true,
  )
  chart.set_view(Explicit({ min: 0, max: 280.1, }), Auto)
  let layout = chart.layout()
  assert_eq(layout.plot.width, 280.1)
  assert_eq(
    layout.x_ticks.map(tick => (tick.value, tick.label, tick.position)),
    [
      (0, "00:00:00", 52),
      (60, "00:01:00", 112),
      (120, "00:02:00", 172),
      (180, "00:03:00", 232),
      (240, "00:04:00", 292),
    ],
  )
  chart.set_size(below, 220)
  let layout = chart.layout()
  assert_eq(layout.plot.width, 280.09999999999997)
  assert_eq(layout.x_ticks.map(tick => (tick.value, tick.label)), [
    (0, "0"),
    (100, "100"),
    (200, "200"),
  ])

  // At this width the rounded cross-products also tie just below the threshold.
  let width = 200.76
  chart.set_size(
    (width.reinterpret_as_uint64() - 1UL).reinterpret_as_double(),
    220,
  )
  chart.set_view(Explicit({ min: 0, max: 136.76, }), Auto)
  let layout = chart.layout()
  assert_true(layout.plot.width < 136.76)
  assert_eq(layout.plot.width * 60, 136.76 * 60)
  assert_eq(layout.x_ticks.map(tick => (tick.value, tick.label)), [
    (0, "0"),
    (100, "100"),
  ])
}

///|
async test "UTC minute spacing includes the exact decimal viewport" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis = @uplot.Axis::new("", 40, 64)
  let width = 267.2
  let below = (width.reinterpret_as_uint64() - 1UL).reinterpret_as_double()
  for dpr in [1.0, 2.0] {
    let chart = @uplot.Chart::new_with_options(
      width,
      220,
      dpr,
      axis,
      axis,
      [],
      font,
      utc_time_ticks=true,
    )
    chart.set_view(Explicit({ min: 8.7, max: 199.2, }), Auto)
    let layout = chart.layout()
    assert_eq(layout.plot.width, (width - 64) * dpr)
    assert_eq(layout.x_ticks.map(tick => (tick.value, tick.label)), [
      (60, "00:01:00"),
      (120, "00:02:00"),
      (180, "00:03:00"),
    ])
    assert_eq(layout.x_ticks[1].position - layout.x_ticks[0].position, 64 * dpr)
    assert_eq(layout.x_ticks[2].position - layout.x_ticks[1].position, 64 * dpr)
    chart.set_size(below, 220)
    assert_eq(chart.layout().x_ticks.map(tick => (tick.value, tick.label)), [
      (100, "100"),
    ])
  }
}

///|
async test "UTC grid uses exact 60-second and year-10000 boundaries" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis = @uplot.Axis::new("", 40, 70)
  let chart = @uplot.Chart::new_with_options(
    415.5,
    130,
    1,
    axis,
    axis,
    [],
    font,
    utc_time_ticks=true,
  )
  let just_below = -29.999999999999996
  assert_eq(30.0 - just_below, 60.0)
  chart.set_view(Explicit({ min: just_below, max: 30, }), Auto)
  assert_eq(chart.layout().plot.width, 351.5)
  assert_eq(chart.layout().x_ticks.map(tick => (tick.value, tick.label)), [
    (-20, "-20"),
    (0, "0"),
    (20, "20"),
  ])
  chart.set_view(Explicit({ min: -30, max: 30, }), Auto)
  assert_eq(chart.layout().x_ticks.map(tick => (tick.value, tick.label)), [
    (0, "00:00:00"),
  ])
  chart.set_view(Explicit({ min: 253402300739.5, max: 253402300799.5, }), Auto)
  assert_eq(chart.layout().x_ticks.map(tick => (tick.value, tick.label)), [
    (253402300740.0, "23:59:00"),
  ])
  chart.set_view(Explicit({ min: 253402300740.0, max: 253402300800.0, }), Auto)
  assert_eq(chart.layout().x_ticks.map(tick => (tick.value, tick.label)), [
    (253402300740.0, "253,402,300,740"),
    (253402300760.0, "253,402,300,760"),
    (253402300780.0, "253,402,300,780"),
    (253402300800.0, "253,402,300,800"),
  ])
}

///|
async test "UTC grid compares exact durations at every step and at one day" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis = @uplot.Axis::new("", 40, 70)
  let chart = @uplot.Chart::new_with_options(
    289,
    130,
    1,
    axis,
    axis,
    [],
    font,
    utc_time_ticks=true,
  )
  for
    seconds in [
      60.0, 300.0, 600.0, 900.0, 1800.0, 3600.0, 7200.0, 10800.0, 14400.0, 21600.0,
      28800.0, 43200.0, 86400.0,
    ] {
    let max = seconds / 2
    let min = -max
    // Move the negative endpoint one Double toward zero. Subtraction still
    // rounds to the same duration, so only the residual distinguishes them.
    let just_below = (min.reinterpret_as_uint64() - 1UL).reinterpret_as_double()
    assert_eq(max - just_below, seconds)
    // At 75 px the largest smaller-step ratio (0.8) gives only 60 px.
    // At 300 s use the reported 225 px plot, where the 60 s step gives 45 px.
    // At one day the 150 px plot admits the 12-hour step at 75 px.
    let plot_width = match seconds {
      300.0 => 225.0
      86400.0 => 150.0
      _ => 75.0
    }
    chart.set_size(plot_width + 64, 130)
    for lower in [just_below, min] {
      let range : @uplot.Range = { min: lower, max, }
      chart.set_view(Explicit(range), Auto)
      let layout = chart.layout()
      assert_eq(layout.plot.width, plot_width)
      let ticks = layout.x_ticks.map(tick => (tick.value, tick.label))
      let expected : Array[(Double, String)] = if seconds == 86400 &&
        lower == just_below {
        [(0, "00:00:00"), (43200, "12:00:00")]
      } else if seconds != 86400 && lower == min {
        [(0, "00:00:00")]
      } else {
        @uplot.linear_ticks(range, plot_width, 70).map(tick => {
          (tick.value, tick.label)
        })
      }
      assert_eq(ticks, expected)
    }
  }
}

///|
async test "UTC tick lattice handles fractional edges and falls back outside its domain" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis = @uplot.Axis::new("", 40, 70)
  let time = @uplot.Chart::new_with_options(
    415.5,
    130,
    1,
    axis,
    axis,
    [],
    font,
    utc_time_ticks=true,
    x_label_format=UtcUnixSecondsDateTime,
  )
  let baseline = @uplot.Chart::new_with_options(
    415.5,
    130,
    1,
    axis,
    axis,
    [],
    font,
    x_label_format=UtcUnixSecondsDateTime,
  )
  for
    (min, max, ticks, labels) in [
      (
        -120.25,
        120.25,
        [-120, -60, 0, 60, 120],
        [
          "1969-12-31 23:58:00", "1969-12-31 23:59:00", "1970-01-01 00:00:00", "1970-01-01 00:01:00",
          "1970-01-01 00:02:00",
        ],
      ),
      (
        -119.75,
        119.75,
        [-60, 0, 60],
        ["1969-12-31 23:59:00", "1970-01-01 00:00:00", "1970-01-01 00:01:00"],
      ),
      (
        1709161200.0,
        1709175600.0,
        [1709161200, 1709164800, 1709168400, 1709172000, 1709175600],
        [
          "2024-02-28 23:00:00", "2024-02-29 00:00:00", "2024-02-29 01:00:00", "2024-02-29 02:00:00",
          "2024-02-29 03:00:00",
        ],
      ),
    ] {
    time.set_view(Explicit({ min, max, }), Auto)
    assert_eq(time.layout().plot.width, 351.5)
    assert_eq(
      time.layout().x_ticks.map(tick => tick.value),
      ticks.map(value => value.to_double()),
    )
    assert_eq(time.layout().x_ticks.map(tick => tick.label), labels)
  }
  for
    (min, max) in [
      (0.125, 59.875),
      (-43200.0, 43200.0),
      (-62167219201.0, -62167218400.0),
      (253402300000.0, 253402300800.0),
      (9007199254740900.0, 9007199254741200.0),
      (1.0e-300, 2.0e-300),
    ] {
    let view = @uplot.Domain::Explicit({ min, max, })
    time.set_view(view, Auto)
    baseline.set_view(view, Auto)
    assert_eq(
      @json.ToJson::to_json(time.layout()),
      @json.ToJson::to_json(baseline.layout()),
    )
  }
  time.set_size(100, 130)
  baseline.set_size(100, 130)
  let narrow = @uplot.Domain::Explicit({ min: 0, max: 3600, })
  time.set_view(narrow, Auto)
  baseline.set_view(narrow, Auto)
  assert_eq(
    @json.ToJson::to_json(time.layout()),
    @json.ToJson::to_json(baseline.layout()),
  )
}
