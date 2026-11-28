//! Models that read text and answer with an [`Embedding`]: a list of numbers that stands for what the text means, so two texts that mean
//! nearly the same thing get nearly the same numbers.
//!
//! Like the picture models, a text model is described entirely by its manifest, with `decoder: embedding`. Its tokenizer (the
//! `tokenizer.json` that came with the model, in the Hugging Face format) sits beside the `.onnx`, and the manifest says which tensor gets
//! what:
//!
//! ```yaml
//! decoder: embedding
//! inputs:
//!   - name: input_ids        # the tensor's name in the model
//!     from: tokens           # tokens, attention or token_types
//!   - name: attention_mask
//!     from: attention
//!   - name: token_type_ids
//!     from: token_types
//! params:
//!   tokenizer: tokenizer.json  # beside the .onnx
//!   max_tokens: 512            # a longer text is cut to this many tokens
//!   pooling: cls               # cls (the first token) or mean (every token)
//!   normalize: 1               # make the embedding one long
//!   output: last_hidden_state  # optional: the output to read, the first when left out
//! ```
//!
//! An output that is already one embedding (`[1, size]`) is read as it is, and `pooling` is not used.

use crate::{
  error::AiError,
  manifest::Manifest,
  onnx::{AnyTensor, OnnxSession, TensorData},
};
use std::path::Path;
use tokenizers::{Tokenizer, TruncationParams};

/// What a text means, as numbers. Compare two with [`Embedding::similarity`].
#[derive(Clone, Debug, PartialEq)]
pub struct Embedding {
  values: Vec<f32>,
}

impl Embedding {
  /// An embedding from its numbers, such as one saved earlier.
  pub fn new(p_values: Vec<f32>) -> Self {
    Self { values: p_values }
  }

  /// The numbers.
  pub fn values(&self) -> &[f32] {
    &self.values
  }

