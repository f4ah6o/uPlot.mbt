///|
async test "native JSON mixed stepped targets render and zoom in both orders" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis =
    #|{"title":"","size":40,"titleSize":0,"spacing":50,"fontSize":12,"show":false}
  let bar =
    #|{"color":"#1471da","width":2,"pathStyle":"bars","barWidthX":0.6}
  let bars = "[4,9,7,6]"
  let targets = "[3,3,8,8]"
  fn config(styles : String, samples : String) -> String {
    (
      $|{"width":400,"height":200,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"autoYFromCrossingSegments":true,"series":[\{styles}],"operations":[
      $|{"kind":"data","x":[1,2,3,4],"series":[\{samples}]},
      $|{"kind":"view","x":[0.5,4.5],"y":[0,12]},
      $|{"kind":"view","x":[2.4,2.6],"y":null}]}
    )
  }
  fn activate(
    styles : String,
    samples : String,
  ) -> (@support.Case, @uplot.Chart) raise {
    let fixture = @support.Case::parse(config(styles, samples))
    fixture.validate_bars(font)
    let chart = fixture.new_chart(font)
    fixture.apply(chart, 0)
    fixture.apply(chart, 1)
    (fixture, chart)
  }
  let (_, standalone_bar) = activate(bar, bars)
  let bar_pixels = standalone_bar.draw().pixels
  let red = [220, 48, 0, 255]
  let blue = [20, 113, 218, 255]
  let white = [255, 255, 255, 255]
  for (style, plateau) in [("stepAfter", 3.0), ("stepBefore", 8.0)] {
    let line =
      $|{"color":"#dc3000","width":3,"pathStyle":"\{style}"}
    let (line_case, standalone_line) = activate(line, targets)
    let line_pixels = standalone_line.draw().pixels
    line_case.apply(standalone_line, 2)
    let line_range = standalone_line.view_ranges().y_range
    assert_true(line_range == @uplot.range_num(plateau, plateau, 0.1, true))
    for bar_index in [0, 1] {
      let line_index = 1 - bar_index
      let (fixture, chart) = if bar_index == 0 {
        activate("\{bar},\{line}", "\{bars},\{targets}")
      } else {
        activate("\{line},\{bar}", "\{targets},\{bars}")
      }
      let layout = chart.layout()
      assert_true(layout.paths[bar_index].is_empty())
      assert_false(layout.paths[line_index].is_empty())
      let raster = chart.draw()
      fn rgba(x : Double, y : Double) -> Array[Int32] {
        let col = chart.val_to_pos(x, X, canvas=true).floor().to_int()
        let row = chart.val_to_pos(y, Y, canvas=true).floor().to_int()
        let offset = (row * raster.width + col) * 4
        Array::makei(4, i => raster.pixels[offset + i].to_int())
      }
      assert_eq(rgba(2.5, plateau), red)
      assert_eq(rgba(2.5, 5.5), white)
      assert_eq(rgba(2, 1), blue)
      assert_eq(rgba(1.9, 3), if bar_index == 0 { red } else { blue })
      assert_true(chart.set_series_visible(bar_index, false))
      assert_true(chart.draw().pixels == line_pixels)
      assert_true(chart.set_series_visible(bar_index, true))
      assert_true(chart.set_series_visible(line_index, false))
      assert_true(chart.draw().pixels == bar_pixels)
      assert_true(chart.set_series_visible(line_index, true))
      fixture.apply(chart, 2)
      assert_true(chart.view_ranges().y_range == line_range)
    }
  }
}

///|
async test "native JSON draws one bar in declaration order with two lines" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis =
    #|{"title":"","size":40,"titleSize":0,"spacing":50,"fontSize":12,"show":false}
  let bar =
    #|{"color":"#1471da","width":2,"pathStyle":"bars","barWidthX":0.6}
  let step =
    #|{"color":"#dc3000","width":3,"pathStyle":"stepAfter"}
  let forecast =
    #|{"color":"#008000","width":3,"pathStyle":"linear"}
  let bars = "[4,9,12,6]"
  let targets = "[8,8,10,10]"
  let forecasts = "[3,4,5,6]"
  let red = [220, 48, 0, 255]
  let blue = [20, 113, 218, 255]
  let green = [0, 128, 0, 255]
  for dpr in [1.0, 1.25, 2.0] {
    for bar_index, order in [[0, 1, 2], [1, 0, 2], [1, 2, 0]] {
      let styles = [bar, step, forecast]
      let samples = [bars, targets, forecasts]
      let styles = order.map(index => styles[index]).join(",")
      let samples = order.map(index => samples[index]).join(",")
      let json =
        $|{"width":400,"height":200,"dpr":\{dpr},"xAxis":\{axis},"yAxis":\{axis},"series":[\{styles}],"operations":[
        $|{"kind":"data","x":[1,2,3,4],"series":[\{samples}]},
        $|{"kind":"view","x":[0.5,4.5],"y":[0,14]}]}
      let fixture = @support.Case::parse(json)
      fixture.validate_bars(font)
      let chart = fixture.new_chart(font)
      fixture.apply(chart, 0)
      fixture.apply(chart, 1)
      let raster = chart.draw()
      fn rgba(x : Double, y : Double) -> Array[Int32] {
        let col = chart.val_to_pos(x, X, canvas=true).floor().to_int()
        let row = chart.val_to_pos(y, Y, canvas=true).floor().to_int()
        let offset = (row * raster.width + col) * 4
        Array::makei(4, i => raster.pixels[offset + i].to_int())
      }
      assert_eq(rgba(3.2, 10), if bar_index == 0 { red } else { blue })
      assert_eq(rgba(2, 4), if bar_index == 2 { blue } else { green })
      assert_eq(rgba(2.5, 8), red)
    }
  }
}

///|
async test "public mixed bar conversion rejects a stepped bar index" {
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  let axis = @uplot.Axis::new("", 40, 50)
  let series : @uplot.Series = { color: @canvas.Color::black(), width: 2, }
  for step in [@uplot.PathStyle::StepAfter, StepBefore] {
    for bar_index in [0, 1] {
      let path_styles : Array[@uplot.PathStyle] = if bar_index == 0 {
        [Linear, step]
      } else {
        [step, Linear]
      }
      let chart = @uplot.Chart::new_with_options(
        400,
        200,
        1,
        axis,
        axis,
        [series, series],
        font,
        path_styles~,
      )
      let before = @json.ToJson::to_json(chart.layout())
      try {
        chart.enable_series_bars(1 - bar_index, 0.6)
        fail("converted a stepped series to bars")
      } catch {
        @uplot.InvalidSeries => ()
        err => raise err
      }
      assert_eq(@json.ToJson::to_json(chart.layout()), before)
      chart.enable_series_bars(bar_index, 0.6)
    }
  }
}
