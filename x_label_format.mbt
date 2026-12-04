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
