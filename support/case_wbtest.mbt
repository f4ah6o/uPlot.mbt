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
test "common chart configuration requires boolean autoYFromCrossingSegments" {
  let axis =
    #|{"title":"","size":28,"titleSize":0,"spacing":50,"fontSize":12}
  fn config(option : String) -> String {
    let json =
      $|{"width":320,"height":200,"dpr":1,"xAxis":\{axis},"yAxis":\{axis},"series":[],"operations":[]\{option}}
    json
  }
  for
    (option, expected) in [
      ("", false),
      (",\"autoYFromCrossingSegments\":false", false),
      (",\"autoYFromCrossingSegments\":true", true),
    ] {
    assert_eq(
      Case::parse(config(option)).auto_y_from_crossing_segments,
      expected,
    )
  }
  for value in ["null", "0", "1", "\"true\"", "[]", "{}"] {
    let result = try {
      ignore(Case::parse(config(",\"autoYFromCrossingSegments\":\{value}")))
      false
    } catch {
      InvalidFixture("invalid autoYFromCrossingSegments") => true
      _ => false
    }
    assert_true(result, msg=value)
  }
}
