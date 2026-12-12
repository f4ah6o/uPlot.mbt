///|
/// Select the horizontal or vertical scale of a chart.
pub(all) enum ScaleAxis {
  X
  Y
}

///|
fn ScaleAxis::orient(
  self : ScaleAxis,
  fraction : Double,
  reverse_y : Bool,
) -> Double {
  match self {
    X => fraction
    Y => if reverse_y { fraction } else { 1.0 - fraction }
  }
}

///|
// Only used for a finite, nonzero operand when its projection ratio is
// outside the normal range. Extract a power of two without a logarithm.
fn coordinate_exponent(value : Double) -> Int32 {
  let subnormal = value.abs() < @double.min_positive
  let normalized = if subnormal { value * 4503599627370496.0 } else { value }
  let biased = ((normalized.reinterpret_as_uint64() >> 52) & 0x7ffUL).to_int()
  biased - 1023 - (if subnormal { 52 } else { 0 })
}

///|
fn coordinate_mul_div(
  value : Double,
  multiplier : Double,
  divisor : Double,
  power~ : Int32 = 0,
) -> Double {
  let value_exp = coordinate_exponent(value)
  let multiplier_exp = coordinate_exponent(multiplier)
  let divisor_exp = coordinate_exponent(divisor)
  let scaled = @math.scalbn(value, -value_exp) *
    (
      @math.scalbn(multiplier, -multiplier_exp) /
      @math.scalbn(divisor, -divisor_exp)
    )
  @math.scalbn(scaled, value_exp + multiplier_exp - divisor_exp + power)
}

///|
fn axis_position(
  axis : ScaleAxis,
  range : Range,
  value : Double,
  origin : Double,
  length : Double,
  reverse_y~ : Bool = false,
) -> Double {
  let span = range.max - range.min
  let offset = value - range.min
  let fraction = if offset.is_finite() || !value.is_finite() {
    offset / span
  } else {
    // Extrapolation can overflow in the subtraction even with a finite span.
    (value * 0.5 - range.min * 0.5) / (span * 0.5)
  }
  let descending = axis is Y && !reverse_y
  let oriented = axis.orient(fraction, reverse_y)
  let projected = length * oriented
  if value.is_finite() &&
    length > 0.0 &&
    (
      !fraction.is_finite() ||
      !projected.is_finite() ||
      (fraction.abs() < @double.min_positive && offset != 0.0) ||
      (
        projected == 0.0 &&
        value != (if descending { range.max } else { range.min })
      )
    ) {
    // A descending axis projects its small offsets from the top endpoint.
    // Subtracting a fraction from 1 can otherwise flatten nearby values to 0.
    let delta = if descending { range.max - value } else { offset }
    if delta == 0.0 {
      return origin
    }
    let scaled = if delta.is_finite() {
      coordinate_mul_div(delta, length, span)
    } else {
      let half = if descending {
        range.max * 0.5 - value * 0.5
      } else {
        value * 0.5 - range.min * 0.5
      }
      coordinate_mul_div(half, length, span, power=1)
    }
    return origin + scaled
  }
  origin + projected
}

///|
fn x_position(plot : PlotBox, range : Range, value : Double) -> Double {
  axis_position(X, range, value, plot.left, plot.width)
}

///|
fn y_fraction_position(
  plot : PlotBox,
  fraction : Double,
  reverse_y : Bool,
) -> Double {
  plot.top + plot.height * Y.orient(fraction, reverse_y)
}

///|
fn y_position(
  plot : PlotBox,
  range : Range,
  value : Double,
  reverse_y~ : Bool = false,
) -> Double {
  axis_position(Y, range, value, plot.top, plot.height, reverse_y~)
}

///|
fn Chart::axis_geometry(
  self : Chart,
  axis : ScaleAxis,
  canvas : Bool,
) -> (Range, Double, Double) {
  let { plot, x_range, y_range, .. } = self.current
  match (axis, canvas) {
    (X, false) => (x_range, 0, self.size.plot_css_width)
    (Y, false) => (y_range, 0, self.size.plot_css_height)
    (X, true) => (x_range, plot.left, plot.width)
    (Y, true) => (y_range, plot.top, plot.height)
  }
}

