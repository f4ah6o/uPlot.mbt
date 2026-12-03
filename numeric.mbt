///|
#derive(Eq, ToJson)
pub(all) struct Range {
  min : Double
  max : Double
}

///|
#derive(Debug)
pub suberror ChartError {
  InvalidRange
  InvalidSize
  InvalidAxis
  InvalidSeries
  InvalidFont
  InvalidData
}

///|
const EPSILON : Double = 2.220446049250313e-16

///|
const MAX_AXIS_INTERVALS : Double = 100_000.0

///|
fn max_num(a : Double, b : Double) -> Double {
  if a > b {
    a
  } else {
    b
  }
}

///|
fn min_num(a : Double, b : Double) -> Double {
  if a < b {
    a
  } else {
    b
  }
}

///|
fn Range::valid(self : Range) -> Bool {
  self.min.is_finite() &&
  self.max.is_finite() &&
  self.min < self.max &&
  (self.max - self.min).is_finite()
}

///|
fn decimal(text : String) -> Double {
  match (try! @json.parse(text)) {
    Number(value, ..) => value
    _ => abort("expected a decimal")
  }
}

///|
let powers : FixedArray[Double] = FixedArray::makei(65, i => {
  decimal("1e\{i - 32}")
})

///|
fn pow10(exponent : Int32) -> Double {
  if exponent >= -32 && exponent <= 32 {
    powers[exponent + 32]
  } else {
    decimal("1e\{exponent}")
  }
}

///|
fn decimal_digits(value : Double) -> Int32 {
  if value == value.floor() {
    return 0
  }
  let mut fraction = 0
  let mut exponent = 0
  let mut exponent_sign = 1
  let mut after_dot = false
  let mut after_exponent = false
  for ch in value.to_string() {
    match ch {
      'e' | 'E' => after_exponent = true
      '.' => after_dot = true
      '-' if after_exponent => exponent_sign = -1
      '0'..<='9' if after_exponent =>
        exponent = exponent * 10 + ch.to_int() - 48
      '0'..<='9' if after_dot => fraction += 1
      _ => ()
    }
  }
  if fraction > exponent * exponent_sign {
    fraction - exponent * exponent_sign
  } else {
    0
  }
}

///|
fn round_decimal(value : Double, digits : Int32) -> Double {
  if value == value.floor() || digits > 32 {
    return value
  }
  let power = pow10(digits)
  let scaled = value.abs() * power
  if digits > 0 && scaled >= 1.0e15 {
    return value
  }
  let whole = scaled.floor()
  let midpoint = if digits > 22 &&
    (scaled - whole - 0.5).abs() <= scaled * EPSILON * 2.0 {
    decimal("\{whole}.5e-\{digits}")
  } else {
    (whole + 0.5) / power
  }
  let units = whole + (if value.abs() >= midpoint { 1.0 } else { 0.0 })
  // At finer powers, division itself can be off by an ULP. Reparse the
  // decimal grid value so shortest-decimal tick labels stay canonical.
  let unsigned = if digits > 22 {
    decimal("\{units}e-\{digits}")
  } else {
    units / power
  }
  if value < 0 {
    -unsigned
  } else {
    unsigned
  }
}

///|
fn round_grid(value : Double, increment : Double, mode : Int32) -> Double {
  let quotient = value / increment
  if quotient.abs() >= 1.0e15 || !quotient.is_finite() {
    return value
  }
  let digits = decimal_digits(increment)
  let nearest = (quotient + 0.5).floor()
  let candidate = round_decimal(nearest * increment, digits)
  if candidate == value ||
    (candidate - value).abs() <=
    min_num(increment * 1.0e-7, value.abs() * EPSILON * 2.0) {
    return candidate
  }
  let index = if mode < 0 {
    quotient.floor()
  } else if mode > 0 {
    quotient.ceil()
  } else {
    let whole = quotient.abs().floor()
    let midpoint = round_decimal((whole + 0.5) * increment, digits + 1)
    let magnitude = whole + (if value.abs() >= midpoint { 1.0 } else { 0.0 })
    if quotient < 0 {
      -magnitude
    } else {
      magnitude
    }
  }
  if index == nearest {
    candidate
  } else {
    round_decimal(index * increment, digits)
  }
}

