# Where the model comes from

## MI-GAN

`migan_pipeline_v2.onnx` is MI-GAN (Picsart AI Research, ICCV 2023), exported as a pipeline by
[`andraniksargsyan/migan`](https://github.com/andraniksargsyan/migan) and mirrored, unchanged, at
[`CardAnvilModels/MI-GAN-ONNX`](https://huggingface.co/CardAnvilModels/MI-GAN-ONNX)
(`https://huggingface.co/CardAnvilModels/MI-GAN-ONNX/resolve/main/migan_pipeline_v2.onnx`).

**License: MIT.** 28 MB.

Inputs and outputs, read from the file: `image` (`uint8`, `[batch, 3, height, width]`, RGB), `mask` (`uint8`,
`[batch, 1, height, width]`, `0` on the part to fill: checked by the crate's tests) and `result` (`uint8`,
`[batch, 3, height, width]`). The pipeline crops around the masked area, fills it at 512 x 512 and pastes the result back, so the
output is the size of the input. [`migan_pipeline_v2.yml`](migan_pipeline_v2.yml) is its manifest.

SHA-256: `6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b`
