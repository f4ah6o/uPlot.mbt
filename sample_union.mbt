///|
fn sample_circle_span(
  outline : Array[(Double, Double)],
  y : Double,
) -> (Double, Double) {
  // The flattened circle is convex, so each sub-row has at most two
  // intersections. Use half-open edges to count shared vertices once.
  let mut left = @double.infinity
  let mut right = @double.neg_infinity
  for i in 1..<outline.length() {
    let (x0, y0) = outline[i - 1]
    let (x1, y1) = outline[i]
    if (y0 <= y && y < y1) || (y1 <= y && y < y0) {
      let x = x0 + (x1 - x0) * ((y - y0) / (y1 - y0))
      left = min_num(left, x)
      right = max_num(right, x)
    }
  }
  (left, right)
}

///|
fn paint_sample_union(
  target : @canvas.Canvas,
  plot : PlotBox,
  centers : Array[Point],
  outline : Array[(Double, Double)],
  radius : Double,
  color : @canvas.Color,
) -> Unit {
  guard color.a > 0.0 else { return }
  let left = max_num(0.0, plot.left)
  let right = min_num(target.width.to_double(), plot.left + plot.width)
  let top = max_num(0.0, plot.top)
  let bottom = min_num(target.height.to_double(), plot.top + plot.height)
  guard left < right && top < bottom else { return }
  centers.sort_by((a, b) => a.y.compare(b.y))
  let spans : Array[(Double, Double)] = []

  // Walk Y-sorted centers with two cursors and jump over empty rows.
  let mut first = 0
  let mut until = 0
  let last_row = bottom.ceil().to_int()
  let mut row = max_num(top, centers[0].y - radius).floor().to_int()
  while row < last_row && first < centers.length() {
    let y = row.to_double()
    while first < centers.length() && centers[first].y + radius <= y {
      first += 1
    }
    if first == centers.length() {
      break
    }
    if centers[first].y - radius >= y + 1.0 {
      row = (centers[first].y - radius).floor().to_int()
      continue
    }
    if until < first {
      until = first
    }
    while until < centers.length() && centers[until].y - radius < y + 1.0 {
      until += 1
    }
    let coverage : Map[Int32, Double] = Map([])
    fn accumulate(start : Double, stop : Double) {
      for px in start.floor().to_int()..<stop.ceil().to_int() {
        let x = px.to_double()
        let width = min_num(stop, x + 1.0) - max_num(start, x)
        coverage[px] = coverage.get_or_default(px, 0.0) + width
      }
    }
    for sub in 0..<4 {
      let sample_y = y + (sub.to_double() + 0.5) * 0.25
      guard top <= sample_y && sample_y < bottom else { continue }
      spans.clear()
      for i in first..<until {
        let center = centers[i]
        let dy = sample_y - center.y
        guard -radius <= dy && dy < radius else { continue }
        let (l, r) = sample_circle_span(outline, dy)
        let l = max_num(left, center.x + l)
        let r = min_num(right, center.x + r)
        if l < r {
          spans.push((l, r))
        }
      }
      guard spans.length() > 0 else { continue }
      spans.sort_by((a, b) => a.0.compare(b.0))
      let (start, stop) = spans[0]
      let mut start = start
      let mut stop = stop
      for i in 1..<spans.length() {
        let (l, r) = spans[i]
        if l <= stop {
          stop = max_num(stop, r)
        } else {
          accumulate(start, stop)
          start = l
          stop = r
        }
      }
      accumulate(start, stop)
    }
    // Quantize only after the geometric union and all four sub-rows have
    // contributed. Blend each touched pixel once, with a sparse row buffer.
    for px, covered in coverage {
      let units = min_num(256.0, covered * 64.0 + 0.5).to_int()
      @canvas.blend_over(
        target.pixels,
        (row * target.width + px) * 4,
        color,
        units,
        1.0,
      )
    }
    row += 1
  }
}
