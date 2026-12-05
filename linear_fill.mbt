///|
/// Represent a finite Double exactly in units of the smallest subnormal.
fn fill_dyadic(value : Double) -> BigInt {
  let bits = value.reinterpret_as_uint64()
  let exponent = ((bits >> 52) & 0x7ffUL).to_int()
  let mantissa = bits & 0x000fffffffffffffUL
  let magnitude = if exponent == 0 {
    BigInt::from_uint64(mantissa)
  } else {
    BigInt::from_uint64(mantissa | 0x0010000000000000UL) << (exponent - 1)
  }
  if value < 0 {
    -magnitude
  } else {
    magnitude
  }
}

///|
fn fill_exact_fraction(
  at : Double,
  a : Double,
  b : Double,
  from : Double,
  to : Double,
  range : Range,
) -> Double {
  // Work in integers when a rounded interpolation parameter could erase the
  // visible interval. This also handles overflow and cancellation together:
  // e.g. the line from (-1e308,-1e308) to (1e308,1e308) in a small view.
  let offset = fill_dyadic(at)
  let distance_from_start = (offset - fill_dyadic(a)).abs()
  let distance_to_end = (fill_dyadic(b) - offset).abs()
  let origin = fill_dyadic(range.min)
  let numerator = (fill_dyadic(from) - origin) * distance_to_end +
    (fill_dyadic(to) - origin) * distance_from_start
  let denominator = (fill_dyadic(range.max) - origin) *
    (distance_from_start + distance_to_end)
  if numerator < 0N {
    -1.0
  } else if numerator > denominator {
    2.0
  } else {
    ((numerator << 53) / denominator).to_double() / 9007199254740992.0
  }
}

///|
fn fill_intersection_fraction(
  at : Double,
  a : Double,
  b : Double,
  from : Double,
  to : Double,
  range : Range,
) -> Double {
  let span = range.max - range.min
  let first = (from - range.min) / span
  let last = (to - range.min) / span
  if at == a || from == to {
    return first
  }
  if at == b {
    return last
  }
  // With bounded free fractions, parameter rounding is small in plot units.
  // Interpolate offsets here to retain precision at large axis origins.
  if first.abs() <= 65536 && last.abs() <= 65536 {
    let scale = if (b - a).is_finite() { 1.0 } else { 0.5 }
    let t = (at * scale - a * scale) / (b * scale - a * scale)
    first * (1.0 - t) + last * t
  } else {
    fill_exact_fraction(at, a, b, from, to, range)
  }
}

///|
fn fill_limit(value : Double) -> Double {
  min_num(1.0, max_num(0.0, value))
}

///|
const FILL_SUBROW_EPSILON : Double = 1.0e-8

///|
priv struct FillSubrow {
  y : Double
  left : Double
  right : Double
}

