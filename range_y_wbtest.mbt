///|
test "tick-aware range and splits match pinned default uPlot policy" {
  for
    (min, max, height, expected) in [
      (-2.3, 3.7, 284.0, [-4.0, -2.0, 0.0, 2.0, 4.0, 6.0]),
      (0.1, 1.1, 284.0, [0.0, 0.25, 0.5, 0.75, 1.0, 1.25]),
      (-1.1, -0.1, 284.0, [-1.25, -1.0, -0.75, -0.5, -0.25, 0.0]),
      (
        -1.0e-28,
        6.3e-28,
        284.0,
        [-2.0e-28, 0.0, 2.0e-28, 4.0e-28, 6.0e-28, 8.0e-28],
      ),
      (1.0e-32, 2.0e-32, 284.0, [0.0, 1.0e-32, 2.0e-32, 3.0e-32]),
      (1.0e-36, 2.0e-36, 284.0, [0.0, 1.0e-32]),
      (-5.0, -5.0, 284.0, [-10.0, -8.0, -6.0, -4.0, -2.0, 0.0]),
      (5.0, 5.0, 284.0, [0.0, 2.0, 4.0, 6.0, 8.0, 10.0]),
      (0.0, 0.0, 284.0, [0.0, 20.0, 40.0, 60.0, 80.0, 100.0]),
      (-2.3, 3.7, 20.0, [-10.0, 10.0]),
      (3.0, 4.0, 20.0, [2.5, 5.0]),
      (0.3, 0.7, 250.0, [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]),
      (
        1.0e15,
        1.0e15 + 1.0,
        284.0,
        [999_999_999_999_998.0, 1.0e15, 1_000_000_000_000_002.0],
      ),
    ] {
    let (range, ticks) = tick_aware_y(min, max, height)
    assert_eq(range.min, expected[0])
    assert_eq(range.max, expected[expected.length() - 1])
    assert_eq(ticks.map(tick => tick.value), expected)
  }
  let (_, ticks) = tick_aware_y(0.1, 1.1, 284.0)
  assert_eq(ticks.map(tick => tick.label), [
    "0.00", "0.25", "0.50", "0.75", "1.00", "1.25",
  ])
  let (_, large_ticks) = tick_aware_y(1.0e15, 1.0e15 + 1.0, 284.0)
  assert_eq(large_ticks.map(tick => tick.label), [
    "999,999,999,999,998", "1,000,000,000,000,000", "1,000,000,000,000,002",
  ])
}

///|
test "tick-aware axis rejects unusable data and unbounded interval counts" {
  for (min, max) in [(-1.0e308, 1.0e308), (8.5e15, 9.0e15), (9.0e15, 9.0e15)] {
    assert_true(
      try {
        ignore(tick_aware_y(min, max, 284.0))
        false
      } catch {
        InvalidRange => true
        _ => false
      },
    )
  }
  assert_true(
    try {
      ignore(tick_aware_y(0.0, 1.0, 5_000_050.0))
      false
    } catch {
      InvalidAxis => true
      _ => false
    },
  )
  let (_, sparse) = tick_aware_y(1.0e-36, 2.0e-36, 10_000_050.0)
  assert_eq(sparse.map(tick => tick.value), [0.0, 1.0e-32])
}
