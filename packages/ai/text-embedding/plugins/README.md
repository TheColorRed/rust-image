# Text embedding plugins

Each folder here is a runtime plugin (see `packages/react-native/alakazam/src/plugins`) that adds an AI model with the `text-embedding`
capability: it turns a text into an embedding, what the text means as numbers, so texts can be compared by meaning. The model has a `.yml`
manifest beside it with `decoder: embedding` (see `abra_ai_core`'s `text` module), and its `tokenizer.json` beside that.

## bge-small-en-v1.5 (`ai-bge-small-en`)

`bge_small_en_v1_5.onnx` is [`BAAI/bge-small-en-v1.5`](https://huggingface.co/BAAI/bge-small-en-v1.5) (BAAI, 2023), English, 384
numbers per text. The file is the int8 quantized ONNX export from
[`Xenova/bge-small-en-v1.5`](https://huggingface.co/Xenova/bge-small-en-v1.5)
(`https://huggingface.co/Xenova/bge-small-en-v1.5/resolve/main/onnx/model_quantized.onnx`), and `tokenizer.json` is from the same place.

**License: MIT.** 34 MB.

Inputs and outputs: `input_ids`, `attention_mask` and `token_type_ids` (`int64`, `[batch, tokens]`), and `last_hidden_state` (`float32`,
`[batch, tokens, 384]`). The embedding is the first token's row (`pooling: cls`), made one long, as BAAI uses it.

SHA-256: `6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4` (the `.onnx`),
`d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66` (`tokenizer.json`).
