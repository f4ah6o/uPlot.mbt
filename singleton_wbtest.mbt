///|
fn singleton_ink(chart : Chart, red~ : Bool) -> Array[Point] {
  let canvas = chart.draw()
  let ink = []
  for y in 0..<canvas.height {
    for x in 0..<canvas.width {
      let i = (y * canvas.width + x) * 4
      let r = canvas.pixels[i]
      let b = canvas.pixels[i + 2]
      if (red && r > b) || (!red && b > r) {
        ink.push({ x: x.to_double() + 0.5, y: y.to_double() + 0.5, })
      }
    }
  }
  ink
}

///|
test "singleton raster uses current domains, clip, series color and DPR" {
  let font = @test_fs.read_file_to_bytes("vendor/cousine/Cousine-Regular.ttf")
  for dpr in [1.0, 1.25, 2.0] {
    let chart = Chart::new(
      320,
      200,
      dpr,
      Axis::new("", 28, 50),
      Axis::new("", 56, 30),
      [
        { color: @canvas.Color::rgb(255, 0, 0), width: 2, },
        { color: @canvas.Color::rgb(0, 0, 255), width: 2, },
      ],
      font,
    )
    let x_view = Explicit({ min: -2, max: 4, })
    let y_view = Explicit({ min: -2, max: 2, })
    assert_true(singleton_ink(chart, red=true).is_empty())
    chart.set_data([1], [[Value(0)], [Value(2)]])
    chart.set_view(x_view, y_view)
    let red = singleton_ink(chart, red=true)
    let blue = singleton_ink(chart, red=false)
    let plot = chart.plot_box()
    let x = chart.val_to_pos(1, X, canvas=true)
    let y = chart.val_to_pos(0, Y, canvas=true)
    assert_true(red.length() >= (12.0 * dpr * dpr).to_int())
    assert_true(red.any(p => (p.x - x).abs() < 1 && (p.y - y).abs() < 1))
    assert_true(
      red.all(p => (p.x - x).abs() <= 4 * dpr && (p.y - y).abs() <= 4 * dpr),
    )
    assert_true(blue.any(p => (p.x - x).abs() < 1 && p.y < plot.top + 2))
    assert_true(blue.all(p => p.y >= plot.top && p.y < plot.top + 4 * dpr))
    assert_true(chart.set_series_visible(1, false))
    assert_true(singleton_ink(chart, red=false).is_empty())
    assert_true(chart.set_series_visible(1, true))
    assert_true(singleton_ink(chart, red=false) == blue)

    // The marker radius overlaps the plot in each rejection case.
    chart.set_view(Explicit({ min: 1.001, max: 4, }), y_view)
    assert_true(singleton_ink(chart, red=true).is_empty())
    assert_true(singleton_ink(chart, red=false).is_empty())
    chart.set_view(x_view, Explicit({ min: 0.001, max: 1.999, }))
    assert_true(singleton_ink(chart, red=true).is_empty())
    assert_true(singleton_ink(chart, red=false).is_empty())

    chart.set_view(x_view, y_view)
    chart.set_data_preserving_view([1], [[Null], [Undefined]])
    assert_true(singleton_ink(chart, red=true).is_empty())
    assert_true(singleton_ink(chart, red=false).is_empty())
    chart.set_data_preserving_view([1], [[Value(0)], [Value(2)]])
    let before = chart.draw().pixels
    for nonfinite in [0.0 / 0.0, 1.0 / 0.0] {
      for
        (xs, values) in [
          ([nonfinite], [[Value(0)], [Value(2)]]),
          ([1.0], [[Value(nonfinite)], [Value(2)]]),
        ] {
        let rejected = try {
          chart.set_data(xs, values)
          false
        } catch {
          InvalidData => true
          _ => false
        }
        assert_true(rejected)
      }
    }
    assert_true(chart.draw().pixels == before)

    // Four rows with a repeated X, a split at Null and an Undefined skip.
    chart.set_data_preserving_view([0, 1, 1, 2], [
      [Value(0), Null, Undefined, Value(1)],
      [Null, Value(2), Undefined, Null],
    ])
    assert_true(singleton_ink(chart, red=true).is_empty())
    assert_true(singleton_ink(chart, red=false).is_empty())
    chart.set_data_preserving_view([0, 2], [[Value(0), Value(1)], [Null, Null]])
    assert_true(singleton_ink(chart, red=true).length() > red.length())
    assert_true(singleton_ink(chart, red=false).is_empty())
  }
}
