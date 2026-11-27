//! `Table` from `primitives`: a list of rows of numbers, each number in a field with a name.
//!
//! A table is a handle, so the numbers stay in the library from one call to the next (`Random::points_in_circle` makes one, `Sprites::add_sprites`
//! draws it, `Ensemble::evaluate` makes them) and cross to the other language only when a caller asks for them (`column`, `values`, `row`, `get`).
//! The library asks for fields by name, so a table can hold more fields than a reader uses, in any order.
//!
//! A tuple of the library is an array here, and a table that is not valid (no fields, a field repeated or empty, numbers that are not whole rows,
//! columns of different lengths) panics, as the library does. `usize` is a `u32`.

use std::sync::Arc;

use abra::abra_core;

/// A list of rows of numbers with named fields. It never changes once it is made.
#[derive(Clone, Debug, uniffi::Object)]
pub struct Table(abra_core::Table);

impl Table {
  /// A handle for a table of the library, for other parts of the bindings that make or take one.
  pub(crate) fn from_core(table: abra_core::Table) -> Arc<Table> {
    Arc::new(Table(table))
  }

  /// The table of the library that this holds. Cheap: the numbers are shared.
  pub(crate) fn core(&self) -> abra_core::Table {
    self.0.clone()
  }
}

#[uniffi::export]
impl Table {
  /// A table from numbers stored one row after the other: `fields` names each number of a row, and `values` has that many for each row.
  #[uniffi::constructor]
  pub fn new(fields: Vec<String>, values: Vec<f32>) -> Self {
    Self(abra_core::Table::new(&fields, values))
  }

  /// A table from one list of numbers for each field, all the same length.
  #[uniffi::constructor]
  pub fn from_columns(fields: Vec<String>, columns: Vec<Vec<f32>>) -> Self {
    let columns: Vec<&[f32]> = columns.iter().map(Vec::as_slice).collect();
    Self(abra_core::Table::from_columns(&fields, &columns))
  }

  /// A table with the fields and no rows.
  #[uniffi::constructor]
  pub fn empty(fields: Vec<String>) -> Self {
    Self(abra_core::Table::empty(&fields))
  }

  /// The name of each number of a row.
  pub fn fields(&self) -> Vec<String> {
    self.0.fields().to_vec()
  }

  /// How many numbers a row has.
  pub fn stride(&self) -> u32 {
    self.0.stride() as u32
  }

  /// How many rows there are.
  pub fn len(&self) -> u32 {
    self.0.len() as u32
  }

  /// Where a field is in a row, or nothing when the table has no such field.
  pub fn field_index(&self, field: String) -> Option<u32> {
    self.0.field_index(&field).map(|at| at as u32)
  }

  /// Whether the table has a field.
  pub fn has_field(&self, field: String) -> bool {
    self.0.has_field(&field)
  }

  /// Every number of the table, one row after the other. It is a copy, so use it to show or check numbers and hand the table itself to whatever
  /// reads it.
  pub fn values(&self) -> Vec<f32> {
    self.0.values().to_vec()
  }

  /// One row, or nothing when there is no such row.
  pub fn row(&self, row: u32) -> Option<Vec<f32>> {
    self.0.row(row as usize).map(<[f32]>::to_vec)
  }

  /// One number, or nothing when the table has no such row or field.
  pub fn get(&self, row: u32, field: String) -> Option<f32> {
    self.0.get(row as usize, &field)
  }

  /// The numbers of one field, a row after the row, or nothing when the table has no such field. It is a copy.
  pub fn column(&self, field: String) -> Option<Vec<f32>> {
    self.0.column(&field)
  }
}
