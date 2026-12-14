///|
test "fillTo uses finite JSON numbers even without a fill color" {
  let axis =
    #|{"title":"","size":28,"titleSize":0,"spacing":50,"fontSize":12}
  fn parse(style : String) -> Case raise {
    let json =
      $|{"width":320,"height":200,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"series":[{"color":"#ff0000","width":0\{style}}],"operations":[]}
    Case::parse(json)
  }
  assert_eq(parse("").fill_baselines, [0.0])
  for (value, expected) in [("-0", 0.0), ("50", 50.0), ("-34.5", -34.5)] {
    assert_eq(parse(",\"fillTo\":\{value}").fill_baselines, [expected])
  }
  for value in ["null", "true", "\"50\"", "[]", "{}", "1e309"] {
    let rejected = try {
      ignore(parse(",\"fillTo\":\{value}"))
      false
    } catch {
      _ => true
    }
    assert_true(rejected, msg=value)
  }
  let bar = parse(",\"pathStyle\":\"bars\",\"barWidthX\":1,\"fillTo\":null")
  assert_eq(bar.bar_width_x, Some(1.0))
  assert_true(bar.fill_baselines.is_empty())
}

///|
test "common chart configuration requires boolean showIsolatedPoints" {
  let axis =
    #|{"title":"","size":28,"titleSize":0,"spacing":50,"fontSize":12}
  fn config(style : String) -> String {
    let json =
      $|{"width":320,"height":200,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"series":[{"color":"#ff0000","width":2\{style}}],"operations":[]}
    json
  }
  for
    (style, expected) in [
      ("", false),
      (",\"showIsolatedPoints\":false", false),
      (",\"showIsolatedPoints\":true", true),
    ] {
    assert_true(Case::parse(config(style)).show_isolated_points == [expected])
  }
  for value in ["null", "0", "1", "\"true\"", "[]", "{}"] {
    let result = try {
      ignore(Case::parse(config(",\"showIsolatedPoints\":\{value}")))
      false
    } catch {
      InvalidFixture("invalid showIsolatedPoints") => true
      _ => false
    }
    assert_true(result, msg=value)
  }
}

///|
test "line points validate show, size and space before creating a chart" {
  let axis =
    #|{"title":"","size":28,"titleSize":0,"spacing":50,"fontSize":12}
  fn config(style : String) -> String {
    let json =
      $|{"width":320,"height":200,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"series":[{"color":"#ff0000","width":2\{style}}],"operations":[]}
    json
  }
  for
    (style, expected) in [
      ("", (@uplot.PointsShow::Off, None, None)),
      (",\"points\":{}", (Off, None, None)),
      (",\"points\":{\"show\":false}", (Off, None, None)),
      (",\"points\":{\"show\":true}", (On, None, None)),
      (",\"points\":{\"size\":0.5}", (Off, Some(0.5), None)),
      (",\"points\":{\"show\":true,\"size\":128}", (On, Some(128.0), None)),
      (
        ",\"points\":{\"show\":\"auto\",\"size\":15}",
        (ByDensity, Some(15.0), None),
      ),
      (
        ",\"points\":{\"show\":\"auto\",\"size\":15,\"space\":10.25}",
        (ByDensity, Some(15.0), Some(10.25)),
      ),
      (",\"points\":{\"space\":0}", (Off, None, Some(0.0))),
    ] {
    assert_eq(Case::parse(config(style)).points, [expected])
  }
  for literal in ["-0", "-0.0"] {
    let negative_zero = Case::parse(
      config(",\"points\":{\"show\":\"auto\",\"space\":\{literal}}"),
    ).points[0].2.unwrap()
    assert_eq(1.0 / negative_zero, -1.0 / 0.0)
  }
  for
    value in [
      "null", "true", "0", "[]", "{\"show\":null}", "{\"show\":\"true\"}", "{\"radius\":3}",
      "{\"size\":null}", "{\"size\":\"12\"}", "{\"size\":true}", "{\"size\":0}",
      "{\"size\":-1}", "{\"size\":128.01}", "{\"size\":1e999}", "{\"space\":null}",
      "{\"space\":\"10\"}", "{\"space\":true}", "{\"show\":false,\"space\":-1}",
      "{\"show\":true,\"space\":1e999}",
    ] {
    let rejected = try {
      ignore(Case::parse(config(",\"points\":\{value}")))
      false
    } catch {
      InvalidFixture(_) => true
      _ => false
    }
    assert_true(rejected, msg=value)
  }
  for
    value in [
      "{}", "{\"show\":false}", "{\"show\":true}", "true", "null", "[]", "{\"show\":\"true\",\"radius\":3}",
    ] {
    let parsed = Case::parse(
      config(",\"pathStyle\":\"bars\",\"barWidthX\":1,\"points\":\{value}"),
    )
    assert_eq(parsed.bar_width_x, Some(1.0))
    assert_true(parsed.points.is_empty(), msg=value)
  }
  let effective = config(",\"points\":{\"size\":100}").replace(
    old="\"dpr\":1",
    new="\"dpr\":3",
  )
  try {
    ignore(Case::parse(effective))
    fail("expected device diameter limit")
  } catch {
    InvalidFixture("invalid points.size") => ()
    err => raise err
  }
  for key in ["size", "space"] {
    try {
      ignore(
        Case::parse(
          config(
            ",\"pathStyle\":\"bars\",\"barWidthX\":1,\"points\":{\"\{key}\":6}",
          ),
        ),
      )
      fail("expected bar to reject \{key}")
    } catch {
      InvalidFixture(message) =>
        assert_eq(message, "points.\{key} is only supported for line series")
      err => raise err
    }
  }
}

