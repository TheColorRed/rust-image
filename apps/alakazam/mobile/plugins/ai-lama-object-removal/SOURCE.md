# Where the model comes from

## LaMa

`lama_fp32.onnx` is big-lama (Samsung AI Center, WACV 2022), exported to ONNX by
[`Carve-Photos/lama`](https://github.com/Carve-Photos/lama) and published at
[`Carve/LaMa-ONNX`](https://huggingface.co/Carve/LaMa-ONNX)
(`https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx`).

**License: Apache-2.0.** **208 MB, so it is not in git** (`.gitignore` leaves it out). Download it into this folder to use the plugin. Without it the
plugin is reported as having a missing file, and the other plugins still work.

Inputs and outputs, read from the file: `image` (`float32`, `[batch, 3, 512, 512]`, RGB from 0 to 1), `mask` (`float32`,
`[batch, 1, 512, 512]`, `1` on the hole) and `output` (`float32`, `[batch, 3, 512, 512]`, from 0 to 255). The size is fixed, so
`ObjectRemoval` cuts a square round the mask, fills it and pastes only the filled part back. [`lama_fp32.yml`](lama_fp32.yml) is its
manifest.

SHA-256: `1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6`
