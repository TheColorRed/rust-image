//! Canvas management and layer composition.

mod anchor;
mod canvas;
pub(crate) mod canvas_inner;
mod canvas_transform;
mod cover_view;
mod layer;
pub(crate) mod layer_inner;
mod layer_options_applier;
mod layer_size_applier;
mod layer_transform;
mod options_add_canvas;
mod options_new_layer;
mod origin;

pub use anchor::Anchor;
pub use canvas::{Canvas, CanvasUnit};
pub use canvas_inner::set_placed_pictures_limit;
pub use canvas_transform::{CanvasResizeTarget, CanvasTransform};
pub use cover_view::CoverView;
pub use layer::{AdjustmentLayerType, Layer, LayerMove};
pub use layer_transform::LayerTransform;
pub use options_add_canvas::AddCanvasOptions;
pub use options_new_layer::{LayerSize, NewLayerOptions};
pub use origin::Origin;
