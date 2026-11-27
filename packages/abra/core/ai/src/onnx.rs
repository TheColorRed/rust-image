//! ONNX Runtime session utilities.
//!
//! This module provides a wrapper around ONNX Runtime sessions with
//! sensible defaults for image processing models.

use crate::error::AiError;
use ort::session::Session;
use ort::session::builder::GraphOptimizationLevel;
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU8, AtomicUsize, Ordering};

/// The thread count sessions use when their config does not say (see [`OnnxConfig::set_default_threads`]). 0 is every core.
static DEFAULT_THREADS: AtomicUsize = AtomicUsize::new(0);
/// Whether sessions made without a choice spin their threads (see [`OnnxConfig::set_default_spinning`]). 0 leaves ONNX Runtime's own setting,
/// 1 is on and 2 is off.
static DEFAULT_SPINNING: AtomicU8 = AtomicU8::new(0);

/// Configuration for ONNX session creation.
#[derive(Debug)]
pub struct OnnxConfig {
  /// Graph optimization level (default: Level3 for maximum optimization).
  pub optimization_level: GraphOptimizationLevel,
  /// Number of threads for intra-op parallelism (default: auto-detect, unless a process-wide default was set).
  pub num_threads: Option<usize>,
  /// Whether the threads keep spinning while they wait for work, which answers a little sooner and uses a core while it does. `None` leaves
  /// ONNX Runtime's own choice (on), unless a process-wide default was set.
  pub intra_op_spinning: Option<bool>,
}

impl Default for OnnxConfig {
  fn default() -> Self {
    Self {
      optimization_level: GraphOptimizationLevel::Level3,
      num_threads: match DEFAULT_THREADS.load(Ordering::Relaxed) {
        0 => None,
        threads => Some(threads),
      },
      intra_op_spinning: match DEFAULT_SPINNING.load(Ordering::Relaxed) {
        1 => Some(true),
        2 => Some(false),
        _ => None,
      },
    }
  }
}

impl OnnxConfig {
  /// Creates a new config with default settings.
  pub fn new() -> Self {
    Self::default()
  }

  /// Sets the optimization level.
  pub fn with_optimization_level(mut self, p_level: GraphOptimizationLevel) -> Self {
    self.optimization_level = p_level;
    self
  }

  /// Sets the number of threads (None = auto-detect).
  pub fn with_threads(mut self, p_threads: usize) -> Self {
    self.num_threads = Some(p_threads);
    self
  }

  /// Sets whether the threads keep spinning while they wait for work. Turn it off for a session that runs beside something that has to stay
  /// responsive (a screen), since spinning threads take cores while they wait.
  pub fn with_intra_op_spinning(mut self, p_spinning: bool) -> Self {
    self.intra_op_spinning = Some(p_spinning);
    self
  }

  /// Sets the number of threads every session uses unless its own config says otherwise, for sessions made from now on. `None` goes back to
  /// every core. An application that shares the device with a screen sets this once at start, so a model run leaves cores for the screen.
  pub fn set_default_threads(p_threads: Option<usize>) {
    DEFAULT_THREADS.store(p_threads.unwrap_or(0), Ordering::Relaxed);
  }

  /// Sets whether every session's threads spin while they wait, unless its own config says otherwise, for sessions made from now on. `None`
  /// goes back to ONNX Runtime's own choice.
  pub fn set_default_spinning(p_spinning: Option<bool>) {
    DEFAULT_SPINNING.store(
      match p_spinning {
        None => 0,
        Some(true) => 1,
        Some(false) => 2,
      },
      Ordering::Relaxed,
    );
  }
}

/// The numbers of a tensor, in the order of its shape.
#[derive(Clone, Debug, PartialEq)]
pub enum TensorData {
  /// Floating point numbers.
  F32(Vec<f32>),
  /// Whole numbers from 0 to 255, such as the pixels of a model that works on bytes.
  U8(Vec<u8>),
  /// Large whole numbers, such as the token ids of a text model.
  I64(Vec<i64>),
}

/// A tensor of either type, with its shape.
#[derive(Clone, Debug, PartialEq)]
pub struct AnyTensor {
  pub shape: Vec<usize>,
  pub data: TensorData,
}

