///|
priv enum TextAlign {
  Center
  Right
}

///|
priv enum TextBaseline {
  Top
  Middle
  Bottom
}

///|
fn line(
  path : @canvas.Path2D,
  x0 : Double,
  y0 : Double,
  x1 : Double,
  y1 : Double,
) -> Unit {
  path.move_to(x0, y0)
  path.line_to(x1, y1)
}

///|
fn stroke(
  ctx : @canvas.Context,
  path : @canvas.Path2D,
  color : @canvas.Color,
  width : Double,
) -> Unit {
  ctx.set_stroke_style(color)
  ctx.set_line_width(width)
  ctx.stroke_path(path)
}

///|
fn is_top_span(points : Array[Point], top : Double) -> Bool {
  points[0].y == top &&
  points[points.length() - 1].y == top &&
  points.all(point => point.y == top)
}

///|
fn fill_top_spans(
  ctx : @canvas.Context,
  path : @canvas.Path2D,
  style : Series,
) -> Unit {
  let { r, g, b, a, } = style.color
  ctx.set_fill_style(@canvas.Color::rgba(r, g, b, a * style.width * 0.5))
  ctx.fill_path(path)
}

///|
fn restore_top_spans(
  target : @canvas.Canvas,
  ctx : @canvas.Context,
  paths : Array[Array[Point]],
  path : @canvas.Path2D,
  style : Series,
  plot : PlotBox,
) -> Unit {
  let left = plot.left.floor().to_int()
  let right = (plot.left + plot.width).ceil().to_int()
  let spans : Array[(Double, Double)] = []
  let ordinary = FixedArray::make(right - left, false)
  for points in paths {
    // The projected paths run in increasing X. Canvas 0.9.2's miter
    // offset is bounded by ten half-widths. Include an extra pixel for
    // rounding at the clip and decline columns another path could reach.
    let start = points[0].x
    let end = points[points.length() - 1].x
    if is_top_span(points, plot.top) {
      if spans.last() is Some((first, last)) && start <= last {
        spans[spans.length() - 1] = (first, max_num(last, end))
      } else {
        spans.push((start, end))
      }
    } else {
      let pad = 5.0 * style.width + 1.0
      let from = max_num(left.to_double(), (start - pad).floor()).to_int()
      let to = min_num(right.to_double(), (end + pad).ceil()).to_int()
      for x in from..<to {
        ordinary[x - left] = true
      }
    }
  }
  let offset = (plot.top.to_int() * target.width + left) * 4
  let before = FixedArray::makei((right - left) * 4, i => {
    target.pixels[offset + i]
  })
  // Keep Canvas's combined stroke and its global edge bins. In particular
  // a width-one top span can already have ink when another path opens the
  // first scanline. Only recover complete spans whose columns are untouched.
  stroke(ctx, path, style.color, style.width)
  let recovered = @canvas.Path2D::new()
  let mut added = false
  let mut index = 0
  while index < spans.length() {
    let first = index
    let (start, end) = spans[index]
    let mut last_col = end.ceil().to_int()
    index += 1
    // Keep separate fractional spans as separate rectangles, but decide
    // coverage together if they share a pixel column.
    while index < spans.length() && spans[index].0.floor().to_int() < last_col {
      last_col = spans[index].1.ceil().to_int()
      index += 1
    }
    let mut untouched = true
    for x in start.floor().to_int()..<last_col {
      let col = x - left
      let i = col * 4
      if ordinary[col] ||
        before[i] != target.pixels[offset + i] ||
        before[i + 1] != target.pixels[offset + i + 1] ||
        before[i + 2] != target.pixels[offset + i + 2] ||
        before[i + 3] != target.pixels[offset + i + 3] {
        untouched = false
        break
      }
    }
    if untouched {
      for i in first..<index {
        let (start, end) = spans[i]
        recovered.rect(start, plot.top, end - start, 1)
      }
      added = true
    }
  }
  if added {
    fill_top_spans(ctx, recovered, style)
  }
}

///|
fn missing_interior_span(
  points : Array[Point],
  width : Double,
  plot : PlotBox,
) -> (Double, Double)? {
  guard width > 0.0 && width < 1.0 else { return None }
  let first = points[0]
  let last = points[points.length() - 1]
  let top = first.y - width * 0.5
  let bottom = first.y + width * 0.5
  // Canvas 0.9.2 drops both butt edges before AA when they occupy the
  // same scanline bin. Keep the existing stroke whenever an edge survives.
  guard first.y > plot.top &&
    first.y < plot.top + plot.height &&
    top >= plot.top &&
    bottom <= plot.top + plot.height &&
    top < bottom &&
    (top - 0.5).ceil() == (bottom - 0.5).ceil() &&
    first.y == last.y else {
    return None
  }
  for i in 1..<points.length() {
    let dx = points[i].x - points[i - 1].x
    // These segments give Canvas unit normals, including at miter joins.
    guard points[i].y == first.y && dx > 0.0 && (dx * dx).sqrt() == dx else {
      return None
    }
  }
  Some((top, bottom))
}

