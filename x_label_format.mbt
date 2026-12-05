///|
const UTC_DATE_MIN : Double = -62167219200.0

///|
const UTC_DATE_END : Double = 253402300800.0

///|
fn utc_span_less_than(range : Range, span : Double, boundary : Double) -> Bool {
  if span != boundary {
    return span < boundary
  }
  utc_span_residual(range, span) < 0
}

///|
// TwoDiff recovers the rounding residual of max - min.
fn utc_span_residual(range : Range, span : Double) -> Double {
  let min_virtual = range.max - span
  let max_virtual = span + min_virtual
  range.max - max_virtual + (min_virtual - range.min)
}

///|
fn format_x_ticks_as_utc(range : Range, ticks : Array[Tick]) -> Unit {
  guard utc_span_less_than(range, range.max - range.min, 86400) else { return }
  // Validate the whole viewport before changing any label.
  for tick in ticks {
    let value = tick.value
    guard value.is_finite() &&
      value.abs() <= 9007199254740991.0 &&
      value == value.floor() else {
      return
    }
  }
  for index, tick in ticks {
    ticks[index] = { ..tick, label: utc_clock_label(tick.value.to_int64()), }
  }
}

///|
fn utc_clock_label(unix_seconds : Int64) -> String {
  let remainder = unix_seconds % 86400L
  let seconds = if remainder < 0L {
    (remainder + 86400L).to_int()
  } else {
    remainder.to_int()
  }
  "\{two_digits(seconds / 3600)}:\{two_digits(seconds / 60 % 60)}:\{two_digits(seconds % 60)}"
}

///|
fn two_digits(value : Int32) -> String {
  if value < 10 {
    "0\{value}"
  } else {
    value.to_string()
  }
}

///|
fn format_x_ticks_as_utc_date_time(ticks : Array[Tick]) -> Unit {
  // Validate all ticks first, so an unsupported tick cannot leave mixed labels.
  for tick in ticks {
    let value = tick.value
    guard value.is_finite() &&
      value >= UTC_DATE_MIN &&
      value < UTC_DATE_END &&
      value == value.floor() else {
      return
    }
  }
  for index, tick in ticks {
    ticks[index] = {
      ..tick,
      label: utc_date_time_label(tick.value.to_int64()),
    }
  }
}

///|
fn utc_date_time_label(unix_seconds : Int64) -> String {
  // Shift to 0000-01-01 UTC before division, so earlier Unix dates also
  // round down to the correct civil day. Every supported day is nonnegative.
  let day = ((unix_seconds + 62167219200L) / 86400L).to_int()
  let mut lo = 0
  let mut hi = 10000
  while hi - lo > 1 {
    let mid = (lo + hi) / 2
    if days_before_year(mid) <= day {
      lo = mid
    } else {
      hi = mid
    }
  }
  let year = lo
  let mut month = 1
  let mut remaining = day - days_before_year(year)
  while true {
    let length = match month {
      2 =>
        if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) {
          29
        } else {
          28
        }
      4 | 6 | 9 | 11 => 30
      _ => 31
    }
    if remaining < length {
      break
    }
    remaining -= length
    month += 1
  }
  "\{two_digits(year / 100)}\{two_digits(year % 100)}-\{two_digits(month)}-\{two_digits(remaining + 1)} \{utc_clock_label(unix_seconds)}"
}

///|
fn days_before_year(year : Int32) -> Int32 {
  // Count each leap day in the years 0 through year - 1, including year 0.
  year * 365 + (year + 3) / 4 - (year + 99) / 100 + (year + 399) / 400
}

///|
// Fixed minute/hour steps from the pinned upstream time axis. Each divides
// a UTC day, so the epoch lattice also aligns with every UTC midnight.
let utc_time_steps : FixedArray[Int64] = [
  60L, 300L, 600L, 900L, 1800L, 3600L, 7200L, 10800L, 14400L, 21600L, 28800L, 43200L,
]

///|
// Decode a positive finite Double as an integer significand times 2^exponent.
fn positive_double_parts(value : Double) -> (BigInt, Int32) {
  let bits = value.reinterpret_as_uint64()
  let exponent = (bits >> 52).to_int()
  let fraction = bits & 0x000f_ffff_ffff_ffffUL
  if exponent == 0 {
    (BigInt::from_uint64(fraction), -1074)
  } else {
    (BigInt::from_uint64(fraction | 0x0010_0000_0000_0000UL), exponent - 1075)
  }
}

///|
fn utc_step_fits_spacing(
  width : Double,
  seconds : Double,
  spacing : Double,
  span : Double,
  residual : Double,
) -> Bool {
  if residual == 0 {
    let available = width * seconds
    let required = spacing * span
    // With an exact span, distinct rounded products preserve their order.
    if available != required {
      return available > required
    }
  }
  // Compare width * seconds with spacing * (span + residual) at a common
  // binary exponent. Rounded products can misorder the exact comparison
  // even when they differ, because one product used the rounded span.
  let (width_bits, width_exponent) = positive_double_parts(width)
  let (step_bits, step_exponent) = positive_double_parts(seconds)
  let (spacing_bits, spacing_exponent) = positive_double_parts(spacing)
  let (span_bits, span_exponent) = positive_double_parts(span)
  let (residual_bits, residual_exponent) = if residual == 0 {
    (0N, span_exponent)
  } else {
    let (bits, exponent) = positive_double_parts(residual.abs())
    (if residual < 0 { -bits } else { bits }, exponent)
  }
  let available_exponent = width_exponent + step_exponent
  let required_exponent = spacing_exponent + span_exponent
  let correction_exponent = spacing_exponent + residual_exponent
  let exponent = available_exponent
    .min(required_exponent)
    .min(correction_exponent)
  let available = (width_bits * step_bits) << (available_exponent - exponent)
  let required = (spacing_bits * span_bits) << (required_exponent - exponent)
  let correction = (spacing_bits * residual_bits) <<
    (correction_exponent - exponent)
  available >= required + correction
}

///|
fn utc_minute_hour_ticks(
  range : Range,
  width : Double,
  spacing : Double,
  format : XLabelFormat,
) -> Array[Tick]? {
  let span = range.max - range.min
  guard !utc_span_less_than(range, span, 60) &&
    utc_span_less_than(range, span, 86400) &&
    range.min >= UTC_DATE_MIN &&
    range.max < UTC_DATE_END &&
    width / spacing <= MAX_AXIS_INTERVALS else {
    return None
  }
  let residual = utc_span_residual(range, span)
  for step in utc_time_steps {
    let seconds = step.to_double()
    if utc_span_less_than(range, span, seconds) {
      break
    }
    if !utc_step_fits_spacing(width, seconds, spacing, span, residual) {
      continue
    }
    // Convert the viewport edges before taking a remainder to keep both
    // fractional edges and negative Unix seconds on the same integer lattice.
    let first = range.min.ceil().to_int64()
    let last = range.max.floor().to_int64()
    let remainder = first % step
    let offset = (step - remainder) % step
    let ticks = []
    for instant = first + offset; instant <= last; instant = instant + step {
      let label = match format {
        UtcUnixSecondsDateTime => utc_date_time_label(instant)
        _ => utc_clock_label(instant)
      }
      ticks.push({ value: instant.to_double(), label, })
    }
    return if ticks.is_empty() { None } else { Some(ticks) }
  }
  None
}