/// A thread-safe wrapper around an ONNX Runtime session.
///
/// Provides convenient methods for loading models and running inference
/// with sensible defaults for image processing workloads.
pub struct OnnxSession {
  session: Mutex<Session>,
  num_threads: usize,
}

impl OnnxSession {
  /// Loads a model from a file path.
  ///
  /// # Arguments
  ///
  /// - `p_path`: Path to the ONNX model file.
  /// - `p_config`: Optional configuration (uses defaults if None).
  ///
  /// # Example
  ///
  /// ```ignore
  /// use abra_ai_core::onnx::{OnnxSession, OnnxConfig};
  ///
  /// let session = OnnxSession::from_file("model.onnx", None)?;
  /// ```
  pub fn from_file(p_path: impl AsRef<Path>, p_config: Option<OnnxConfig>) -> Result<Self, AiError> {
    let model_bytes = std::fs::read(p_path.as_ref())
      .map_err(|e| AiError::model_load_failed(format!("Failed to read model file: {}", e)))?;

    Self::from_bytes(&model_bytes, p_config)
  }

  /// Loads a model from bytes in memory.
  ///
  /// # Arguments
  ///
  /// - `p_bytes`: The ONNX model bytes.
  /// - `p_config`: Optional configuration (uses defaults if None).
  pub fn from_bytes(p_bytes: &[u8], p_config: Option<OnnxConfig>) -> Result<Self, AiError> {
    let p_config = p_config.unwrap_or_default();

    let num_threads =
      p_config.num_threads.unwrap_or_else(|| std::thread::available_parallelism().map(|p| p.get()).unwrap_or(4));

    let mut builder = Session::builder()
      .map_err(|e| AiError::model_load_failed(format!("Failed to create session builder: {}", e)))?
      .with_optimization_level(p_config.optimization_level)
      .map_err(|e| AiError::model_load_failed(format!("Failed to set optimization level: {}", e)))?
      .with_intra_threads(num_threads)
      .map_err(|e| AiError::model_load_failed(format!("Failed to set thread count: {}", e)))?;
    if let Some(spinning) = p_config.intra_op_spinning {
      builder = builder
        .with_intra_op_spinning(spinning)
        .map_err(|e| AiError::model_load_failed(format!("Failed to set thread spinning: {}", e)))?;
    }
    let session = builder
      .commit_from_memory(p_bytes)
      .map_err(|e| AiError::model_load_failed(format!("Failed to load ONNX model: {}", e)))?;

    Ok(Self {
      session: Mutex::new(session),
      num_threads,
    })
  }

  /// Returns the number of threads used for inference.
  pub fn num_threads(&self) -> usize {
    self.num_threads
  }

  /// Runs inference with a single input tensor and returns the first output.
  ///
  /// # Arguments
  ///
  /// - `p_input`: The input tensor data as a contiguous slice.
  /// - `p_shape`: The shape of the input tensor (e.g., `[1, 3, 256, 256]`).
  ///
  /// # Returns
  ///
  /// A tuple of (output_shape, output_data).
  pub fn run_single(&self, p_input: &[f32], p_shape: &[usize]) -> Result<(Vec<usize>, Vec<f32>), AiError> {
    self
      .run_outputs(p_input, p_shape, Some(1))?
      .into_iter()
      .next()
      .ok_or_else(|| AiError::inference_failed("The ONNX model returned no outputs"))
  }

  /// Runs inference with a single input tensor and returns every output in model order.
  ///
  /// This is useful for models, such as instance-segmentation networks, whose outputs jointly describe a prediction.
  pub fn run_multiple(&self, p_input: &[f32], p_shape: &[usize]) -> Result<Vec<(Vec<usize>, Vec<f32>)>, AiError> {
    self.run_outputs(p_input, p_shape, None)
  }