///|
fn fill_span_row(
  ctx : @canvas.Context,
  paths : Array[Array[Point]],
  color : @canvas.Color,
  y : Double,
  coverage : Double,
) -> Unit {
  let { r, g, b, a, } = color
  let fill = @canvas.Path2D::new()
  for points in paths {
    let start = points[0].x
    let end = points[points.length() - 1].x
    line(fill, start, y, end, y)
    fill.line_to(end, y + 1.0)
    fill.line_to(start, y + 1.0)
    fill.close()
  }
  ctx.set_fill_style(@canvas.Color::rgba(r, g, b, a * coverage))
  ctx.fill_path(fill)
}

///|
fn fill_interior_spans(
  ctx : @canvas.Context,
  paths : Array[Array[Point]],
  color : @canvas.Color,
  top : Double,
  bottom : Double,
) -> Unit {
  // Batch the disjoint rectangles so Canvas scans the backing width once per
  // row. Each pixel keeps its standalone X coverage, clip and source-over blend.
  for row in top.floor().to_int()..<bottom.ceil().to_int() {
    let y = row.to_double()
    let coverage = min_num(bottom, y + 1.0) - max_num(top, y)
    fill_span_row(ctx, paths, color, y, coverage)
  }
}

///|
fn recover_interior_spans(
  target : @canvas.Canvas,
  ctx : @canvas.Context,
  paths : Array[Array[Point]],
  color : @canvas.Color,
  width : Double,
  plot : PlotBox,
) -> Bool {
  let first = paths[0]
  guard missing_interior_span(first, width, plot) is Some((top, bottom)) else {
    return false
  }
  if paths.length() > 1 {
    let right = plot.left + plot.width
    let clip_bottom = plot.top + plot.height
    let mut clip_samples = 0
    // A fractional clip row can be dropped at the edge binning step, even
    // when its sub-row samples would otherwise touch the clip rectangle.
    for index in top.floor().to_int()..<bottom.ceil().to_int() {
      let row = index.to_double()
      if row >= 0.0 &&
        row < target.height.to_double() &&
        row >= (plot.top - 0.5).ceil() &&
        row < (clip_bottom - 0.5).ceil() {
        let mut samples = 0
        for i in 0..<4 {
          let sample = row + (i.to_double() + 0.5) / 4.0
          if sample >= plot.top && sample < clip_bottom {
            samples += 1
          }
        }
        if samples > clip_samples {
          clip_samples = samples
        }
      }
    }
    guard clip_samples > 0 else { return false }
    let mut previous_end = first[0].x
    for index, points in paths {
      let start = points[0].x
      let end = points[points.length() - 1].x
      guard points[0].y == first[0].y &&
        missing_interior_span(points, width, plot) is Some(_) &&
        start >= plot.left &&
        end <= right &&
        start < end &&
        start.is_finite() &&
        end.is_finite() &&
        (
          index == 0 ||
          (start > previous_end && start.floor() >= previous_end.ceil())
        ) else {
        return false
      }
      // Canvas 0.9.2 accumulates fractional X coverage in floor..ceil
      // columns. Require some coverage after its AA and clip rounding.
      // If the first two columns cannot supply it, any later column is
      // either outside the span/target or no wider than a full second one.
      let col = max_num(0.0, start.floor()).to_int()
      let mut covered = false
      for
        i in col..<min_num((col + 2).to_double(), target.width.to_double()).to_int() {
        let x = i.to_double()
        let fill = min_num(end, x + 1.0) - max_num(start, x)
        let clip = min_num(right, x + 1.0) - max_num(plot.left, x)
        if fill > 0.0 {
          let fill_units = (fill * 64.0 + 0.5).to_int() * 4
          let mask = (clip * 64.0 + 0.5).to_int() * clip_samples * 255 / 256
          covered = covered || (fill_units * mask + 127) / 255 > 0
        }
      }
      guard covered else { return false }
      previous_end = end
    }
  }
  fill_interior_spans(ctx, paths, color, top, bottom)
  true
}

