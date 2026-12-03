///|
priv struct YGrid {
  range : Range
  step : Double
  digits : Int32
  intervals : Double
}

///|
const MAX_SAFE_GRID_INTEGER : Double = 9_007_199_254_740_991.0

///|
fn y_grid_edge(
  bound : Double,
  step : Double,
  digits : Int32,
  direction : Int32,
) -> Double {
  let rounded = round_grid(bound, step, direction)
  // The shared rounding tolerance must never put a grid edge inside the
  // padded bounds.
  if (rounded - bound) * direction.to_double() < 0 {
    round_decimal(rounded + step * direction.to_double(), digits)
  } else {
    rounded
  }
}

///|
// The default policy from uPlot's rangeY at 2cf3fca2, with unbounded hard
// limits, no user-specified soft limits and approximate tick counts.
// SPDX-License-Identifier: MIT
fn select_y_grid(
  data_min : Double,
  data_max : Double,
  target : Double,
) -> YGrid raise ChartError {
  let span = data_max - data_min
  guard data_min.is_finite() &&
    data_max.is_finite() &&
    span.is_finite() &&
    span >= 0 else {
    raise InvalidRange
  }
  let threshold = span * 0.1
  let anchor_min = data_min >= 0 &&
    data_min - threshold <= max_num(data_min, threshold) * EPSILON * 2.0
  let anchor_max = data_max <= 0 &&
    !(anchor_min && data_max == 0) &&
    -data_max - threshold <= max_num(-data_max, threshold) * EPSILON * 2.0
  let fallback_min = if span == 0 {
    data_min - data_min.abs()
  } else {
    data_min
  }
  let fallback_max = if span != 0 {
    data_max
  } else if data_max == 0 {
    100.0
  } else {
    data_max + data_max.abs()
  }
  let lo = if anchor_min { 0.0 } else { fallback_min - span * 0.1 }
  let hi = if anchor_max { 0.0 } else { fallback_max + span * 0.1 }
  let required = hi - lo
  guard required.is_finite() else { raise InvalidRange }
  let min_step = required / target
  let mut best : YGrid? = None
  for index, candidate in increments {
    // Include the grid before the first candidate at or above min_step.
    if increments.get(index + 1) is Some((next, _)) && next < min_step {
      continue
    }
    let (step, digits) = candidate
    let magnitude = max_num(lo.abs(), hi.abs()) + target * step
    if digits > 32 ||
      magnitude / step >= 1.0e15 ||
      magnitude > MAX_SAFE_GRID_INTEGER ||
      (digits > 0 && magnitude * pow10(digits) >= 1.0e15) {
      continue
    }
    let lower = if anchor_min { 0.0 } else { y_grid_edge(lo, step, digits, -1) }
    let upper = if anchor_max { 0.0 } else { y_grid_edge(hi, step, digits, 1) }
    let used = ((upper - lower) / step + 0.5).floor()
    let (min, max, intervals) = if target > 1 {
      (lower, upper, used)
    } else if anchor_min {
      (0.0, round_decimal(step, digits), 1.0)
    } else if anchor_max {
      (round_decimal(-step, digits), 0.0, 1.0)
    } else if lower < 0 && upper > 0 && step >= fallback_max - fallback_min {
      // A short mixed-sign axis can use its two rounded endpoints.
      (lower, upper, 1.0)
    } else {
      if used > 1 {
        continue
      }
      (lower, round_decimal(lower + step, digits), 1.0)
    }
    let range : Range = { min, max, }
    let magnitude = max_num(min.abs(), max.abs())
    if intervals < 1 ||
      !range.valid() ||
      min > lo ||
      max < hi ||
      magnitude > MAX_SAFE_GRID_INTEGER ||
      (digits > 0 && magnitude * pow10(digits) >= 1.0e15) {
      continue
    }
    let grid : YGrid = { range, step, digits, intervals, }
    match best {
      Some(previous) if (intervals - target).abs() >
        (previous.intervals - target).abs() => ()
      _ => best = Some(grid)
    }
    if intervals <= target {
      break
    }
  }
  guard best is Some(grid) else { raise InvalidRange }
  grid
}

///|
fn tick_aware_y(
  min : Double,
  max : Double,
  css_height : Double,
) -> (Range, Array[Tick]) raise ChartError {
  guard css_height.is_finite() && css_height > 0 else { raise InvalidAxis }
  let target = css_height / 50.0
  let target = max_num(1.0, (target + @math.exp(-target / 3.0) + 0.5).floor())
  guard target <= MAX_SAFE_GRID_INTEGER else { raise InvalidRange }
  let { range, step, digits, intervals, } = select_y_grid(min, max, target)
  guard intervals <= MAX_AXIS_INTERVALS else { raise InvalidAxis }
  let values = [range.min]
  if intervals == 1 {
    values.push(range.max)
  } else {
    let digits = digits.max(decimal_digits(range.min))
    let mut value = range.min
    for _ in 0..<intervals.to_int() {
      let next = round_decimal(value + step, digits)
      guard value < next && next <= range.max else { raise InvalidRange }
      values.push(if next == 0 { 0.0 } else { next })
      value = next
    }
    guard value == range.max else { raise InvalidRange }
  }
  let mut label_digits = 0
  for value in values {
    label_digits = label_digits.max(decimal_digits(value))
  }
  (
    range,
    values.map(value => { value, label: format_tick(value, label_digits), }),
  )
}