  fn run_outputs(
    &self, p_input: &[f32], p_shape: &[usize], p_limit: Option<usize>,
  ) -> Result<Vec<(Vec<usize>, Vec<f32>)>, AiError> {
    use ort::value::TensorRef;

    let input_value = TensorRef::from_array_view((p_shape, p_input))
      .map_err(|e| AiError::inference_failed(format!("Failed to create input tensor: {}", e)))?;

    let mut session =
      self.session.lock().map_err(|e| AiError::inference_failed(format!("Session lock poisoned: {}", e)))?;

    let outputs = session
      .run(ort::inputs![input_value])
      .map_err(|e| AiError::inference_failed(format!("Inference failed: {}", e)))?;

    let mut tensors = Vec::with_capacity(p_limit.unwrap_or(outputs.len()));
    for (_, output) in outputs.iter().take(p_limit.unwrap_or(outputs.len())) {
      let (out_shape, out_view) = output
        .try_extract_tensor::<f32>()
        .map_err(|e| AiError::inference_failed(format!("Failed to extract output tensor: {}", e)))?;
      tensors.push((out_shape.iter().map(|&dimension| dimension as usize).collect(), out_view.to_vec()));
    }
    Ok(tensors)
  }

  /// Runs inference with any number of named input tensors and returns the first `p_limit` outputs in model order
  /// (all of them when `p_limit` is `None`).
  ///
  /// - `p_inputs`: Each input as its name in the model, its shape and its values.
  pub fn run_named(
    &self, p_inputs: &[(&str, &[usize], &[f32])], p_limit: Option<usize>,
  ) -> Result<Vec<(Vec<usize>, Vec<f32>)>, AiError> {
    use ort::session::SessionInputValue;
    use ort::value::TensorRef;
    use std::borrow::Cow;

    let mut inputs: Vec<(Cow<str>, SessionInputValue)> = Vec::with_capacity(p_inputs.len());
    for (name, shape, data) in p_inputs {
      let value = TensorRef::from_array_view((*shape, *data))
        .map_err(|e| AiError::inference_failed(format!("Failed to create input tensor `{name}`: {}", e)))?;
      inputs.push((Cow::Borrowed(*name), value.into()));
    }

    let mut session =
      self.session.lock().map_err(|e| AiError::inference_failed(format!("Session lock poisoned: {}", e)))?;
    let outputs = session.run(inputs).map_err(|e| AiError::inference_failed(format!("Inference failed: {}", e)))?;

    let count = p_limit.unwrap_or(outputs.len());
    let mut tensors = Vec::with_capacity(count);
    for (_, output) in outputs.iter().take(count) {
      let (out_shape, out_view) = output
        .try_extract_tensor::<f32>()
        .map_err(|e| AiError::inference_failed(format!("Failed to extract output tensor: {}", e)))?;
      tensors.push((out_shape.iter().map(|&dimension| dimension as usize).collect(), out_view.to_vec()));
    }
    Ok(tensors)
  }

  /// Runs inference with any number of named input tensors of any supported type, and returns every output with its name, in model
  /// order. It is what a model described by its manifest's `inputs` is run with: the inputs can mix numbers and whole-number
  /// pixels, and a result can be either.
  ///
  /// - `p_inputs`: Each input as its name in the model and its tensor.
  pub fn run_tensors(&self, p_inputs: &[(&str, &AnyTensor)]) -> Result<Vec<(String, AnyTensor)>, AiError> {
    use ort::session::SessionInputValue;
    use ort::value::TensorRef;
    use std::borrow::Cow;

    let mut inputs: Vec<(Cow<str>, SessionInputValue)> = Vec::with_capacity(p_inputs.len());
    for (name, tensor) in p_inputs {
      let failed = |e: ort::Error| AiError::inference_failed(format!("Failed to create input tensor `{name}`: {e}"));
      let value: SessionInputValue = match &tensor.data {
        TensorData::F32(data) => TensorRef::from_array_view((tensor.shape.as_slice(), data.as_slice())).map_err(failed)?.into(),
        TensorData::U8(data) => TensorRef::from_array_view((tensor.shape.as_slice(), data.as_slice())).map_err(failed)?.into(),
        TensorData::I64(data) => TensorRef::from_array_view((tensor.shape.as_slice(), data.as_slice())).map_err(failed)?.into(),
      };
      inputs.push((Cow::Borrowed(*name), value));
    }

    let mut session =
      self.session.lock().map_err(|e| AiError::inference_failed(format!("Session lock poisoned: {}", e)))?;
    let outputs = session.run(inputs).map_err(|e| AiError::inference_failed(format!("Inference failed: {}", e)))?;

    let mut tensors = Vec::with_capacity(outputs.len());
    for (name, output) in outputs.iter() {
      let tensor = if let Ok((shape, data)) = output.try_extract_tensor::<f32>() {
        AnyTensor { shape: shape.iter().map(|&dimension| dimension as usize).collect(), data: TensorData::F32(data.to_vec()) }
      } else if let Ok((shape, data)) = output.try_extract_tensor::<u8>() {
        AnyTensor { shape: shape.iter().map(|&dimension| dimension as usize).collect(), data: TensorData::U8(data.to_vec()) }
      } else if let Ok((shape, data)) = output.try_extract_tensor::<i64>() {
        AnyTensor { shape: shape.iter().map(|&dimension| dimension as usize).collect(), data: TensorData::I64(data.to_vec()) }
      } else {
        return Err(AiError::inference_failed(format!("The output `{name}` is not a float, byte or whole-number tensor")));
      };
      tensors.push((name.to_string(), tensor));
    }
    Ok(tensors)
  }

