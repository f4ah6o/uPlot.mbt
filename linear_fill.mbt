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
priv struct FillPoint {
  x : Double
  y : Double
  fraction : Double
}

///|
fn Chart::draw_linear_fill(
  self : Chart,
  target : @canvas.Canvas,
  index : Int32,
  color : @canvas.Color,
) -> Unit {
  guard color.a != 0 else { return }
  let { plot, x_range, y_range, .. } = self.current
  let x_span = x_range.max - x_range.min
  let y_span = y_range.max - y_range.min
  let baseline = fill_limit(-y_range.min / y_span)
  let baseline_y = plot.top + plot.height * (1.0 - baseline)
  let plot_bottom = plot.top + plot.height
  let plot_first_row = max_num(0.0, plot.top.floor())
  let plot_end_row = min_num(target.height.to_double(), plot_bottom.ceil())
  let sample_start = plot_first_row.to_int()
  // Share the four normalized samples per plot row across columns.
  let sample_fractions = FixedArray::makei(
    (plot_end_row - plot_first_row).to_int() * 4,
    i => {
      let y = plot_first_row + i.to_double() * 0.25 + 0.125
      (plot_bottom - y) / plot.height
    },
  )
  let span_gaps = !self.span_gaps.is_empty() && self.span_gaps[index]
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

  fn paint_slab(a : FillPoint, b : FillPoint) {
    let dx = b.x - a.x
    guard dx > 0 && (a.fraction != baseline || b.fraction != baseline) else {
      return
    }
    let dy = b.y - a.y
    let fraction_delta = b.fraction - a.fraction
    let start = a.x.floor().to_int()
    let stop = min_num(b.x.ceil(), target.width.to_double()).to_int()
    for px in start..<stop {
      if px != column {
        flush()
        column = px
      }
      let left = max_num(px.to_double(), a.x)
      let right = min_num(px.to_double() + 1.0, b.x)
      let tl = (left - a.x) / dx
      let tr = (right - a.x) / dx
      let yl = a.y + dy * tl
      let yr = a.y + dy * tr
      let left_offset = fraction_delta * tl
      let right_offset = fraction_delta * tr
      let top = min_num(baseline_y, min_num(yl, yr))
      let bottom = max_num(baseline_y, max_num(yl, yr))
      let first = max_num(plot_first_row, top.floor()).to_int()
      let end = min_num(plot_end_row, bottom.ceil()).to_int()
      if first < first_row {
        first_row = first
      }
      if end > end_row {
        end_row = end
      }
      for row in first..<end {
        let mut covered = 0.0
        let sample_index = (row - sample_start) * 4
        // Use Canvas's four vertical sample positions and integrate the
        // horizontal intervals without dropping edges within a scanline.
        for sub in 0..<4 {
          let y = row.to_double() + (sub.to_double() + 0.5) * 0.25
          // Distinct fractions can project to the same backing Y. Compare
          // offsets in fraction space so adding the origin cannot erase a slope.
          let relative_y = sample_fractions[sample_index + sub] - a.fraction
          let (inside_left, inside_right) = if y < baseline_y {
            (left_offset >= relative_y, right_offset >= relative_y)
          } else {
            (left_offset < relative_y, right_offset < relative_y)
          }
          if inside_left && inside_right {
            covered += right - left
          } else if inside_left != inside_right {
            let t = (relative_y - left_offset) / (right_offset - left_offset)
            covered += (right - left) * (if inside_left { t } else { 1.0 - t })
          }
        }
        coverage[row] += covered
      }
    }
  }

  fn project(fx : Double, fy : Double) -> FillPoint {
    let fraction = fill_limit(fy)
    {
      x: plot.left + plot.width * fx,
      y: plot.top + plot.height * (1.0 - fraction),
      fraction,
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
        paint_slab(frontier, next)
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
    paint_slab(frontier, project(x1, y1))
  }

  for row, sample in self.values[index] {
    match sample {
      Undefined => ()
      Null if span_gaps => ()
      Null => previous = None
      Value(y) => {
        let next = { x: self.x[row], y, }
        if previous is Some(last) {
          segment(last, next)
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
