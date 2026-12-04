///|
// Bound the expanded geometry, not the size of the input samples or the
// distance between their unclipped coordinates.
const MAX_DASH_INTERVALS : Int32 = 65_536

///|
fn advance_dash_phase(
  phase : Double,
  distance : Double,
  period : Double,
) -> Double {
  let advance = distance % period
  let until_wrap = period - phase
  if advance >= until_wrap {
    advance - until_wrap
  } else {
    let total = phase + advance
    if total >= period {
      0.0
    } else {
      total
    }
  }
}

///|
fn dash_axis_distance(
  a : Double,
  b : Double,
  span : Double,
  length : Double,
) -> Double {
  let delta = b - a
  if delta.is_finite() {
    delta / span * length
  } else {
    (b * 0.5 - a * 0.5) / span * length * 2
  }
}

///|
fn dash_lerp(a : Point, b : Point, t : Double) -> Point {
  if t == 0 {
    a
  } else if t == 1 {
    b
  } else {
    { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, }
  }
}

///|
// Return None for a geometrically unresolvable/subpixel-heavy pattern; the
// caller then paints the original solid stroke rather than half a series.
fn Chart::dashed_paths(
  self : Chart,
  index : Int32,
  dash : LineDash,
) -> Array[Array[Point]]? {
  let { x_range, y_range, plot, .. } = self.current
  let span_x = x_range.max - x_range.min
  let span_y = y_range.max - y_range.min
  let width = plot.width / self.dpr
  let height = plot.height / self.dpr
  let span_gaps = !self.span_gaps.is_empty() && self.span_gaps[index]
  let path_style = self.path_styles.get(index).unwrap_or(Linear)
  let period = dash.on + dash.off
  let paths : Array[Array[Point]] = []
  let mut active : Array[Point]? = None
  let mut phase = 0.0
  let mut intervals = 0
  let mut bounded = true
  fn append(from : Point, to : Point) {
    // X is nondecreasing, including the vertical legs of a step.
    guard bounded && from != to && from.x <= x_range.max else { return }
    let dx = dash_axis_distance(from.x, to.x, span_x, width)
    let dy = dash_axis_distance(from.y, to.y, span_y, height)
    let full = @math.hypot(dx, dy)
    guard full.is_finite() else {
      bounded = false
      return
    }
    let prior_phase = phase
    phase = advance_dash_phase(phase, full, period)
    guard clip_segment_details(
        from,
        to,
        x_range,
        y_range,
        plot,
        path_style is Linear,
        reverse_y=self.reverse_y,
      )
      is Some(clipped) else {
      active = None
      return
    }
    let { a, b, start, stop, } = clipped
    if start > 0 {
      active = None
    }
    let visible = @math.hypot(b.x - a.x, b.y - a.y) / self.dpr
    if visible == 0 {
      if stop < 1 {
        active = None
      }
      return
    }
    if visible / period > (MAX_DASH_INTERVALS - intervals).to_double() {
      bounded = false
      return
    }
    // Jump over the invisible prefix by remaindering its length once.
    let entry = advance_dash_phase(prior_phase, full * start, period)
    let mut on = entry < dash.on
    let mut remaining = if on { dash.on - entry } else { period - entry }
    let mut cursor = 0.0
    while cursor < visible {
      let boundary = cursor + remaining
      let next = min_num(visible, boundary)
      if next < visible {
        intervals += 1
      }
      if intervals > MAX_DASH_INTERVALS || next <= cursor {
        bounded = false
        return
      }
      if on {
        let first = dash_lerp(a, b, cursor / visible)
        let last = dash_lerp(a, b, next / visible)
        if first != last {
          match active {
            Some(run) if run[run.length() - 1] == first => run.push(last)
            _ => {
              let run = [first, last]
              paths.push(run)
              active = Some(run)
            }
          }
        }
      } else {
        active = None
      }
      cursor = next
      on = !on
      remaining = if on { dash.on } else { dash.off }
    }
    if stop < 1 {
      active = None
    }
  }
  visit_series_segments(
    self.x,
    self.values[index],
    span_gaps,
    path_style,
    append,
    () => {
      phase = 0
      active = None
    },
  )
  if bounded {
    Some(paths)
  } else {
    None
  }
}
