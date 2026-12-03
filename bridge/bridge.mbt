///|
let font : Ref[Bytes] = Ref(b"")

///|
let input : Ref[FixedArray[Byte]] = Ref([])

///|
let prepared : Ref[@support.Case?] = Ref(None)

///|
let current : Ref[@uplot.Chart?] = Ref(None)

///|
let pixels : Ref[FixedArray[Byte]] = Ref([])

///|
let snapshot : Ref[Bytes] = Ref(b"")

///|
#export_name("input_size")
pub fn input_size(size : Int32) -> Unit {
  input.val = FixedArray::make(size, b'\x00')
}

///|
#export_name("input_byte")
pub fn input_byte(index : Int32, value : Int32) -> Unit {
  input.val[index] = value.to_byte()
}

///|
#export_name("load_font")
pub fn load_font() -> Unit {
  font.val = Bytes::from_array(input.val)
}

///|
#export_name("prepare")
pub fn prepare() -> Unit {
  let bytes = Bytes::from_array(input.val)
  prepared.val = Some(try! @support.Case::parse(@utf8.decode(bytes[:])))
}

///|
#export_name("create")
pub fn create() -> Unit {
  current.val = Some(try! prepared.val.unwrap().new_chart(font.val))
}

///|
#export_name("apply")
pub fn apply(index : Int32) -> Unit {
  try! prepared.val.unwrap().apply(current.val.unwrap(), index)
}

///|
#export_name("render")
pub fn render() -> Unit {
  pixels.val = current.val.unwrap().draw().pixels
}

///|
#export_name("byte_at")
pub fn byte_at(index : Int32) -> Int32 {
  pixels.val[index].to_int()
}

///|
#export_name("rgba_at")
pub fn rgba_at(index : Int32) -> Int32 {
  let offset = index * 4
  byte_at(offset) |
  (byte_at(offset + 1) << 8) |
  (byte_at(offset + 2) << 16) |
  (byte_at(offset + 3) << 24)
}

///|
#export_name("snapshot_size")
pub fn snapshot_size() -> Int32 {
  let json = @json.ToJson::to_json(current.val.unwrap().layout()).stringify()
  snapshot.val = @utf8.encode(json)
  snapshot.val.length()
}

///|
#export_name("snapshot_byte")
pub fn snapshot_byte(index : Int32) -> Int32 {
  snapshot.val[index].to_int()
}

///|
#export_name("range_snapshot")
pub fn range_snapshot(
  min : Double,
  max : Double,
  padding : Double,
  zero_affinity : Int32,
) -> Int32 {
  let range = try! @uplot.range_num(min, max, padding, zero_affinity != 0)
  snapshot.val = @utf8.encode(@json.ToJson::to_json(range).stringify())
  snapshot.val.length()
}