///|
fn recover_boundary_span(
  target : @canvas.Canvas,
  ctx : @canvas.Context,
  paths : Array[Array[Point]],
  color : @canvas.Color,
  width : Double,
  plot : PlotBox,
  split_runs~ : Bool,
) -> Bool {
  guard width > 0.0 && width < 1.0 && (split_runs || paths is [[_, _]]) else {
    return false
  }
  let first = paths[0][0]
  // The rounded bottom can appear a full row below the top of a shorter plot.
  guard plot.height >= 1.0 else { return false }
  let y = first.y
  let bottom = plot.top + plot.height
  guard y.is_finite() && y == y.floor() && (y == plot.top || y == bottom) else {
    return false
  }
  let row = if y == plot.top { y } else { y - 1.0 }
  guard row >= 0.0 &&
    row + 1.0 <= target.height.to_double() &&
    row >= plot.top &&
    row + 1.0 <= bottom else {
    return false
  }
  let left_clip = max_num(0.0, plot.left)
  let right_clip = min_num(target.width.to_double(), plot.left + plot.width)
  let mut previous_end = None
  for run in paths {
    let start = run[0].x
    let end = run[run.length() - 1].x
    // The fill batches ordered, disjoint butt spans. AA can cover the
    // same column at two fractional edges without filling the whole gap.
    guard (
        previous_end is None ||
        (previous_end is Some(previous) && start >= previous)
      ) &&
      max_num(start, left_clip) < min_num(end, right_clip) &&
      run[0].y == y else {
      return false
    }
    for i in 1..<run.length() {
      let dx = run[i].x - run[i - 1].x
      guard run[i].y == y &&
        dx > 0.0 &&
        dx.is_finite() &&
        (dx * dx).sqrt() == dx else {
        return false
      }
    }
    previous_end = Some(end)
  }
  let half = width * 0.5
  // With unit normals the butt outline has only two non-horizontal edges.
  // Canvas drops both before AA when their start and end bins coincide.
  guard half > 0.0 && (y - half - 0.5).ceil() == (y + half - 0.5).ceil() else {
    return false
  }
  // Only the inside half fits the clip. Keep its coverage directly, even
  // when adding half to y would round back to y.
  fill_span_row(ctx, paths, color, row, half)
  true
}

///|
fn stroke_series(
  target : @canvas.Canvas,
  ctx : @canvas.Context,
  paths : Array[Array[Point]],
  style : Series,
  plot : PlotBox,
  dpr : Double,
  dashed~ : Bool = false,
) -> Unit {
  guard style.width != 0 && !paths.is_empty() else { return }
  let width = style.width * dpr
  if recover_interior_spans(target, ctx, paths, style.color, width, plot) {
    return
  }
  let recover_top = dpr == 1.0 &&
    style.width <= 1.0 &&
    plot.height >= 1.0 &&
    paths.any(points => is_top_span(points, plot.top))
  if !recover_top &&
    recover_boundary_span(
      target,
      ctx,
      paths,
      style.color,
      width,
      plot,
      split_runs=dashed,
    ) {
    return
  }
  let path = @canvas.Path2D::new()
  if recover_top && paths.all(points => is_top_span(points, plot.top)) {
    // Canvas bins stroke edges with ceil(y - 0.5) before AA. With only
    // these horizontal edges it misses the inside half of the stroke.
    for points in paths {
      let start = points[0].x
      let end = points[points.length() - 1].x
      path.rect(start, plot.top, end - start, 1)
    }
    fill_top_spans(ctx, path, style)
    return
  }
  for points in paths {
    let first = points[0]
    path.move_to(first.x, first.y)
    for index in 1..<points.length() {
      let point = points[index]
      path.line_to(point.x, point.y)
    }
  }
  if recover_top {
    restore_top_spans(target, ctx, paths, path, style, plot)
  } else {
    stroke(ctx, path, style.color, width)
  }
}

///|
fn pixel(value : Double) -> Double {
  (value + 0.5).floor()
}

///|
fn text(
  ctx : @canvas.Context,
  font : @font.TTFont,
  size : Double,
  label : String,
  x : Double,
  y : Double,
  align : TextAlign,
  baseline : TextBaseline,
  vertical~ : Bool = false,
) -> Unit {
  text_outline(ctx, font, size, label, x, y, align, baseline, vertical).paint(
    ctx, 0,
  )
}

///|
priv struct TextOutline {
  path : @canvas.Path2D
  matrix : @canvas.Matrix2D
  left : Double
  top : Double
  right : Double
  bottom : Double
}

