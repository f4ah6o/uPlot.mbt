///|
fn format_x_ticks_as_utc(range : Range, ticks : Array[Tick]) -> Unit {
  let width = range.max - range.min
  if width == 86400 {
    // TwoDiff recovers the rounding residual for the strict day boundary.
    let min_virtual = range.max - width
    let max_virtual = width + min_virtual
    let err = range.max - max_virtual + (min_virtual - range.min)
    guard err < 0 else { return }
  } else {
    guard width < 86400 else { return }
  }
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
      value >= -62167219200.0 &&
      value <= 253402300799.0 &&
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
