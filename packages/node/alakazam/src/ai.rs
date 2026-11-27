//! `AiModel` and `Embedding` from `abra-ai-core`, for text models: a model that reads text (`decoder: embedding` in its manifest) gives an
//! `Embedding`, what the text means as numbers, and `similarity` says how alike two are. Nothing here knows a particular model; the caller
//! gives the `.onnx` path and the library reads the manifest and tokenizer beside it.

use abra_ai_core::{AiModel as Model, AiOutput, Embedding as Meaning};
use napi::bindgen_prelude::*;
use napi_derive::napi;

fn failed(p_error: impl std::fmt::Display) -> Error {
  Error::from_reason(p_error.to_string())
}

/// What a text means, as numbers, from a text model.
#[napi]
pub struct Embedding(Meaning);

#[napi]
impl Embedding {
  /// An embedding from its numbers, such as one saved earlier.
  #[napi(factory)]
  pub fn from_values(values: Vec<f64>) -> Self {
    Self(Meaning::new(values.into_iter().map(|value| value as f32).collect()))
  }

  /// The numbers.
  #[napi]
  pub fn values(&self) -> Vec<f64> {
    self.0.values().iter().map(|&value| value as f64).collect()
  }

  /// How alike two embeddings are: `1` for the same meaning, near `0` for unrelated ones. Only embeddings from the same model compare.
  #[napi]
  pub fn similarity(&self, other: &Embedding) -> f64 {
    self.0.similarity(&other.0) as f64
  }
}

/// An AI model, loaded from its `.onnx` file and the manifest beside it.
#[napi]
pub struct AiModel(Model);

#[napi]
impl AiModel {
  /// Loads a model and the manifest beside it (the `.onnx` path with a `.yml` extension).
  #[napi(factory)]
  pub fn load(onnx_path: String) -> Result<Self> {
    Ok(Self(Model::load(onnx_path).map_err(failed)?))
  }

  /// Runs a model that reads text and gives what the text means.
  #[napi]
  pub fn run_text(&self, text: String) -> Result<Embedding> {
    match self.0.run_text(&text).map_err(failed)? {
      AiOutput::Embedding(embedding) => Ok(Embedding(embedding)),
      _ => Err(failed("A text model gives an embedding")),
    }
  }
}