///|
fn text_outline(
  ctx : @canvas.Context,
  font : @font.TTFont,
  size : Double,
  label : String,
  x : Double,
  y : Double,
  align : TextAlign,
  baseline : TextBaseline,
  vertical : Bool,
) -> TextOutline {
  ctx.set_font(font, size)
  let metrics = ctx.measure_text(label)
  let left = match align {
    Center => -metrics.width / 2.0
    Right => -metrics.width
  }
  let baseline_y = match baseline {
    Top => metrics.ascent
    Middle => (metrics.ascent - metrics.descent) / 2.0
    Bottom => -metrics.descent
  }
  // Canvas 0.9.2's bitmap path flips the already Y-down font outline.
  // Fill the outline directly to keep glyph orientation, bearings and rotation.
  let outline = @canvas.Path2D::new()
  for glyph in font.layout_text(label, size) {
    let gx = left + glyph.x_offset
    let gy = baseline_y + glyph.y_offset
    for command in font.scaled_outline(glyph.codepoint, size) {
      match command {
        @svg.MoveTo(x, y) => outline.move_to(gx + x, gy + y)
        @svg.LineTo(x, y) => outline.line_to(gx + x, gy + y)
        @svg.QuadraticCurveTo(cx, cy, x, y) =>
          outline.quadratic_curve_to(gx + cx, gy + cy, gx + x, gy + y)
        @svg.CurveTo(cx, cy, dx, dy, x, y) =>
          outline.bezier_curve_to(
            gx + cx,
            gy + cy,
            gx + dx,
            gy + dy,
            gx + x,
            gy + y,
          )
        @svg.ClosePath => outline.close()
        _ => () // TTFont outlines use only the commands above.
      }
    }
  }
  let matrix = if vertical {
    @canvas.Matrix2D::of(0, -1, 1, 0, x, y)
  } else {
    @canvas.Matrix2D::of(1, 0, 0, 1, x, y)
  }
  let mut left = @double.infinity
  let mut top = ctx.canvas.height.to_double()
  let mut right = @double.neg_infinity
  let mut bottom = 0.0
  for contour in @canvas.flatten(outline.commands, matrix, 0.0625) {
    for (x, y) in contour {
      left = min_num(left, x)
      top = min_num(top, y)
      right = max_num(right, x)
      bottom = max_num(bottom, y)
    }
  }
  { path: outline, matrix, left, top, right, bottom, }
}

///|
fn text_fit_offset(left : Double, right : Double, width : Double) -> Double {
  guard left < right else { return 0 }
  let min_offset = -left.floor()
  let max_offset = width - right.ceil()
  guard min_offset <= max_offset else { return 0 }
  min_num(max_num(0, min_offset), max_offset)
}

///|
fn TextOutline::fit_offset(self : TextOutline, ctx : @canvas.Context) -> Double {
  guard self.top < self.bottom else { return 0 }
  text_fit_offset(self.left, self.right, ctx.canvas.width.to_double())
}

///|
// The rounded mask bounds are used when choosing the edge label placement.
fn TextOutline::columns(
  self : TextOutline,
  ctx : @canvas.Context,
  dx : Double,
) -> (Double, Double)? {
  guard self.left < self.right &&
    max_num(0, self.top.floor()) <
    min_num(ctx.canvas.height.to_double(), self.bottom.ceil()) else {
    return None
  }
  let left = max_num(0, self.left.floor() + dx)
  let right = min_num(ctx.canvas.width.to_double(), self.right.ceil() + dx)
  if left < right {
    Some((left, right))
  } else {
    None
  }
}

///|
fn columns_touch(a : (Double, Double)?, b : (Double, Double)?) -> Bool {
  match (a, b) {
    (Some((left_a, right_a)), Some((left_b, right_b))) =>
      left_a <= right_b && left_b <= right_a
    _ => false
  }
}

///|
fn TextOutline::fit_away_from(
  self : TextOutline,
  ctx : @canvas.Context,
  other_edge : (Double, Double)?,
) -> Double {
  let dx = self.fit_offset(ctx)
  guard dx != 0 else { return 0 }
  if columns_touch(self.columns(ctx, dx), other_edge) {
    0
  } else {
    dx
  }
}

///|
priv struct TextMask {
  canvas : @canvas.Canvas
  left : Double
  top : Double
  columns : (Double, Double)?
}