///|
/// Numeric overload of the pinned uPlot range policy.
pub fn range_num(
  min : Double,
  max : Double,
  padding : Double,
  zero_affinity : Bool,
) -> Range raise ChartError {
  guard min.is_finite() &&
    max.is_finite() &&
    padding.is_finite() &&
    padding >= 0 &&
    min <= max &&
    (max - min).is_finite() else {
    raise InvalidRange
  }
  let mut lo = min
  let mut hi = max
  let mut delta = hi - lo
  let threshold = delta * 0.1
  let anchor_lo = zero_affinity &&
    lo >= 0 &&
    lo - threshold <= max_num(lo, threshold) * EPSILON * 2.0
  let anchor_hi = zero_affinity &&
    hi <= 0 &&
    !(anchor_lo && hi == 0) &&
    -hi - threshold <= max_num(-hi, threshold) * EPSILON * 2.0
  let mut magnitude = max_num(lo.abs(), hi.abs())
  let flat = magnitude * 1.0e-7
  if delta < 1.0e-24 || delta <= flat {
    if delta > 0 && delta <= flat {
      let step = pow10(@math.log10(flat).floor().to_int())
      lo = round_grid(lo + delta / 2.0, step, 0)
      hi = lo
      magnitude = lo.abs()
    }
    delta = 0
  }
  let span = if delta != 0 {
    delta
  } else if magnitude != 0 {
    magnitude
  } else {
    1000.0
  }
  let increment = pow10(@math.log10(span).floor().to_int() - 1)
  let pad_lo = span *
    (if delta > 0 { padding } else if lo == 0 { 0.1 } else { 1.0 })
  let pad_hi = span *
    (if delta > 0 { padding } else if hi == 0 { 0.1 } else { 1.0 })
  lo = if anchor_lo { 0.0 } else { round_grid(lo - pad_lo, increment, -1) }
  hi = if anchor_hi { 0.0 } else { round_grid(hi + pad_hi, increment, 1) }
  if lo == hi {
    if lo == 0 {
      hi = 100
    } else if lo < 0 {
      lo *= 2.0
      hi = 0
    } else {
      hi *= 2.0
      lo = 0
    }
  }
  let range = { min: lo, max: hi, }
  guard range.valid() else { raise InvalidRange }
  range
}

///|
#derive(Eq, ToJson)
pub(all) struct Tick {
  value : Double
  label : String
}

///|
let increments : Array[(Double, Int32)] = {
  let result = []
  for exponent in -32..<32 {
    for multiplier in ["1", "2", "2.5", "5"] {
      let digits = (if multiplier == "2.5" { 1 } else { 0 }) - exponent
      result.push(
        (
          decimal("\{multiplier}e\{exponent}"),
          if digits > 0 {
            digits
          } else {
            0
          },
        ),
      )
    }
  }
  result
}

///|
fn format_tick(value : Double, digits : Int32) -> String {
  let raw = value.abs().to_string().to_array()
  let decimal_chars : Array[Char] = []
  let mut point = 0
  let mut exponent = 0
  let mut sign = 1
  let mut after_dot = false
  let mut after_exponent = false
  for char in raw {
    match char {
      'e' | 'E' => after_exponent = true
      '.' => after_dot = true
      '-' => sign = -1
      '0'..<='9' if after_exponent =>
        exponent = exponent * 10 + char.to_int() - 48
      '0'..<='9' => {
        decimal_chars.push(char)
        if !after_dot {
          point += 1
        }
      }
      _ => ()
    }
  }
  point += sign * exponent
  let label = StringBuilder()
  if value < 0 {
    label.write_char('-')
  }
  if point <= 0 {
    label.write_char('0')
  }
  for i in 0..<point {
    if i > 0 && (point - i) % 3 == 0 {
      label.write_char(',')
    }
    label.write_char(decimal_chars.get(i).unwrap_or('0'))
  }
  if digits > 0 {
    label.write_char('.')
    for i in point..<(point + digits) {
      label.write_char(
        if i < 0 {
          '0'
        } else {
          decimal_chars.get(i).unwrap_or('0')
        },
      )
    }
  }
  label.to_string()
}

///|
/// Select linear ticks using CSS pixels for both the axis length and spacing.
pub fn linear_ticks(
  range : Range,
  length : Double,
  spacing : Double,
) -> Array[Tick] raise ChartError {
  guard range.valid() else { raise InvalidRange }
  guard length.is_finite() &&
    length > 0 &&
    spacing.is_finite() &&
    spacing > 0 &&
    length / spacing <= MAX_AXIS_INTERVALS else {
    raise InvalidAxis
  }
  let delta = range.max - range.min
  let min_step = max_num(range.min.abs(), range.max.abs()) * (EPSILON / 2.0)
  for pair in increments {
    let (step, digits) = pair
    if step <= min_step || length * step / delta < spacing {
      continue
    }
    let values : Array[Double] = []
    let mut value = round_decimal(round_grid(range.min, step, 1), digits)
    let mut label_digits = 0
    while value <= range.max {
      values.push(if value == 0 { 0.0 } else { value })
      let dec = decimal_digits(value)
      if dec > label_digits {
        label_digits = dec
      }
      if value == range.max {
        break
      }
      let next = round_decimal(value + step, digits)
      if next <= value {
        return []
      }
      value = next
    }
    return values.map(value => {
      value,
      label: format_tick(value, label_digits),
    })
  }
  []
}