  /// How alike two embeddings are (the cosine of the angle between them): `1` for the same meaning, near `0` for unrelated ones. Only
  /// embeddings from the same model can be compared; ones of different sizes give `0`.
  pub fn similarity(&self, p_other: &Embedding) -> f32 {
    if self.values.len() != p_other.values.len() {
      return 0.0;
    }
    let (mut dot, mut own, mut other) = (0.0f32, 0.0f32, 0.0f32);
    for (a, b) in self.values.iter().zip(&p_other.values) {
      dot += a * b;
      own += a * a;
      other += b * b;
    }
    let length = (own * other).sqrt();
    if length == 0.0 { 0.0 } else { dot / length }
  }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Pooling {
  /// The first token, which BERT-style models train to stand for the whole text.
  Cls,
  /// The average of every token.
  Mean,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum TokenSource {
  Tokens,
  Attention,
  TokenTypes,
}

/// How a text model is fed and read.
pub(crate) struct TextFeed {
  tokenizer: Tokenizer,
  inputs: Vec<(String, TokenSource)>,
  pooling: Pooling,
  normalize: bool,
  output: Option<String>,
}

impl TextFeed {
  /// Reads how to feed the model from its manifest, and the tokenizer it names, beside `p_onnx_path`.
  pub(crate) fn from_manifest(p_manifest: &Manifest, p_onnx_path: &Path) -> Result<Self, AiError> {
    let config = |message: String| AiError::config_error(format!("The manifest of {}: {message}", p_manifest.name()));
    let inputs = p_manifest
      .section("inputs")
      .iter()
      .map(|entry| {
        let name = entry.text("name").ok_or_else(|| config("an input has no `name`".into()))?;
        let source = match entry.text("from") {
          Some("tokens") => TokenSource::Tokens,
          Some("attention") => TokenSource::Attention,
          Some("token_types") => TokenSource::TokenTypes,
          other => return Err(config(format!("the input `{name}` is from {other:?}, not tokens, attention or token_types"))),
        };
        Ok((name.to_string(), source))
      })
      .collect::<Result<Vec<_>, _>>()?;
    if !inputs.iter().any(|(_, source)| *source == TokenSource::Tokens) {
      return Err(config("a text model needs an input `from: tokens`".into()));
    }
    let pooling = match p_manifest.text("pooling").unwrap_or("cls") {
      "cls" => Pooling::Cls,
      "mean" => Pooling::Mean,
      other => return Err(config(format!("`pooling: {other}` is not cls or mean"))),
    };
    let file = p_manifest.text("tokenizer").unwrap_or("tokenizer.json");
    let path = p_onnx_path.parent().unwrap_or(Path::new("")).join(file);
    let mut tokenizer = Tokenizer::from_file(&path)
      .map_err(|e| AiError::model_load_failed(format!("The tokenizer {} could not be read: {e}", path.display())))?;
    let max_tokens = p_manifest.number("max_tokens").unwrap_or(512.0).max(2.0) as usize;
    tokenizer
      .with_truncation(Some(TruncationParams { max_length: max_tokens, ..Default::default() }))
      .map_err(|e| config(format!("the tokenizer cannot cut to {max_tokens} tokens: {e}")))?;
    tokenizer.with_padding(None);
    Ok(Self {
      tokenizer,
      inputs,
      pooling,
      normalize: p_manifest.number("normalize").unwrap_or(0.0) != 0.0,
      output: p_manifest.text("output").map(str::to_string),
    })
  }

  /// Runs the model on a text and reads its embedding.
  pub(crate) fn run(&self, p_session: &OnnxSession, p_text: &str) -> Result<Embedding, AiError> {
    let encoding = self
      .tokenizer
      .encode(p_text, true)
      .map_err(|e| AiError::invalid_input(format!("The text could not be split into tokens: {e}")))?;
    let count = encoding.get_ids().len();
    let widen = |values: &[u32]| TensorData::I64(values.iter().map(|&value| value as i64).collect());
    let tensors: Vec<AnyTensor> = self
      .inputs
      .iter()
      .map(|(_, source)| AnyTensor {
        shape: vec![1, count],
        data: match source {
          TokenSource::Tokens => widen(encoding.get_ids()),
          TokenSource::Attention => widen(encoding.get_attention_mask()),
          TokenSource::TokenTypes => widen(encoding.get_type_ids()),
        },
      })
      .collect();
    let named: Vec<(&str, &AnyTensor)> = self.inputs.iter().map(|(name, _)| name.as_str()).zip(&tensors).collect();
    let outputs = p_session.run_tensors(&named)?;
    let (_, output) = match &self.output {
      Some(wanted) => outputs.iter().find(|(name, _)| name == wanted),
      None => outputs.first(),
    }
    .ok_or_else(|| AiError::inference_failed("The model did not return the output its manifest names"))?;
    let TensorData::F32(data) = &output.data else {
      return Err(AiError::inference_failed("The model's output is not floating point numbers"));
    };
    let mut values = match output.shape.as_slice() {
      [1, size] => data[..*size].to_vec(),
      [1, tokens, size] => {
        let rows = data.chunks_exact(*size).take(*tokens);
        match self.pooling {
          Pooling::Cls => data[..*size].to_vec(),
          Pooling::Mean => {
            let mut sum = vec![0.0f32; *size];
            let mut counted = 0.0f32;
            for (row, &attended) in rows.zip(encoding.get_attention_mask()) {
              if attended == 0 {
                continue;
              }
              counted += 1.0;
              sum.iter_mut().zip(row).for_each(|(total, value)| *total += value);
            }
            sum.iter_mut().for_each(|total| *total /= counted.max(1.0));
            sum
          }
        }
      }
      shape => return Err(AiError::inference_failed(format!("A text model's output of shape {shape:?} is not an embedding"))),
    };
    if self.normalize {
      let length = values.iter().map(|value| value * value).sum::<f32>().sqrt();
      if length > 0.0 {
        values.iter_mut().for_each(|value| *value /= length);
      }
    }
    Ok(Embedding::new(values))
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::{AiModel, AiOutput};

  /// The text model the app ships, in its plugin folder. Without Git LFS the file is a small pointer, not a model, and the tests that need
  /// it do nothing.
  fn shipped_model() -> Option<AiModel> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../apps/alakazam/mobile/plugins/ai-bge-small-en/bge_small_en_v1_5.onnx");
    (std::fs::metadata(path).map(|metadata| metadata.len()).unwrap_or(0) > 1_000_000).then(|| AiModel::load(path).unwrap())
  }

  fn embed(p_model: &AiModel, p_text: &str) -> Embedding {
    match p_model.run_text(p_text).unwrap() {
      AiOutput::Embedding(embedding) => embedding,
      _ => panic!("a text model gives an embedding"),
    }
  }

  #[test]
  fn texts_that_mean_the_same_are_closer_than_texts_that_do_not() {
    let Some(model) = shipped_model() else { return };
    let remove = embed(&model, "remove the person in the background");
    let erase = embed(&model, "erase the man behind her");
    let lipstick = embed(&model, "make her lips red");
    assert!(remove.similarity(&erase) > remove.similarity(&lipstick) + 0.1);
    assert!((remove.similarity(&remove) - 1.0).abs() < 1e-4, "a text is the same as itself");
  }

  #[test]
  fn a_text_model_refuses_a_picture() {
    let Some(model) = shipped_model() else { return };
    assert!(model.run(&abra_core::Image::new(4, 4)).is_err());
  }


  #[test]
  fn similarity_is_the_cosine_of_the_angle() {
    let a = Embedding::new(vec![1.0, 0.0]);
    assert!((a.similarity(&Embedding::new(vec![2.0, 0.0])) - 1.0).abs() < 1e-6, "length does not matter");
    assert!(a.similarity(&Embedding::new(vec![0.0, 3.0])).abs() < 1e-6, "at right angles they are unrelated");
    assert!((a.similarity(&Embedding::new(vec![-1.0, 0.0])) + 1.0).abs() < 1e-6);
    assert_eq!(a.similarity(&Embedding::new(vec![1.0, 0.0, 0.0])), 0.0, "different sizes do not compare");
    assert_eq!(a.similarity(&Embedding::new(vec![0.0, 0.0])), 0.0, "an empty direction is like nothing");
  }
}