///|
fn TextOutline::make_mask(
  self : TextOutline,
  ctx : @canvas.Context,
  dx : Double,
  track_columns~ : Bool = false,
) -> TextMask? {
  let { path, matrix, left, top, right, bottom, } = self
  // Clip in the original coordinates and shift the finished mask. Integer
  // placement preserves the phase of the outline in the supersampled mask.
  let left = max_num(-dx, left.floor())
  let top = max_num(0, top.floor())
  let right = min_num(ctx.canvas.width.to_double() - dx, right.ceil())
  let bottom = min_num(ctx.canvas.height.to_double(), bottom.ceil())
  guard left < right && top < bottom else { return None }
  let width = (right - left).to_int()
  let height = (bottom - top).to_int()
  // Canvas 0.9.2 can drop short edges before its AA pass. Render a small
  // monochrome mask at 4× resolution and average coverage in each pixel.
  let samples = 4
  let high = @canvas.Canvas::new(
    width * samples,
    height * samples,
    antialias=false,
  )
  let pen = high.context()
  let scale = samples.to_double()
  pen.set_transform(
    matrix.a * scale,
    matrix.b * scale,
    matrix.c * scale,
    matrix.d * scale,
    (matrix.e - left) * scale,
    (matrix.f - top) * scale,
  )
  pen.fill_path(path)
  let mask = @canvas.Canvas::new(width, height)
  let mut first_column = width
  let mut end_column = 0
  for row in 0..<height {
    for col in 0..<width {
      let mut coverage = 0
      for dy in 0..<samples {
        for dx in 0..<samples {
          let index = ((row * samples + dy) * high.width + col * samples + dx) *
            4 +
            3
          coverage += high.pixels[index].to_int()
        }
      }
      let alpha = ((coverage + 8) / (samples * samples)).to_byte()
      mask.pixels[(row * width + col) * 4 + 3] = alpha
      if track_columns && alpha != b'\x00' {
        if col < first_column {
          first_column = col
        }
        if col >= end_column {
          end_column = col + 1
        }
      }
    }
  }
  let left = left + dx
  let columns = if first_column < end_column {
    Some((left + first_column.to_double(), left + end_column.to_double()))
  } else {
    None
  }
  Some({ canvas: mask, left, top, columns, })
}

///|
fn TextMask::paint(self : TextMask, ctx : @canvas.Context) -> Unit {
  ctx.draw_image(
    self.canvas.to_image_data(),
    self.left,
    self.top,
    smoothing=false,
  )
}

///|
fn TextOutline::paint(
  self : TextOutline,
  ctx : @canvas.Context,
  dx : Double,
) -> Unit {
  if self.make_mask(ctx, dx) is Some(mask) {
    mask.paint(ctx)
  }
}

///|
fn Chart::draw_x_labels(
  self : Chart,
  ctx : @canvas.Context,
  size : Double,
  y : Double,
) -> Unit {
  let ticks = self.current.x_ticks
  guard !ticks.is_empty() else { return }
  fn outline(tick : PositionedTick) -> TextOutline {
    text_outline(
      ctx,
      self.font,
      size,
      tick.label,
      tick.position,
      y,
      Center,
      Top,
      false,
    )
  }
  let mut last_right = -1.0 // The first occupied column may start at 0.
  fn paint_label(label : TextOutline, dx : Double) -> Unit {
    if !self.hide_overlapping_x_labels {
      label.paint(ctx, dx)
      return
    }
    guard label.make_mask(ctx, dx, track_columns=true) is Some(mask) else {
      return
    }
    guard mask.columns is Some((left, right)) && left >= last_right + 1 else {
      return
    }
    // Tick order wins even if a later label extends farther left.
    last_right = right
    mask.paint(ctx)
  }
  let first = outline(ticks[0])
  let last_index = ticks.length() - 1
  guard last_index > 0 else {
    paint_label(first, first.fit_offset(ctx))
    return
  }
  let last = outline(ticks[last_index])
  let mut first_dx = first.fit_away_from(ctx, last.columns(ctx, 0))
  let mut last_dx = last.fit_away_from(ctx, first.columns(ctx, 0))
  if first_dx != 0 || last_dx != 0 {
    let first_proposed = first.columns(ctx, first_dx)
    let last_proposed = last.columns(ctx, last_dx)
    // Any interior label can reach an edge. The envelope only grows, so
    // stop scanning as soon as neither edge can move.
    let mut bounds = None
    for index in 1..<last_index {
      if outline(ticks[index]).columns(ctx, 0) is Some((left, right)) {
        bounds = Some(
          match bounds {
            Some((lo, hi)) => (min_num(lo, left), max_num(hi, right))
            None => (left, right)
          },
        )
        if columns_touch(first_proposed, bounds) {
          first_dx = 0
        }
        if columns_touch(last_proposed, bounds) {
          last_dx = 0
        }
        if first_dx == 0 && last_dx == 0 {
          break
        }
      }
    }
    // Both moves can clear the original placements yet touch each other.
    if columns_touch(first.columns(ctx, first_dx), last.columns(ctx, last_dx)) {
      first_dx = 0
      last_dx = 0
    }
  }
  paint_label(first, first_dx)
  for index in 1..<last_index {
    paint_label(outline(ticks[index]), 0)
  }
  paint_label(last, last_dx)
}

///|
fn Chart::default_sample_radius(self : Chart) -> Double {
  // Subpixel arcs can lose all coverage in the backing-store rasterizer.
  max_num(1.5, 3.0 * self.dpr)
}

