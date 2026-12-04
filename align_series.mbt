///|
/// One independently sampled series. X must be finite and strictly increasing.
pub(all) struct UnalignedSeries {
  x : Array[Double]
  values : Array[Sample]
}

///|
/// Owned data columns for Chart::set_data.
pub(all) struct AlignedSeries {
  x : Array[Double]
  series : Array[Array[Sample]]
}

///|
const ALIGN_MAX_SERIES = 64

///|
const ALIGN_MAX_CELLS = 1_000_000

///|
fn next_alignment_x(
  inputs : Array[UnalignedSeries],
  cursors : Array[Int32],
) -> Double {
  let mut next = @double.infinity
  for i in 0..<inputs.length() {
    let column = inputs[i].x
    let index = cursors[i]
    if index < column.length() && column[index] < next {
      next = column[index]
    }
  }
  next
}

///|
/// Align up to 64 series on the sorted union of their X values. Missing rows
/// are Undefined; observed Null and Value(0) are preserved. Input is unchanged.
/// At most 1,000,000 cells (including X) are allocated for a dense result.
pub fn align_series(
  inputs : Array[UnalignedSeries],
) -> AlignedSeries raise ChartError {
  let count = inputs.length()
  guard count <= ALIGN_MAX_SERIES else { raise InvalidData }
  let row_limit = ALIGN_MAX_CELLS / (count + 1)
  for input in inputs {
    guard input.x.length() == input.values.length() &&
      input.x.length() <= row_limit else {
      raise InvalidData
    }
    for i in 0..<input.x.length() {
      let x = input.x[i]
      guard x.is_finite() && (i == 0 || x > input.x[i - 1]) else {
        raise InvalidData
      }
      if input.values[i] is Value(y) {
        guard y.is_finite() else { raise InvalidData }
      }
    }
  }

  // Measure the actual union before allocating a dense matrix. Coincident
  // inputs consume only one row per shared timestamp.
  let cursors = Array::make(count, 0)
  let mut rows = 0
  for next = next_alignment_x(inputs, cursors)
      next != @double.infinity
      next = next_alignment_x(inputs, cursors) {
    guard rows < row_limit else { raise InvalidData }
    rows += 1
    for i in 0..<count {
      let index = cursors[i]
      let x = inputs[i].x
      if index < x.length() && x[index] == next {
        cursors[i] = index + 1
      }
    }
  }

  let x = Array::make(rows, 0.0)
  let series = Array::makei(count, _ => Array::make(rows, Undefined))
  for i in 0..<count {
    cursors[i] = 0
  }
  for row in 0..<rows {
    let next = next_alignment_x(inputs, cursors)
    x[row] = if next == 0.0 { 0.0 } else { next }
    for i in 0..<count {
      let index = cursors[i]
      let input = inputs[i]
      if index < input.x.length() && input.x[index] == next {
        series[i][row] = input.values[index]
        cursors[i] = index + 1
      }
    }
  }
  { x, series, }
}