///|
test "common chart configuration requires boolean top-level drawing options" {
  let axis =
    #|{"title":"","size":28,"titleSize":0,"spacing":50,"fontSize":12}
  fn config(option : String) -> String {
    let json =
      $|{"width":320,"height":200,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"series":[],"operations":[]\{option}}
    json
  }
  let omitted = Case::parse(config(""))
  assert_false(omitted.auto_y_from_crossing_segments)
  assert_false(omitted.hide_overlapping_x_labels)
  for name in ["autoYFromCrossingSegments", "hideOverlappingXLabels"] {
    for value in [false, true] {
      let prepared = Case::parse(config(",\"\{name}\":\{value}"))
      let actual = if name == "autoYFromCrossingSegments" {
        prepared.auto_y_from_crossing_segments
      } else {
        prepared.hide_overlapping_x_labels
      }
      assert_eq(actual, value, msg=name)
    }
    for value in ["null", "0", "1", "\"true\"", "[]", "{}"] {
      let result = try {
        ignore(Case::parse(config(",\"\{name}\":\{value}")))
        false
      } catch {
        InvalidFixture(message) => message == "invalid " + name
        _ => false
      }
      assert_true(result, msg="\{name}: \{value}")
    }
  }
}

///|
test "common chart configuration accepts only the named X label formats" {
  let axis =
    #|{"title":"","size":28,"titleSize":0,"spacing":50,"fontSize":12}
  fn parse(option : String) -> Case raise {
    let json =
      $|{"width":320,"height":200,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"series":[],"operations":[]\{option}}
    Case::parse(json)
  }
  assert_true(parse("").x_label_format is Numeric)
  assert_true(parse(",\"xLabelFormat\":\"numeric\"").x_label_format is Numeric)
  assert_true(
    parse(",\"xLabelFormat\":\"utcUnixSeconds\"").x_label_format
    is UtcUnixSeconds,
  )
  assert_true(
    parse(",\"xLabelFormat\":\"utcUnixSecondsDateTime\"").x_label_format
    is UtcUnixSecondsDateTime,
  )
  for value in ["null", "true", "1", "\"UTC\"", "[]", "{}"] {
    let result = try {
      ignore(parse(",\"xLabelFormat\":\{value}"))
      false
    } catch {
      InvalidFixture("invalid xLabelFormat") => true
      _ => false
    }
    assert_true(result, msg=value)
  }
}

///|
test "common chart configuration requires a fill color string" {
  let axis =
    #|{"title":"","size":28,"titleSize":0,"spacing":50,"fontSize":12}
  fn parse(style : String) -> Case raise {
    let json =
      $|{"width":320,"height":200,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"series":[{"color":"black","width":2\{style}}],"operations":[]}
    Case::parse(json)
  }
  assert_true(parse("").fills.is_empty())
  guard parse(",\"fill\":\"#11c6d277\"").fills is [Some(alpha)] else {
    fail("expected alpha color")
  }
  assert_eq(alpha.a, 119.0 / 255.0)
  guard parse(",\"fill\":\"transparent\"").fills is [Some(transparent)] else {
    fail("expected transparent color")
  }
  assert_eq(transparent.a, 0.0)
  let after = parse(",\"fill\":\"#11c6d277\",\"pathStyle\":\"stepAfter\"")
  assert_true(after.path_styles is [StepAfter] && after.fills is [Some(_)])
  let before = parse(",\"fill\":\"#11c6d277\",\"pathStyle\":\"stepBefore\"")
  assert_true(before.path_styles is [StepBefore] && before.fills is [Some(_)])
  for
    style in [
      ",\"fill\":null", ",\"fill\":true", ",\"fill\":1", ",\"fill\":{}", ",\"fill\":[]",
      ",\"fill\":\"invalid\"", ",\"fill\":\"invalid\",\"pathStyle\":\"stepAfter\"",
      ",\"fill\":null,\"pathStyle\":\"stepBefore\"", ",\"fill\":\"transparent\",\"pathStyle\":\"bars\"",
    ] {
    let rejected = try {
      ignore(parse(style))
      false
    } catch {
      _ => true
    }
    assert_true(rejected, msg=style)
  }
}

