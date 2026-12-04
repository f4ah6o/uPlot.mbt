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
test "common chart configuration validates both grid objects independently" {
  fn axis(grid : String) -> String {
    (
      $|{"title":"","size":40,"titleSize":0,"spacing":50,"fontSize":12\{grid}}
    )
  }
  fn parse(x : String, y : String) -> Case raise {
    Case::parse(
      (
        $|{"width":320,"height":192,"dpr":1,"xAxis":\{axis(x)},"yAxis":\{axis(y)},"series":[],"operations":[]}
      ),
    )
  }
  let disabled = ",\"grid\":{\"show\":false}"
  let enabled = ",\"grid\":{\"show\":true}"
  let empty = ",\"grid\":{}"
  for
    (x, y, expected_x, expected_y) in [
      ("", "", true, true),
      (empty, enabled, true, true),
      (disabled, empty, false, true),
      ("", disabled, true, false),
      (disabled, disabled, false, false),
    ] {
    let parsed = parse(x, y)
    assert_eq(parsed.x_grid_visible, expected_x)
    assert_eq(parsed.y_grid_visible, expected_y)
  }
  for bad in ["null", "false", "1", "\"false\"", "[]"] {
    for
      (fragment, message) in [
        (",\"grid\":\{bad}", "invalid grid"),
        (",\"grid\":{\"show\":\{bad}}", "invalid grid.show"),
      ] {
      // false is a valid show value.
      if bad == "false" && message == "invalid grid.show" {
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