///|
/// Convert a value on the current scale to a position, extrapolating outside
/// the visible range. Positions are CSS pixels relative to the plot by default,
/// or backing-store pixels relative to the canvas with canvas=true.
pub fn Chart::val_to_pos(
  self : Chart,
  value : Double,
  axis : ScaleAxis,
  canvas~ : Bool = false,
) -> Double {
  let (range, origin, length) = self.axis_geometry(axis, canvas)
  axis_position(axis, range, value, origin, length, reverse_y=self.reverse_y)
}

///|
/// Convert a position to a value on the current scale using the same units and
/// origin as val_to_pos. Positions increase rightward on X and downward on Y.
pub fn Chart::pos_to_val(
  self : Chart,
  position : Double,
  axis : ScaleAxis,
  canvas~ : Bool = false,
) -> Double {
  let (range, origin, length) = self.axis_geometry(axis, canvas)
  let descending = axis is Y && !self.reverse_y
  // Use the stored endpoints, not a rounded reconstruction from the span.
  if position == origin {
    return if descending { range.max } else { range.min }
  }
  if position == origin + length {
    return if descending { range.min } else { range.max }
  }
  let distance = position - origin
  let proportion = distance / length
  let fraction = axis.orient(proportion, self.reverse_y)
  let span = range.max - range.min
  let offset = span * fraction
  if !offset.is_finite() && fraction.is_finite() {
    // Keep the original half-scale translation when it is representable.
    // A separately rounded projection may otherwise overflow at the last bit.
    let half_scaled = (range.min * 0.5 + span * 0.5 * fraction) * 2.0
    if half_scaled.is_finite() {
      return half_scaled
    }
  }
  let translated = range.min + offset
  if distance.is_finite() &&
    distance != 0.0 &&
    length > 0.0 &&
    (
      !proportion.is_finite() ||
      !translated.is_finite() ||
      proportion.abs() < @double.min_positive ||
      (descending && fraction == 1.0)
    ) {
    let anchor = if descending { range.max } else { range.min }
    let delta = if descending { -distance } else { distance }
    let projected = coordinate_mul_div(delta, span, length)
    // The translated result can fit even if the unanchored displacement
    // is too large. Apply the same factor of two to the anchor.
    if !projected.is_finite() {
      return (anchor * 0.5 + coordinate_mul_div(delta, span, length, power=-1)) *
        2.0
    }
    return anchor + projected
  }
  if fraction == 1.0 {
    return range.max
  }
  if offset.is_finite() || !fraction.is_finite() {
    translated
  } else {
    (range.min * 0.5 + span * 0.5 * fraction) * 2.0
  }
}

