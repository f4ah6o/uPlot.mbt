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