///|
fn Chart::paint_sample_dot(
  self : Chart,
  ctx : @canvas.Context,
  series_index : Int32,
  center_x : Double,
  center_y : Double,
) -> Unit {
  let point = @canvas.Path2D::new()
  point.arc(center_x, center_y, self.default_sample_radius(), 0, 2.0 * @math.PI)
  ctx.set_fill_style(self.series[series_index].color)
  ctx.fill_path(point)
}

///|
fn closest_point_row(x : Array[Double], value : Double) -> Int32 {
  let mut left = 0
  let mut right = x.length() - 1
  while right - left > 1 {
    let mid = left + (right - left) / 2
    if x[mid] < value {
      left = mid
    } else {
      right = mid
    }
  }
  if value - x[left] <= x[right] - value {
    left
  } else {
    right
  }
}

///|
fn Chart::auto_points_visible(self : Chart, series_index : Int32) -> Bool {
  let x = self.x
  guard x.length() >= 2 else { return false }
  let { x_range: range, plot, .. } = self.current
  let { min, max, } = range
  let mut first = closest_point_row(x, min)
  let mut last = closest_point_row(x, max)
  // Match the shared X index selection used by the pinned uPlot predicate.
  if last - first > 1 {
    if x[first] < min {
      first += 1
    }
    if x[last] > max {
      last -= 1
    }
  }
  // The pinned uPlot predicate uses canvas coordinates from its half-pixel
  // aligned backing-store bbox. Only the density decision uses that box;
  // markers retain the same geometry and clipping as explicit show=true.
  let origin = pixel(plot.left * 2.0) / 2.0
  let width = pixel(plot.width * 2.0) / 2.0
  let distance = axis_position(X, range, x[last], origin, width) -
    axis_position(X, range, x[first], origin, width)
  let space = match self.point_spaces[series_index] {
    Some(space) => space
    None => {
      let line_width = self.series[series_index].width.max(1.0)
      2.0 * round_decimal(3.0 + line_width * 2.0, 3)
    }
  }
  // Keep the division: at zero space, a positive span qualifies and a
  // coincident span yields NaN, which fails the comparison.
  (last - first).to_double() <= distance.abs() / (space * self.dpr)
}

///|
fn Chart::draw_series_points(
  self : Chart,
  ctx : @canvas.Context,
  series_index : Int32,
) -> Unit {
  let radius = match self.point_sizes[series_index] {
    Some(size) => size * self.dpr / 2.0
    None => self.default_sample_radius()
  }
  guard radius > 0.0 else { return }
  let { plot, x_range, y_range, .. } = self.current
  let end = self.x.length()
  let first = x_bound(self.x, 0, end, x_range.min)
  let until = x_bound(self.x, first, end, x_range.max, upper=true)
  let centers : Array[Point] = []
  let samples = self.values[series_index]
  // Accepted X and Value samples are finite. Search the closed X range,
  // including all rows at either edge, then check Y on the original rows.
  for index in first..<until {
    if samples[index] is Value(y) && y >= y_range.min && y <= y_range.max {
      let center = {
        x: x_position(plot, x_range, self.x[index]),
        y: y_position(plot, y_range, y, reverse_y=self.reverse_y),
      }
      // An exactly coincident run contributes the same circle.
      if centers.last() != Some(center) {
        centers.push(center)
      }
    }
  }
  match centers {
    [] => ()
    [center] if self.point_sizes[series_index] is None => {
      let point = @canvas.Path2D::new()
      point.arc(center.x, center.y, radius, 0, 2.0 * @math.PI)
      point.close()
      ctx.set_fill_style(self.series[series_index].color)
      ctx.fill_path(point)
    }
    _ => {
      // Use the same rasterizer for one or more explicitly sized marks.
      // A distant mark joining the view must not change the first marker.
      // Draw uses device-space coordinates and a rectangular plot clip.
      let circle = @canvas.Path2D::new()
      circle.arc(0.0, 0.0, radius, 0, 2.0 * @math.PI)
      circle.close()
      let outline = @canvas.flatten(
          circle.commands,
          @canvas.Matrix2D::identity(),
          0.25,
        )[0]
      paint_sample_union(
        ctx.canvas,
        plot,
        centers,
        outline,
        radius,
        self.series[series_index].color,
      )
    }
  }
}

///|
fn Chart::draw_singleton(
  self : Chart,
  ctx : @canvas.Context,
  index : Int32,
) -> Unit {
  let { plot, x_range, y_range, .. } = self.current
  let x = self.x[0]
  guard x >= x_range.min && x <= x_range.max else { return }
  if self.values[index][0] is Value(y) && y >= y_range.min && y <= y_range.max {
    self.paint_sample_dot(
      ctx,
      index,
      x_position(plot, x_range, x),
      y_position(plot, y_range, y, reverse_y=self.reverse_y),
    )
  }
}

