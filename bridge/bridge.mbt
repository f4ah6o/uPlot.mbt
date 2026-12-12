///|
/// Opaque state owned by a single browser renderer on either backend.
pub struct Renderer {
  priv font : Bytes
  priv mut prepared : @support.Case?
  priv mut current : @uplot.Chart?
}

///|
#export_name("new_input")
pub fn new_input(size : Int32) -> FixedArray[Byte] {
  FixedArray::make(size, b'\x00')
}

///|
#export_name("set_input_byte")
pub fn set_input_byte(
  input : FixedArray[Byte],
  index : Int32,
  value : Int32,
) -> Unit {
  input[index] = value.to_byte()
}

///|
#export_name("new_renderer")
pub fn Renderer::new(font : FixedArray[Byte]) -> Renderer {
  { font: Bytes::from_array(font), prepared: None, current: None, }
}

///|
// JS UTF-8 decoding can reenter the wrapper. Parse without a renderer handle.
#export_name("parse_case")
pub fn parse_case(input : FixedArray[Byte]) -> @support.Case {
  let bytes = Bytes::from_array(input)
  try! @support.Case::parse(@utf8.decode(bytes[:]))
}

///|
#export_name("prepared_width")
pub fn prepared_width(parsed : @support.Case) -> Double {
  parsed.width
}

///|
#export_name("prepared_height")
pub fn prepared_height(parsed : @support.Case) -> Double {
  parsed.height
}

///|
#export_name("prepared_dpr")
pub fn prepared_dpr(parsed : @support.Case) -> Double {
  parsed.dpr
}

///|
#export_name("validate_prepared_bars")
pub fn Renderer::validate_prepared_bars(
  self : Renderer,
  parsed : @support.Case,
) -> Unit {
  try! parsed.validate_bars(self.font)
}

///|
#export_name("commit_prepared")
pub fn Renderer::commit_prepared(
  self : Renderer,
  parsed : @support.Case,
) -> Unit {
  self.prepared = Some(parsed)
  self.current = None
}

///|
#export_name("create")
pub fn Renderer::create(self : Renderer) -> Unit {
  self.current = Some(try! self.prepared.unwrap().new_chart(self.font))
}

///|
#export_name("apply")
pub fn Renderer::apply(self : Renderer, index : Int32) -> Unit {
  try! self.prepared.unwrap().apply(self.current.unwrap(), index)
}

///|
#export_name("set_data")
pub fn Renderer::set_data(
  self : Renderer,
  input : FixedArray[Byte],
  preserve_view : Int32,
) -> Bool {
  guard self.current is Some(chart) else { return false }
  try {
    let bytes = Bytes::from_array(input)
    let (x, series) = @support.parse_runtime_data(@utf8.decode(bytes[:]))
    if preserve_view == 1 {
      chart.set_data_preserving_view(x, series)
    } else {
      chart.set_data(x, series)
    }
    true
  } catch {
    _ => false
  }
}

///|
#export_name("set_size")
pub fn Renderer::set_size(
  self : Renderer,
  width : Double,
  height : Double,
  dpr : Double,
) -> Bool {
  guard self.current is Some(chart) else { return false }
  try {
    chart.set_size_with_dpr(width, height, dpr)
    true
  } catch {
    _ => false
  }
}

///|
#export_name("set_series_visible")
pub fn Renderer::set_series_visible(
  self : Renderer,
  index : Int32,
  visible : Int32,
) -> Bool {
  guard self.current is Some(chart) && (visible == 0 || visible == 1) else {
    return false
  }
  chart.set_series_visible(index, visible == 1)
}

///|
/// Runtime mode 0 is Auto and ignores its bounds. Mode 1 is Explicit.
#export_name("set_view")
pub fn Renderer::set_view(
  self : Renderer,
  x_mode : Int32,
  x_min : Double,
  x_max : Double,
  y_mode : Int32,
  y_min : Double,
  y_max : Double,
) -> Bool {
  guard (x_mode == 0 || x_mode == 1) && (y_mode == 0 || y_mode == 1) else {
    return false
  }
  guard self.current is Some(chart) else { return false }
  let x = if x_mode == 0 {
    @uplot.Auto
  } else {
    @uplot.Explicit({ min: x_min, max: x_max, })
  }
  let y = if y_mode == 0 {
    @uplot.Auto
  } else {
    @uplot.Explicit({ min: y_min, max: y_max, })
  }
  try {
    chart.set_view(x, y)
    true
  } catch {
    _ => false
  }
}

///|
fn Renderer::set_x_view(self : Renderer, domain : @uplot.Domain) -> Bool {
  guard self.current is Some(chart) else { return false }
  try {
    chart.set_view(domain, @uplot.Auto)
    true
  } catch {
    _ => false
  }
}

///|
#export_name("set_x_range")
pub fn Renderer::set_x_range(
  self : Renderer,
  min : Double,
  max : Double,
) -> Bool {
  self.set_x_view(@uplot.Explicit({ min, max, }))
}

