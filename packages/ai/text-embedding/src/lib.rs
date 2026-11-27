//! Text embedding plugins: turn a text into an embedding, what it means as numbers, so texts can be compared by meaning.
//!
//! There is no code in this crate to run them. Each folder in `plugins` is a runtime plugin (see `packages/react-native/alakazam/src/plugins`)
//! that adds an AI model with the `text-embedding` capability, described entirely by its manifest, and `AiModel` runs it like any other
//! model: `AiModel::load(path)?.run_text("remove the person")` gives `AiOutput::Embedding`, and `Embedding::similarity` says how alike two
//! are. See `abra_ai_core`'s `text` module for what a manifest can say, and `plugins/README.md` for where each model came from.
//!
//! What lives here is the plugins' files, and the tests that check every plugin with the `text-embedding` capability tells texts apart by
//! what they mean. A new model is a new folder in `plugins`, and these tests run it without being changed.

pub mod prelude {
  pub use abra_ai_core::{AiError, AiModel, AiOutput, Embedding};
}

#[cfg(test)]
mod tests {
  use super::prelude::*;
  use std::path::PathBuf;

  /// Every model in `plugins` with the `text-embedding` capability: the `.onnx` beside its manifest.
  fn models() -> Vec<PathBuf> {
    let plugins = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("plugins");
    let mut found: Vec<PathBuf> = std::fs::read_dir(plugins)
      .unwrap()
      .flatten()
      .flat_map(|plugin| std::fs::read_dir(plugin.path()).into_iter().flatten().flatten())
      .map(|file| file.path())
      .filter(|path| path.extension().is_some_and(|extension| extension == "onnx") && path.with_extension("yml").is_file())
      .collect();
    found.sort();
    assert!(!found.is_empty(), "the plugins have a model");
    found
  }

  fn embed(p_model: &AiModel, p_text: &str) -> Embedding {
    match p_model.run_text(p_text).unwrap() {
      AiOutput::Embedding(embedding) => embedding,
      _ => panic!("a text model gives an embedding"),
    }
  }

  #[test]
  fn texts_that_mean_the_same_are_closer_than_texts_that_do_not() {
    for path in models() {
      let model = AiModel::load(&path).unwrap();
      let remove = embed(&model, "remove the person in the background");
      let erase = embed(&model, "erase the man behind her");
      let lipstick = embed(&model, "make her lips red");
      assert!(
        remove.similarity(&erase) > remove.similarity(&lipstick) + 0.1,
        "{}: {} vs {}",
        path.display(),
        remove.similarity(&erase),
        remove.similarity(&lipstick)
      );
      assert!((remove.similarity(&remove) - 1.0).abs() < 1e-4, "a text is the same as itself");
    }
  }

  #[test]
  fn a_text_model_refuses_a_picture() {
    let model = AiModel::load(&models()[0]).unwrap();
    assert!(model.run(&abra_core::Image::new(4, 4)).is_err());
  }
}