///|
fn Chart::draw_isolated_points(
  self : Chart,
  ctx : @canvas.Context,
  series_index : Int32,
) -> Unit {
  let { plot, x_range, y_range, .. } = self.current
  let samples = self.values[series_index]
  fn paint(index : Int32) {
    let x = self.x[index]
    if samples[index] is Value(y) &&
      x >= x_range.min &&
      x <= x_range.max &&
      y >= y_range.min &&
      y <= y_range.max {
      self.paint_sample_dot(
        ctx,
        series_index,
        x_position(plot, x_range, x),
        y_position(plot, y_range, y, reverse_y=self.reverse_y),
      )
    }
  }
  // Count values in the full series before applying either range. The data
  // validator guarantees finite Values, and only explicit Null ends a run.
  let mut value_count = 0
  let mut last_value = 0
  let mut saw_null = false
  for index, sample in samples {
    match sample {
      Value(_) => {
        value_count += 1
        last_value = index
      }
      Undefined => ()
      Null => {
        if value_count == 1 {
          paint(last_value)
        }
        value_count = 0
        saw_null = true
      }
    }
  }
  if saw_null && value_count == 1 {
    paint(last_value)
  }
}

///|
// A butt-capped, axis-aligned stroke covers a rectangle. Blend its exact
// coverage so Canvas scanline binning cannot drop a partial edge row.
fn paint_axis_border(
  target : @canvas.Canvas,
  left : Double,
  top : Double,
  right : Double,
  bottom : Double,
  color : @canvas.Color,
) -> Unit {
  let x0 = max_num(0.0, left.floor()).to_int()
  let x1 = min_num(target.width.to_double(), right.ceil()).to_int()
  let y0 = max_num(0.0, top.floor()).to_int()
  let y1 = min_num(target.height.to_double(), bottom.ceil()).to_int()
  for row in y0..<y1 {
    let y = row.to_double()
    let y_coverage = min_num(bottom, y + 1.0) - max_num(top, y)
    for col in x0..<x1 {
      let x = col.to_double()
      let x_coverage = min_num(right, x + 1.0) - max_num(left, x)
      let coverage = pixel(256.0 * x_coverage * y_coverage).to_int()
      @canvas.blend_over(
        target.pixels,
        (row * target.width + col) * 4,
        color,
        coverage,
        1.0,
      )
    }
  }
}

///|
fn Chart::paint_bottom_border(self : Chart, target : @canvas.Canvas) -> Unit {
  let { left, width, .. } = self.current.plot
  let dpr = self.dpr
  // uPlot rounds the axis position to a device pixel and the segment origin
  // and length to half pixels, then offsets both coordinates.
  let half = round_decimal(self.x_border_width.unwrap_or(2.0) * dpr, 3) / 2.0
  let offset = half - half.floor()
  let start = pixel(left * 2.0) / 2.0 + offset
  // Scale the CSS position once to keep an exact half-pixel tie.
  let css_bottom = OUTER_PADDING + self.size.plot_css_height
  let y = pixel(css_bottom * dpr) + offset
  let end = start + pixel(width * 2.0) / 2.0
  let color = self.x_border_stroke.unwrap_or(@canvas.Color::rgba(0, 0, 0, 0.07))
  paint_axis_border(target, start, y - half, end, y + half, color)
}