///|
fn x_bound(
  x : Array[Double],
  from : Int32,
  until : Int32,
  value : Double,
  upper~ : Bool = false,
) -> Int32 {
  let mut lo = from
  let mut hi = until
  while lo < hi {
    let mid = lo + (hi - lo) / 2
    if x[mid] < value || (upper && x[mid] == value) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  lo
}

///|
fn Chart::projected_x_bound(
  self : Chart,
  from : Int32,
  until : Int32,
  position_css : Double,
) -> Int32 {
  let mut lo = from
  let mut hi = until
  while lo < hi {
    let mid = lo + (hi - lo) / 2
    if self.val_to_pos(self.x[mid], X) < position_css {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  lo
}

///|
/// Find the nearest shared X sample as (index, X), regardless of series gaps.
/// The input is a CSS-pixel X position relative to the plot's left edge.
/// Both plot edges and both ends of the current X range are inclusive.
/// Invalid positions or a range without samples return None. Equal CSS
/// distances, including coincident positions, choose the lowest eligible index.
/// Takes O(log n).
pub fn Chart::nearest_x_sample(
  self : Chart,
  position_css : Double,
) -> (Int32, Double)? {
  let width = self.size.plot_css_width
  guard position_css.is_finite() && position_css >= 0 && position_css <= width else {
    return None
  }
  let x = self.x
  let range = self.current.x_range
  let first = x_bound(x, 0, x.length(), range.min)
  let end = x_bound(x, first, x.length(), range.max, upper=true)
  guard first < end else { return None }
  let right = self.projected_x_bound(first, end, position_css)
  let nearest = if right == first {
    first
  } else if right == end {
    end - 1
  } else {
    let left_css = self.val_to_pos(x[right - 1], X)
    let right_css = self.val_to_pos(x[right], X)
    if position_css - left_css <= right_css - position_css {
      right - 1
    } else {
      right
    }
  }
  let nearest_css = self.val_to_pos(x[nearest], X)
  let index = self.projected_x_bound(first, nearest, nearest_css)
  Some((index, x[index]))
}

///|
priv enum SampleRows {
  AllRows(Int32)
  ObservedRows(Array[Int32])
}

///|
fn SampleRows::length(self : SampleRows) -> Int32 {
  match self {
    AllRows(length) => length
    ObservedRows(rows) => rows.length()
  }
}

///|
fn SampleRows::row(self : SampleRows, index : Int32) -> Int32 {
  match self {
    AllRows(_) => index
    ObservedRows(rows) => rows[index]
  }
}

///|
fn SampleRows::bound(
  self : SampleRows,
  from : Int32,
  until : Int32,
  before : (Int32) -> Bool,
) -> Int32 {
  let mut lo = from
  let mut hi = until
  while lo < hi {
    let mid = lo + (hi - lo) / 2
    if before(self.row(mid)) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  lo
}

///|
fn Chart::indexed_samples(self : Chart, series_index : Int32) -> SampleRows {
  if self.series_sample_indices[series_index] is Some(cached) {
    return cached
  }
  let samples = self.values[series_index]
  let mut first_gap = samples.length()
  for index, sample in samples {
    if !(sample is Value(_)) {
      first_gap = index
      break
    }
  }
  let index = if first_gap == samples.length() {
    AllRows(samples.length())
  } else {
    let valid = Array::makei(first_gap, row => row)
    for row in (first_gap + 1)..<samples.length() {
      if samples[row] is Value(_) {
        valid.push(row)
      }
    }
    ObservedRows(valid)
  }
  self.series_sample_indices[series_index] = Some(index)
  index
}

///|
/// Find (row index, X, Y) for an actual sample of the given zero-based series.
/// X must be in the current view and within the inclusive CSS-pixel distance
/// from position_css, measured relative to the plot's left edge. Only X
/// affects selection, even for hidden series. Gaps and interpolation are
/// excluded, and ties choose the lowest eligible row index.
/// The first valid query per series after replacing data takes O(n); later
/// queries take O(log n). Dense series do not need an array of row indexes.
pub fn Chart::nearest_series_sample(
  self : Chart,
  series_index : Int32,
  position_css : Double,
  max_distance_css : Double,
) -> (Int32, Double, Double)? {
  guard series_index >= 0 &&
    series_index < self.values.length() &&
    position_css.is_finite() &&
    position_css >= 0 &&
    position_css <= self.size.plot_css_width &&
    max_distance_css.is_finite() &&
    max_distance_css >= 0 else {
    return None
  }
  let index = self.indexed_samples(series_index)
  let x = self.x
  let range = self.current.x_range
  let first = index.bound(0, index.length(), row => x[row] < range.min)
  let end = index.bound(first, index.length(), row => x[row] <= range.max)
  guard first < end else { return None }
  fn projected(row : Int32) -> Double {
    self.val_to_pos(x[row], X)
  }
  let right = index.bound(first, end, row => projected(row) < position_css)
  let nearest = if right == first {
    first
  } else if right == end {
    end - 1
  } else {
    let left_css = projected(index.row(right - 1))
    let right_css = projected(index.row(right))
    if position_css - left_css <= right_css - position_css {
      right - 1
    } else {
      right
    }
  }
  let nearest_css = projected(index.row(nearest))
  guard (nearest_css - position_css).abs() <= max_distance_css else {
    return None
  }
  let chosen = index.bound(first, nearest, row => projected(row) < nearest_css)
  let row = index.row(chosen)
  guard self.values[series_index][row] is Value(y) else { return None }
  Some((row, x[row], y))
}
