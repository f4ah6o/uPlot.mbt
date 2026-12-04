///|
async fn main {
  guard @env.args() is [_, input, output] else {
    fail("usage: native <case.json> <output-dir>")
  }
  let bytes = @fs.read_binary(input)
  let text = @utf8.decode(bytes[:])
  if input.has_suffix("range-inputs.json") {
    let rows : Array[RangeInput] = @json.from_json(@json.parse(text))
    let ranges = rows.map(row => {
      @uplot.range_num(row.min, row.max, row.padding, row.zeroAffinity)
    })
    @fs.write_text(
      output + "/ranges.json",
      @json.ToJson::to_json(ranges).stringify(),
    )
    return
  }
  let prepared = @support.Case::parse(text)
  let font = @fs.read_binary("vendor/cousine/Cousine-Regular.ttf")
  prepared.validate_bars(font)
  let chart = prepared.new_chart(font)
  let layouts = []
  for index in 0..<prepared.operations.length() {
    prepared.apply(chart, index)
    layouts.push(chart.layout())
    let png = chart.draw().to_png()
    @fs.write_binary(output + "/\{index}.png", png[:])
  }
  @fs.write_text(
    output + "/layout.json",
    @json.ToJson::to_json(layouts).stringify(),
  )
}

///|
#derive(FromJson)
struct RangeInput {
  min : Double
  max : Double
  padding : Double
  zeroAffinity : Bool
}