///|
/// Rasterize the current layout into an opaque RGBA8 backing store.
pub fn Chart::draw(self : Chart) -> @canvas.Canvas {
  let { pixel_width, pixel_height, .. } = self.size
  let target = @canvas.Canvas::new(pixel_width, pixel_height)
  // A full opaque white fill on a fresh canvas writes 0xff to every RGBA8 byte.
  target.pixels.fill(b'\xff')
  let ctx = target.context()
  let layout = self.current
  let { left, top, width, height, } = layout.plot
  let right = left + width
  let bottom = top + height
  let dpr = self.dpr
  let mut grid = @canvas.Path2D::new()
  let mut marks = @canvas.Path2D::new()
  let grid_color = @canvas.Color::rgb(233, 233, 233)
  let mark_color = @canvas.Color::rgb(170, 170, 170)
  let x_border = self.x_axis_visible && self.x_border_visible
  let custom_x_border = x_border && self.x_border_width.unwrap_or(2.0) != 2.0
  let x_mark_size = if self.x_ticks_visible {
    pixel(self.x_tick_size * dpr)
  } else {
    0.0
  }
  let y_mark_size = if self.y_ticks_visible {
    pixel(self.y_tick_size * dpr)
  } else {
    0.0
  }
  let gap = pixel(TICK_GAP * dpr)
  let black = @canvas.Color::black()
  ctx.set_fill_style(black)
  let x_font = pixel(self.x_axis.font_size * dpr)
  for tick in layout.x_ticks {
    let x = tick.position
    if self.x_grid_visible {
      line(grid, x, top, x, bottom)
    }
    if x_mark_size > 0 {
      line(marks, x, bottom, x, bottom + x_mark_size)
    }
  }
  self.draw_x_labels(ctx, x_font, bottom + x_mark_size + gap)
  if self.x_axis_visible && !self.x_axis.title.is_empty() {
    text(
      ctx,
      self.font,
      x_font,
      self.x_axis.title,
      pixel(left + width / 2.0),
      pixel(bottom + (self.x_axis.size + TITLE_GAP) * dpr),
      Center,
      Top,
    )
  }
  if custom_x_border {
    // An opt-in width can reach the interior Y guides. Follow uPlot's axis
    // stacking here, while preserving the combined legacy guide raster.
    stroke(ctx, grid, grid_color, dpr)
    stroke(ctx, marks, mark_color, dpr)
    self.paint_bottom_border(target)
    grid = @canvas.Path2D::new()
    marks = @canvas.Path2D::new()
  }
  let y_font = pixel(self.y_axis.font_size * dpr)
  for tick in layout.y_ticks {
    let y = tick.position
    if self.y_grid_visible {
      line(grid, left, y, right, y)
    }
    if y_mark_size > 0 {
      line(marks, left - y_mark_size, y, left, y)
    }
    text(
      ctx,
      self.font,
      y_font,
      tick.label,
      left - y_mark_size - gap,
      y,
      Right,
      Middle,
    )
  }
  if self.y_axis_visible && !self.y_axis.title.is_empty() {
    text(
      ctx,
      self.font,
      y_font,
      self.y_axis.title,
      pixel(left - (self.y_axis.size + TITLE_GAP) * dpr),
      pixel(top + height / 2.0),
      Center,
      Bottom,
      vertical=true,
    )
  }
  stroke(ctx, grid, grid_color, dpr)
  stroke(ctx, marks, mark_color, dpr)
  if x_border && !custom_x_border {
    self.paint_bottom_border(target)
  }
  if self.y_axis_visible && self.y_border_visible {
    let half = round_decimal(self.y_border_width.unwrap_or(2.0) * dpr, 3) / 2.0
    let offset = half - half.floor()
    let start = pixel(top * 2.0) / 2.0 + offset
    let x = pixel(left) + offset
    let end = start + pixel(height * 2.0) / 2.0
    let color = self.y_border_stroke.unwrap_or(
      @canvas.Color::rgba(0, 0, 0, 0.07),
    )
    paint_axis_border(target, x - half, start, x + half, end, color)
  }
  ctx.save()
  ctx.begin_path()
  ctx.rect(left, top, width, height)
  ctx.clip()
  for series_index, paths in layout.paths {
    guard self.series_visible[series_index] else { continue }
    if self.bar_width_at(series_index) is Some(_) {
      let color = if self.fills.get(series_index) is Some(Some(fill)) {
        fill
      } else {
        self.series[series_index].color
      }
      self.draw_series_fill(target, series_index, color)
      continue
    }
    if self.x.length() == 1 {
      if self.show_points[series_index] is On &&
        self.point_sizes[series_index] is Some(_) {
        self.draw_series_points(ctx, series_index)
      } else {
        self.draw_singleton(ctx, series_index)
      }
      continue
    }
    if !self.fills.is_empty() && self.fills[series_index] is Some(color) {
      self.draw_series_fill(target, series_index, color)
    }
    let dashed_paths = match self.line_dashes.get(series_index) {
      Some(Some(dash)) if !paths.is_empty() &&
        self.series[series_index].width > 0 =>
        self.dashed_paths(series_index, dash)
      _ => None
    }
    stroke_series(
      target,
      ctx,
      dashed_paths.unwrap_or(paths),
      self.series[series_index],
      layout.plot,
      dpr,
      dashed=dashed_paths is Some(_),
    )
    guard self.x.length() >= 2 else { continue }
    let show = match self.show_points[series_index] {
      Off => false
      On => true
      ByDensity => self.auto_points_visible(series_index)
    }
    if show {
      self.draw_series_points(ctx, series_index)
    } else if !self.show_isolated_points.is_empty() &&
      self.show_isolated_points[series_index] &&
      (self.span_gaps.is_empty() || !self.span_gaps[series_index]) {
      self.draw_isolated_points(ctx, series_index)
    }
  }
  ctx.restore()
  target
}