///|
fn Chart::draw_series_fill(
  self : Chart,
  target : @canvas.Canvas,
  index : Int32,
  color : @canvas.Color,
) -> Unit {
  guard color.a != 0 else { return }
  let { plot, x_range, y_range, .. } = self.current
  let x_span = x_range.max - x_range.min
  let y_span = y_range.max - y_range.min
  let fill_to = self.fill_baselines[index]
  let bar_width = self.bar_width_at(index)
  let (baseline, custom_baseline) = if fill_to == 0.0 || bar_width is Some(_) {
    // Preserve the original calculation for the default (both zero signs).
    (fill_limit(-y_range.min / y_span), None)
  } else {
    // Clamping first keeps the offset within the finite resolved span.
    let clamped = min_num(y_range.max, max_num(y_range.min, fill_to))
    ((clamped - y_range.min) / y_span, Some(clamped))
  }
  fn top_offset(value : Double, ymin : BigInt, ymax : BigInt) -> BigInt {
    let sample = fill_dyadic(value)
    if self.reverse_y {
      sample - ymin
    } else {
      ymax - sample
    }
  }
  let baseline_y = y_fraction_position(plot, baseline, self.reverse_y)
  let baseline_subrow = if custom_baseline is Some(clamped) {
    let y = (baseline_y * 4.0).floor() * 0.25 + 0.125
    if (baseline_y - y).abs() <= FILL_SUBROW_EPSILON {
      let ymin = fill_dyadic(y_range.min)
      let ymax = fill_dyadic(y_range.max)
      let offset = (fill_dyadic(y) - fill_dyadic(plot.top)) * (ymax - ymin)
      // Cache the strict comparison once, including the exact half-open tie.
      let above = fill_dyadic(plot.height) * top_offset(clamped, ymin, ymax) >
        offset
      Some((y, above))
    } else {
      None
    }
  } else {
    None
  }
  let span_gaps = !self.span_gaps.is_empty() && self.span_gaps[index]
  let style = if self.path_styles.is_empty() {
    Linear
  } else {
    self.path_styles[index]
  }
  let mut previous : Point? = None
  // Slabs arrive in increasing X. Keep coverage for one column so adjoining
  // slabs and separate runs landing in that column composite only once.
  let coverage = FixedArray::make(target.height, 0.0)
  let mut column = -1
  let mut first_row = target.height
  let mut end_row = 0

  fn flush() {
    for row in first_row..<end_row {
      let units = min_num(256.0, (coverage[row] * 64.0 + 0.5).floor()).to_int()
      if units > 0 {
        @canvas.blend_over(
          target.pixels,
          (row * target.width + column) * 4,
          color,
          units,
          1.0,
        )
      }
      coverage[row] = 0.0
    }
    first_row = target.height
    end_row = 0
  }

  fn is_above_baseline(y : Double) -> Bool {
    if baseline_subrow is Some((sample, above)) && y == sample {
      above
    } else {
      y < baseline_y
    }
  }

  fn exact_subrow(
    a : Point,
    b : Point,
    first : Point,
    last : Point,
  ) -> FillSubrow? {
    // Leave flats on the forward path unless the custom baseline shares
    // their sample. Segments requiring Y clipping still use the forward path.
    guard (
        a.y != b.y ||
        (
          baseline_subrow is Some((sample, _)) &&
          (first.y - sample).abs() <= FILL_SUBROW_EPSILON
        )
      ) &&
      min_num(a.y, b.y) >= y_range.min &&
      max_num(a.y, b.y) <= y_range.max else {
      return None
    }
    let y = (first.y * 4.0).floor() * 0.25 + 0.125
    // Both ends must be near the same sample, well within the 0.25 spacing.
    guard (first.y - y).abs() <= FILL_SUBROW_EPSILON &&
      (last.y - y).abs() <= FILL_SUBROW_EPSILON else {
      return None
    }
    let height = fill_dyadic(plot.height)
    let ymin = fill_dyadic(y_range.min)
    let ymax = fill_dyadic(y_range.max)
    let sample_offset = (fill_dyadic(y) - fill_dyadic(plot.top)) * (ymax - ymin)
    let ra = height * top_offset(a.y, ymin, ymax) - sample_offset
    let rb = height * top_offset(b.y, ymin, ymax) - sample_offset
    // A positive residual puts the frontier below the sample.
    let above_baseline = is_above_baseline(y)
    let inside_a = if above_baseline { ra <= 0N } else { ra > 0N }
    let inside_b = if above_baseline { rb <= 0N } else { rb > 0N }
    if inside_a == inside_b {
      let right = if inside_a { last.x } else { first.x }
      return Some({ y, left: first.x, right, })
    }
    // Scale the exact ratio before converting to Double. An endpoint tie
    // gives a zero-width interval on its side of the crossing.
    let crossing = if ra == 0N {
      first.x
    } else if rb == 0N {
      last.x
    } else if a.x >= x_range.min && b.x <= x_range.max {
      let distance = ra.abs()
      let t = ((distance << 53) / (distance + rb.abs())).to_double() /
        9007199254740992.0
      min_num(last.x, first.x + (last.x - first.x) * t)
    } else {
      // Weight the raw X offsets before clipping in visible-range units.
      let origin = fill_dyadic(x_range.min)
      let weight_a = rb.abs()
      let weight_b = ra.abs()
      let numerator = (fill_dyadic(a.x) - origin) * weight_a +
        (fill_dyadic(b.x) - origin) * weight_b
      let denominator = (fill_dyadic(x_range.max) - origin) *
        (weight_a + weight_b)
      if numerator <= 0N {
        first.x
      } else if numerator >= denominator {
        last.x
      } else {
        let fraction = ((numerator << 53) / denominator).to_double() /
          9007199254740992.0
        min_num(last.x, max_num(first.x, plot.left + plot.width * fraction))
      }
    }
    Some(
      if inside_a {
        { y, left: first.x, right: crossing, }
      } else {
        { y, left: crossing, right: last.x, }
      },
    )
  }

  fn paint_slab(a : Point, b : Point, subrow : FillSubrow?) {
    let dx = b.x - a.x
    guard dx > 0 &&
      (a.y != baseline_y || b.y != baseline_y || subrow is Some(_)) else {
      return
    }
    let dy = b.y - a.y
    let start = a.x.floor().to_int()
    let stop = min_num(b.x.ceil(), target.width.to_double()).to_int()
    for px in start..<stop {
      if px != column {
        flush()
        column = px
      }
      let left = max_num(px.to_double(), a.x)
      let right = min_num(px.to_double() + 1.0, b.x)
      let yl = a.y + dy * ((left - a.x) / dx)
      let yr = a.y + dy * ((right - a.x) / dx)
      let top = min_num(baseline_y, min_num(yl, yr))
      let bottom = max_num(baseline_y, max_num(yl, yr))
      let first = max_num(0.0, top.floor()).to_int()
      let end = min_num(target.height.to_double(), bottom.ceil()).to_int()
      if first < first_row {
        first_row = first
      }
      if end > end_row {
        end_row = end
      }
      for row in first..<end {
        let mut covered = 0.0
        // Use Canvas's four vertical sample positions and integrate the
        // horizontal intervals without dropping edges within a scanline.
        for sub in 0..<4 {
          let y = row.to_double() + (sub.to_double() + 0.5) * 0.25
          if subrow is Some(exact) && y == exact.y {
            covered += max_num(
              0.0,
              min_num(right, exact.right) - max_num(left, exact.left),
            )
            continue
          }
          let (inside_left, inside_right) = if is_above_baseline(y) {
            (yl <= y, yr <= y)
          } else {
            (yl > y, yr > y)
          }
          if inside_left && inside_right {
            covered += right - left
          } else if inside_left != inside_right {
            let t = (y - yl) / (yr - yl)
            covered += (right - left) * (if inside_left { t } else { 1.0 - t })
          }
        }
        coverage[row] += covered
      }
    }
  }

  fn project(fx : Double, fy : Double) -> Point {
    {
      x: plot.left + plot.width * fx,
      y: y_fraction_position(plot, fill_limit(fy), self.reverse_y),
    }
  }

  fn segment(a : Point, b : Point) {
    let left = max_num(a.x, x_range.min)
    let right = min_num(b.x, x_range.max)
    guard left < right else { return }
    let x0 = (left - x_range.min) / x_span
    let x1 = (right - x_range.min) / x_span
    let y0 = fill_intersection_fraction(left, a.x, b.x, a.y, b.y, y_range)
    let y1 = fill_intersection_fraction(right, a.x, b.x, a.y, b.y, y_range)
    let mut frontier = project(x0, y0)
    let last = project(x1, y1)
    if exact_subrow(a, b, frontier, last) is Some(exact) {
      paint_slab(frontier, last, Some(exact))
      return
    }
    // Add bends where the frontier meets either horizontal clip edge.
    // Keeping these intersections in X order also handles an entire segment
    // outside Y: its clipped frontier can still enclose visible area.
    fn bend(y : Double, fraction : Double) {
      if min_num(a.y, b.y) < y &&
        y < max_num(a.y, b.y) &&
        min_num(y0, y1) < fraction &&
        fraction < max_num(y0, y1) {
        let fx = fill_intersection_fraction(y, a.y, b.y, a.x, b.x, x_range)
        let next = project(min_num(x1, max_num(x0, fx)), fraction)
        paint_slab(frontier, next, None)
        frontier = next
      }
    }
    if a.y < b.y {
      bend(y_range.min, 0.0)
      bend(y_range.max, 1.0)
    } else if b.y < a.y {
      bend(y_range.max, 1.0)
      bend(y_range.min, 0.0)
    }
    paint_slab(frontier, last, None)
  }

  if bar_width is Some(half) {
    let mixed = self.series.length() == 2
    let mut previous_index = -1
    for row, center in self.x {
      let sample = self.values[index][row]
      if mixed && sample is Undefined {
        continue
      }
      let left = bar_left_edge(self.x, row, half, previous_index~)
      if left >= x_range.max {
        break
      }
      previous_index = row
      let right = center + half
      if right > x_range.min && sample is Value(y) && y != 0 {
        segment({ x: left, y, }, { x: right, y, })
      }
    }
    flush()
    return
  }
  for row, sample in self.values[index] {
    match sample {
      Undefined => ()
      Null if span_gaps => ()
      Null => previous = None
      Value(y) => {
        let next = { x: self.x[row], y, }
        if previous is Some(last) {
          // Use the raw pair before clipping X so both ends of a step
          // slab use the held value, even when neither sample is visible.
          match style {
            Linear => segment(last, next)
            StepAfter => segment(last, { x: next.x, y: last.y, })
            StepBefore => segment({ x: last.x, y: next.y, }, next)
          }
          if last.x >= x_range.max {
            break
          }
        }
        previous = Some(next)
      }
    }
  }
  flush()
}