///|
test "common chart configuration validates grid, ticks, and border independently" {
  fn axis(visibility : String) -> String {
    (
      $|{"title":"","size":40,"titleSize":0,"spacing":50,"fontSize":12\{visibility}}
    )
  }
  fn parse(x : String, y : String) -> Case raise {
    Case::parse(
      (
        $|{"width":320,"height":192,"dpr":1,"xAxis":\{axis(x)},"yAxis":\{axis(y)},"series":[],"operations":[]}
      ),
    )
  }
  for name in ["grid", "ticks", "border"] {
    let default = name != "border"
    let disabled = ",\"\{name}\":{\"show\":false}"
    let enabled = ",\"\{name}\":{\"show\":true}"
    let empty = ",\"\{name}\":{}"
    for
      (x, y, expected_x, expected_y) in [
        ("", "", default, default),
        (empty, enabled, default, true),
        (disabled, empty, false, default),
        ("", disabled, default, false),
        (disabled, disabled, false, false),
      ] {
      let parsed = parse(x, y)
      let (grid, ticks, border) = match name {
        "grid" => ((expected_x, expected_y), (true, true), (false, false))
        "ticks" => ((true, true), (expected_x, expected_y), (false, false))
        _ => ((true, true), (true, true), (expected_x, expected_y))
      }
      assert_eq((parsed.x_grid_visible, parsed.y_grid_visible), grid)
      assert_eq((parsed.x_ticks_visible, parsed.y_ticks_visible), ticks)
      assert_eq((parsed.x_border_visible, parsed.y_border_visible), border)
      assert_eq((parsed.x_tick_size, parsed.y_tick_size), (None, None))
    }
    for bad in ["null", "false", "1", "\"false\"", "[]", "{}"] {
      for
        (fragment, message) in [
          (",\"\{name}\":\{bad}", "invalid \{name}"),
          (",\"\{name}\":{\"show\":\{bad}}", "invalid \{name}.show"),
        ] {
        if (bad == "false" && message == "invalid \{name}.show") ||
          (bad == "{}" && message == "invalid \{name}") {
          continue
        }
        for (x, y) in [(fragment, disabled), (disabled, fragment)] {
          let rejected = try {
            ignore(parse(x, y))
            false
          } catch {
            InvalidFixture(actual) => actual == message
            _ => false
          }
          assert_true(rejected, msg=fragment)
        }
      }
    }
  }
  let parsed = parse(
    (
      #|,"ticks":{"size":2.5}
    ),
    (
      #|,"ticks":{"show":false,"size":128}
    ),
  )
  assert_eq((parsed.x_tick_size, parsed.y_tick_size), (Some(2.5), Some(128.0)))
  assert_false(parsed.y_ticks_visible)
  assert_eq(parse("", ",\"ticks\":{\"size\":0}").y_tick_size, Some(0.0))
  for bad in ["-0.01", "128.01", "1e999", "null", "true", "\"5\"", "[]", "{}"] {
    let fragment = ",\"ticks\":{\"show\":false,\"size\":\{bad}}"
    for (x, y) in [(fragment, ""), ("", fragment)] {
      let rejected = try {
        ignore(parse(x, y))
        false
      } catch {
        InvalidFixture("invalid ticks.size") => true
        _ => false
      }
      assert_true(rejected, msg=fragment)
    }
  }
}

///|
test "line dash accepts exactly two finite positive lengths and no bars" {
  let axis =
    #|{"title":"","size":28,"titleSize":0,"spacing":50,"fontSize":12}
  fn parse(style : String) -> Case raise {
    let json =
      $|{"width":320,"height":200,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"series":[{"color":"#222222","width":2\{style}}],"operations":[]}
    Case::parse(json)
  }
  assert_true(parse("").line_dashes[0] is None)
  assert_true(
    parse(",\"dash\":[0.5,4],\"pathStyle\":\"stepAfter\"").line_dashes[0]
    is Some({ on: 0.5, off: 4, }),
  )
  for
    style in [
      ",\"dash\":null", ",\"dash\":{}", ",\"dash\":[]", ",\"dash\":[6]", ",\"dash\":[6,4,2]",
      ",\"dash\":[0,4]", ",\"dash\":[6,-4]", ",\"dash\":[\"6\",4]", ",\"dash\":[6,null]",
      ",\"dash\":[1e308,1e308]", ",\"pathStyle\":\"bars\",\"barWidthX\":1,\"dash\":[6,4]",
    ] {
    let rejected = try {
      ignore(parse(style))
      false
    } catch {
      InvalidFixture("invalid dash") => true
      _ => false
    }
    assert_true(rejected, msg=style)
  }
}