  /// Runs inference with an image input and a control vector.
  ///
  /// Used for models that take both image data and control parameters.
  ///
  /// # Arguments
  ///
  /// - `p_image`: The image tensor data as a contiguous slice.
  /// - `p_image_shape`: The shape of the image tensor (e.g., `[1, 3, 256, 256]`).
  /// - `p_control`: The control vector data as a contiguous slice.
  /// - `p_control_shape`: The shape of the control tensor (e.g., `[1, 3]`).
  ///
  /// # Returns
  ///
  /// A tuple of (output_shape, output_data).
  pub fn run_with_control(
    &self, p_image: &[f32], p_image_shape: &[usize], p_control: &[f32], p_control_shape: &[usize],
  ) -> Result<(Vec<usize>, Vec<f32>), AiError> {
    use ort::value::TensorRef;

    let image_value = TensorRef::from_array_view((p_image_shape, p_image))
      .map_err(|e| AiError::inference_failed(format!("Failed to create image tensor: {}", e)))?;

    let control_value = TensorRef::from_array_view((p_control_shape, p_control))
      .map_err(|e| AiError::inference_failed(format!("Failed to create control tensor: {}", e)))?;

    let mut session =
      self.session.lock().map_err(|e| AiError::inference_failed(format!("Session lock poisoned: {}", e)))?;

    let outputs = session
      .run(ort::inputs![image_value, control_value])
      .map_err(|e| AiError::inference_failed(format!("Inference failed: {}", e)))?;

    // Get first output using index
    let output = &outputs[0];

    let (out_shape, out_view) = output
      .try_extract_tensor::<f32>()
      .map_err(|e| AiError::inference_failed(format!("Failed to extract output tensor: {}", e)))?;

    let out_shape_vec: Vec<usize> = out_shape.iter().map(|&d| d as usize).collect();
    let out_data: Vec<f32> = out_view.iter().copied().collect();

    Ok((out_shape_vec, out_data))
  }
}

#[cfg(test)]
mod config_tests {
  use super::*;

  /// The process-wide defaults are shared by every test, so the tests that change them take turns.
  static DEFAULTS_LOCK: Mutex<()> = Mutex::new(());

  #[test]
  fn a_config_follows_the_process_wide_defaults_unless_it_says_otherwise() {
    let _turn = DEFAULTS_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    assert_eq!(OnnxConfig::default().num_threads, None, "every core until an application chooses");
    assert_eq!(OnnxConfig::default().intra_op_spinning, None, "ONNX Runtime's own choice until an application chooses");

    OnnxConfig::set_default_threads(Some(3));
    OnnxConfig::set_default_spinning(Some(false));
    let config = OnnxConfig::new();
    assert_eq!((config.num_threads, config.intra_op_spinning), (Some(3), Some(false)));
    let own = OnnxConfig::new().with_threads(7).with_intra_op_spinning(true);
    assert_eq!((own.num_threads, own.intra_op_spinning), (Some(7), Some(true)), "its own choice wins");

    OnnxConfig::set_default_threads(None);
    OnnxConfig::set_default_spinning(None);
    assert_eq!(OnnxConfig::default().num_threads, None);
    assert_eq!(OnnxConfig::default().intra_op_spinning, None);
  }
}
