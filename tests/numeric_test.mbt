///|
test "numeric range policy (pinned upstream)" {
  for
    (lo, hi, padding, zero, min, max) in [
      (1.0, 5.0, 0.1, true, 0.6, 5.4),
      (-2.3, 3.7, 0.1, true, -2.9, 4.3),
      (5.0, 5.0, 0.1, true, 0.0, 10.0),
      (-5.0, -5.0, 0.1, true, -10.0, 0.0),
      (0.0, 0.0, 0.1, true, 0.0, 100.0),
      (1.00000001, 1.00000002, 0.1, true, 0.0, 2.0),
      (1.0e-28, 2.0e-28, 0.1, true, -1.0e-28, 4.0e-28),
      (0.1, 1.1, 0.1, true, 0.0, 1.2),
      (0.0, 9.0, 0.2, false, -1.8, 10.8),
    ] {
    let actual = @uplot.range_num(lo, hi, padding, zero)
    for (actual, expected) in [(actual.min, min), (actual.max, max)] {
      let bits = actual.reinterpret_as_int64() - expected.reinterpret_as_int64()
      assert_true(bits >= -8L && bits <= 8L, msg="\{actual} vs \{expected}")
    }
  }
}

///|
test "linear tick spacing and decimal labels" {
  let ticks = @uplot.linear_ticks({ min: -0.125, max: 0.14, }, 300, 40)
  assert_eq(ticks.map(tick => tick.label), [
    "-0.10", "-0.05", "0.00", "0.05", "0.10",
  ])
  let grouped = @uplot.linear_ticks({ min: 1000, max: 2001, }, 100, 49)
  assert_eq(grouped.map(tick => tick.label), ["1,000", "1,500", "2,000"])
}

///|
test "invalid ranges and tick options are rejected" {
  assert_true(
    try {
      ignore(@uplot.range_num(9.0, 1.0, 0.1, true))
      false
    } catch {
      @uplot.InvalidRange => true
      _ => false
    },
  )
  assert_true(
    try {
      ignore(@uplot.range_num(1.0, 2.0, -1.0, true))
      false
    } catch {
      @uplot.InvalidRange => true
      _ => false
    },
  )
  assert_true(
    try {
      ignore(@uplot.linear_ticks({ min: 1, max: 1, }, 20, 20))
      false
    } catch {
      @uplot.InvalidRange => true
      _ => false
    },
  )
  assert_true(
    try {
      ignore(@uplot.linear_ticks({ min: 1, max: 2, }, 20, 0))
      false
    } catch {
      @uplot.InvalidAxis => true
      _ => false
    },
  )
}

///|
test "small grid steps retain upstream decimal labels" {
  let ticks = @uplot.linear_ticks({ min: -5.0e-28, max: 1.0e-27, }, 284, 30)
  assert_eq(ticks.map(tick => tick.label), [
    "-0.0000000000000000000000000004", "-0.0000000000000000000000000002", "0.0000000000000000000000000000",
    "0.0000000000000000000000000002", "0.0000000000000000000000000004", "0.0000000000000000000000000006",
    "0.0000000000000000000000000008", "0.0000000000000000000000000010",
  ])
}
