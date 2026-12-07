// The texture the samplers in sampling.wgsl read is the shader's input, at binding 0, and the shader writes binding 1.

@group(0) @binding(0) var input_tex: texture_2d<f32>;
@group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;

// The pixel at `at` as its four values, 0 to 255, or transparent past the edges.
fn texel(at: vec2<i32>, dims: vec2<i32>) -> vec4<f32> {
  if (at.x < 0 || at.y < 0 || at.x >= dims.x || at.y >= dims.y) {
    return vec4<f32>(0.0);
  }
  return round(textureLoad(input_tex, at, 0) * 255.0);
}