///|
#export_name("reset_x_range")
pub fn Renderer::reset_x_range(self : Renderer) -> Bool {
  self.set_x_view(@uplot.Auto)
}

///|
#export_name("render")
pub fn Renderer::render(self : Renderer) -> FixedArray[Byte] {
  self.current.unwrap().draw().pixels
}

///|
#export_name("byte_at")
pub fn byte_at(pixels : FixedArray[Byte], index : Int32) -> Int32 {
  pixels[index].to_int()
}

///|
#export_name("rgba_at")
pub fn rgba_at(pixels : FixedArray[Byte], index : Int32) -> Int32 {
  let offset = index * 4
  byte_at(pixels, offset) |
  (byte_at(pixels, offset + 1) << 8) |
  (byte_at(pixels, offset + 2) << 16) |
  (byte_at(pixels, offset + 3) << 24)
}

///|
#export_name("layout_snapshot")
pub fn Renderer::layout_snapshot(self : Renderer) -> Bytes {
  @utf8.encode(
    @json.ToJson::to_json(self.current.unwrap().layout()).stringify(),
  )
}

///|
#export_name("plot_box_snapshot")
pub fn Renderer::plot_box_snapshot(self : Renderer) -> Bytes {
  @utf8.encode(
    @json.ToJson::to_json(self.current.unwrap().plot_box()).stringify(),
  )
}

///|
#export_name("view_ranges_snapshot")
pub fn Renderer::view_ranges_snapshot(self : Renderer) -> Bytes {
  @utf8.encode(
    @json.ToJson::to_json(self.current.unwrap().view_ranges()).stringify(),
  )
}

///|
#export_name("x_val_to_pos")
pub fn Renderer::x_val_to_pos(self : Renderer, value : Double) -> Double {
  self.current.unwrap().val_to_pos(value, @uplot.X)
}

///|
#export_name("x_pos_to_val")
pub fn Renderer::x_pos_to_val(self : Renderer, position_css : Double) -> Double {
  // The JS wrapper's size can be stale if creating/resizing reentered prepare.
  guard self.current is Some(chart) else { return @double.not_a_number }
  chart.pos_to_val(position_css, @uplot.X)
}

///|
#export_name("y_val_to_pos")
pub fn Renderer::y_val_to_pos(self : Renderer, value : Double) -> Double {
  guard self.current is Some(chart) else { return @double.not_a_number }
  chart.val_to_pos(value, @uplot.Y)
}

///|
#export_name("y_pos_to_val")
pub fn Renderer::y_pos_to_val(self : Renderer, position_css : Double) -> Double {
  guard self.current is Some(chart) else { return @double.not_a_number }
  chart.pos_to_val(position_css, @uplot.Y)
}

///|
#export_name("nearest_x_sample")
pub fn Renderer::nearest_x_sample(
  self : Renderer,
  position_css : Double,
) -> Bytes {
  let sample = match self.current {
    Some(chart) => chart.nearest_x_sample(position_css)
    None => None
  }
  let result = match sample {
    Some(pair) => @json.ToJson::to_json(pair)
    None => Json::null()
  }
  @utf8.encode(result.stringify())
}

///|
#export_name("nearest_series_sample")
pub fn Renderer::nearest_series_sample(
  self : Renderer,
  series_index : Int32,
  position_css : Double,
  max_distance_css : Double,
) -> Bytes {
  let sample = match self.current {
    Some(chart) =>
      chart.nearest_series_sample(series_index, position_css, max_distance_css)
    None => None
  }
  let result = match sample {
    Some(triple) => @json.ToJson::to_json(triple)
    None => Json::null()
  }
  @utf8.encode(result.stringify())
}

///|
#export_name("sample_at")
pub fn Renderer::sample_at(self : Renderer, index : Int32) -> Bytes {
  let row = match self.current {
    Some(chart) => chart.sample_at(index)
    None => None
  }
  let result = match row {
    Some((x, samples)) =>
      Json::array([
        Json::number(x),
        Json::array(
          samples.map(sample => {
            match sample {
              @uplot.Value(y) => Json::number(y)
              @uplot.Null => Json::null()
              @uplot.Undefined => Json::string("undefined")
            }
          }),
        ),
      ])
    None => Json::null()
  }
  @utf8.encode(result.stringify())
}

///|
#export_name("snapshot_size")
pub fn snapshot_size(snapshot : Bytes) -> Int32 {
  snapshot.length()
}

///|
#export_name("snapshot_byte")
pub fn snapshot_byte(snapshot : Bytes, index : Int32) -> Int32 {
  snapshot[index].to_int()
}

///|
#export_name("range_snapshot")
pub fn range_snapshot(
  min : Double,
  max : Double,
  padding : Double,
  zero_affinity : Int32,
) -> Bytes {
  let range = try! @uplot.range_num(min, max, padding, zero_affinity != 0)
  @utf8.encode(@json.ToJson::to_json(range).stringify())
}
