///|
/// Select the horizontal or vertical scale of a chart.
pub(all) enum ScaleAxis {
  X
  Y
}

///|
fn ScaleAxis::orient(self : ScaleAxis, fraction : Double) -> Double {
  match self {
    X => fraction
    Y => 1.0 - fraction
  }
}

///|
fn axis_position(
  axis : ScaleAxis,
  range : Range,
  value : Double,
  origin : Double,
  length : Double,
) -> Double {
  let span = range.max - range.min
  let offset = value - range.min
  let fraction = if offset.is_finite() || !value.is_finite() {
    offset / span
  } else {
    // Extrapolation can overflow in the subtraction even with a finite span.
    (value * 0.5 - range.min * 0.5) / (span * 0.5)
  }
  origin + length * axis.orient(fraction)
}

///|
fn x_position(plot : PlotBox, range : Range, value : Double) -> Double {
  axis_position(X, range, value, plot.left, plot.width)
}

///|
fn y_position(plot : PlotBox, range : Range, value : Double) -> Double {
  axis_position(Y, range, value, plot.top, plot.height)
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
  axis_position(axis, range, value, origin, length)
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
  // Subtracting a fractional Canvas origin can round the far edge off 1.
  let proportion = if position == origin + length && position != origin {
    1.0
  } else {
    (position - origin) / length
  }
  let fraction = axis.orient(proportion)
  if fraction == 1.0 {
    return range.max
  }
  let span = range.max - range.min
  let offset = span * fraction
  if offset.is_finite() || !fraction.is_finite() {
    range.min + offset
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
/// Find the nearest shared X sample as (index, X), regardless of series gaps.
/// The input is a CSS-pixel X position relative to the plot's left edge.
/// Both plot edges and both ends of the current X range are inclusive.
/// Invalid positions or a range without samples return None. Ties, including
/// duplicate X values, choose the lowest eligible index. Takes O(log n).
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
  // Adjacent samples' CSS midpoints are ordered. Search their boundaries in
  // CSS space so converting the cursor back to X cannot round away a tie.
  // Only project visible values, keeping the subtraction within the finite span.
  let mut lo = first
  let mut hi = end - 1
  while lo < hi {
    let mid = lo + (hi - lo) / 2
    let left = axis_position(X, range, x[mid], 0, width)
    let right = axis_position(X, range, x[mid + 1], 0, width)
    if position_css <= left + (right - left) * 0.5 {
      hi = mid
    } else {
      lo = mid + 1
    }
  }
  let index = x_bound(x, first, lo, x[lo])
  Some((index, x[index]))
}
