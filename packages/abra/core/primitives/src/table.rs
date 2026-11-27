//! `Table`: a list of rows of numbers, each number in a field with a name (`x`, `y`, `size`, `opacity`).
//!
//! Many operations of the library work on thousands of things at once: the places along a brush stroke, the particles of a swarm, the boxes a
//! model found. A table is how they are handed from one call to the next as one value, and how a caller says which number is which without the
//! two sides having to agree on an order. The reader of a table asks for the fields it knows by name, so a table can have more fields than a
//! reader uses, in any order, and a field the reader does not find is the reader's to default.
//!
//! A table never changes once it is made, and a clone shares its numbers, so passing one around costs the same however long it is. Across a
//! language boundary it is a handle, so the numbers stay in the library until a caller asks for a column to show it.
//!
//! The numbers are stored one row after the other. Callers only ever ask by field name (`column`, `get`, `field_index`), so how they are stored
//! can change without changing a caller.

use std::sync::Arc;

use rayon::prelude::*;

/// A list of rows of numbers with named fields. See the [module](self) for what it is for.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Table {
  fields: Arc<Vec<String>>,
  values: Arc<Vec<f32>>,
}

impl Table {
  /// A table from numbers stored one row after the other.
  /// - `p_fields`: The name of each number of a row, in order. There is at least one, and no two are the same or empty.
  /// - `p_values`: The rows, `p_fields.len()` numbers each.
  ///
  /// # Panics
  /// When there are no fields, a field is empty or repeated, or the length of `p_values` is not a whole number of rows.
  ///
  /// ```ignore
  /// let places = Table::new(&["x", "y"], vec![10.0, 20.0, 30.0, 40.0]); // two rows
  /// ```
  pub fn new<S: AsRef<str>>(p_fields: &[S], p_values: Vec<f32>) -> Table {
    let fields = Self::checked_fields(p_fields);
    assert!(
      p_values.len() % fields.len() == 0,
      "a row of {:?} is {} numbers, so {} numbers are not a whole number of rows",
      fields,
      fields.len(),
      p_values.len()
    );
    Table { fields: Arc::new(fields), values: Arc::new(p_values) }
  }

  /// A table from one list of numbers for each field, which is how numbers that are worked out a field at a time arrive.
  /// - `p_fields`: The name of each column. The same rules as [`Table::new`].
  /// - `p_columns`: The numbers of each field, in the order of `p_fields`. They are all the same length, which is the number of rows.
  ///
  /// # Panics
  /// When the fields are not valid, there are not as many columns as fields, or the columns are not all the same length.
  pub fn from_columns<S: AsRef<str>>(p_fields: &[S], p_columns: &[&[f32]]) -> Table {
    let fields = Self::checked_fields(p_fields);
    assert!(p_columns.len() == fields.len(), "{} fields need {} columns, not {}", fields.len(), fields.len(), p_columns.len());
    let rows = p_columns[0].len();
    assert!(p_columns.iter().all(|column| column.len() == rows), "the columns of a table are all the same length");
    let stride = fields.len();
    let mut values = vec![0.0; rows * stride];
    if stride == 1 {
      values.copy_from_slice(p_columns[0]);
    } else {
      values.par_chunks_mut(stride).enumerate().for_each(|(row, values)| {
        for (value, column) in values.iter_mut().zip(p_columns) {
          *value = column[row];
        }
      });
    }
    Table { fields: Arc::new(fields), values: Arc::new(values) }
  }

  /// A table with the fields and no rows.
  ///
  /// # Panics
  /// When the fields are not valid, as in [`Table::new`].
  pub fn empty<S: AsRef<str>>(p_fields: &[S]) -> Table {
    Table::new(p_fields, Vec::new())
  }

  fn checked_fields<S: AsRef<str>>(p_fields: &[S]) -> Vec<String> {
    assert!(!p_fields.is_empty(), "a table has at least one field");
    let fields: Vec<String> = p_fields.iter().map(|field| field.as_ref().to_string()).collect();
    for (at, field) in fields.iter().enumerate() {
      assert!(!field.is_empty(), "a field of a table has a name");
      assert!(!fields[..at].contains(field), "the field {field:?} is in the table twice");
    }
    fields
  }

  /// The name of each number of a row, in the order the numbers are stored.
  pub fn fields(&self) -> &[String] {
    &self.fields
  }

  /// How many numbers a row has.
  pub fn stride(&self) -> usize {
    self.fields.len()
  }

  /// How many rows there are.
  pub fn len(&self) -> usize {
    self.values.len() / self.fields.len().max(1)
  }

  /// Whether there are no rows.
  pub fn is_empty(&self) -> bool {
    self.values.is_empty()
  }

  /// Where a field is in a row, or nothing when the table has no such field. A reader that goes through many rows asks once and then reads
  /// each row at that place.
  /// - `p_field`: The name of the field.
  pub fn field_index(&self, p_field: &str) -> Option<usize> {
    self.fields.iter().position(|field| field == p_field)
  }

  /// Whether the table has a field.
  /// - `p_field`: The name of the field.
  pub fn has_field(&self, p_field: &str) -> bool {
    self.field_index(p_field).is_some()
  }

  /// Every number of the table, one row after the other, [`Table::stride`] for each, for a reader that goes through all of them.
  pub fn values(&self) -> &[f32] {
    &self.values
  }

  /// The rows one after the other, each as the list of its numbers in the order of [`Table::fields`].
  pub fn rows(&self) -> std::slice::ChunksExact<'_, f32> {
    self.values.chunks_exact(self.fields.len().max(1))
  }

  /// One row, or nothing when there is no such row.
  /// - `p_row`: Which row, from 0.
  pub fn row(&self, p_row: usize) -> Option<&[f32]> {
    let stride = self.stride();
    self.values.get(p_row * stride..(p_row + 1) * stride)
  }

  /// One number, or nothing when the table has no such row or field.
  /// - `p_row`: Which row, from 0.
  /// - `p_field`: The name of the field.
  pub fn get(&self, p_row: usize, p_field: &str) -> Option<f32> {
    self.row(p_row)?.get(self.field_index(p_field)?).copied()
  }

  /// The numbers of one field, a row after the row, or nothing when the table has no such field. It is a copy, so use it to show or to
  /// check numbers and not to pass them on: hand the table itself to whatever reads it.
  /// - `p_field`: The name of the field.
  pub fn column(&self, p_field: &str) -> Option<Vec<f32>> {
    let at = self.field_index(p_field)?;
    Some(self.rows().map(|row| row[at]).collect())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn places() -> Table {
    Table::new(&["x", "y", "size"], vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0])
  }

  #[test]
  fn a_table_has_rows_of_named_fields() {
    let table = places();
    assert_eq!((table.len(), table.stride(), table.is_empty()), (2, 3, false));
    assert_eq!(table.fields(), ["x", "y", "size"]);
    assert_eq!(table.row(1), Some(&[4.0, 5.0, 6.0][..]));
    assert_eq!(table.get(1, "y"), Some(5.0));
    assert_eq!(table.column("size"), Some(vec![3.0, 6.0]));
    assert_eq!(table.field_index("size"), Some(2));
    assert!(table.has_field("x") && !table.has_field("opacity"));
  }

  #[test]
  fn what_is_not_there_is_nothing() {
    let table = places();
    assert_eq!((table.row(2), table.get(2, "x"), table.get(0, "opacity"), table.column("opacity")), (None, None, None, None));
  }

  #[test]
  fn a_table_from_columns_is_the_same_as_one_from_rows() {
    let by_columns = Table::from_columns(&["x", "y", "size"], &[&[1.0, 4.0], &[2.0, 5.0], &[3.0, 6.0]]);
    assert_eq!(by_columns, places());
    // One field is a plain copy, and a longer table (which is made a row at a time on all the cores) agrees too.
    assert_eq!(Table::from_columns(&["x"], &[&[7.0, 8.0]]).values(), [7.0, 8.0]);
    let (xs, ys): (Vec<f32>, Vec<f32>) = (0..5000).map(|at| (at as f32, -(at as f32))).unzip();
    let long = Table::from_columns(&["x", "y"], &[&xs, &ys]);
    assert_eq!((long.len(), long.get(4321, "x"), long.get(4321, "y")), (5000, Some(4321.0), Some(-4321.0)));
  }

  #[test]
  fn a_table_with_no_rows_is_empty() {
    let table = Table::empty(&["x", "y"]);
    assert_eq!((table.len(), table.is_empty(), table.column("x")), (0, true, Some(vec![])));
  }

  #[test]
  fn a_clone_shares_the_numbers() {
    let table = places();
    let clone = table.clone();
    assert!(std::ptr::eq(table.values().as_ptr(), clone.values().as_ptr()));
  }

  #[test]
  #[should_panic(expected = "not a whole number of rows")]
  fn numbers_that_are_not_whole_rows_are_refused() {
    Table::new(&["x", "y"], vec![1.0, 2.0, 3.0]);
  }

  #[test]
  #[should_panic(expected = "twice")]
  fn a_field_that_is_repeated_is_refused() {
    Table::new(&["x", "x"], vec![]);
  }

  #[test]
  #[should_panic(expected = "at least one field")]
  fn a_table_with_no_fields_is_refused() {
    Table::new::<&str>(&[], vec![]);
  }

  #[test]
  #[should_panic(expected = "all the same length")]
  fn columns_of_different_lengths_are_refused() {
    Table::from_columns(&["x", "y"], &[&[1.0], &[1.0, 2.0]]);
  }
}
