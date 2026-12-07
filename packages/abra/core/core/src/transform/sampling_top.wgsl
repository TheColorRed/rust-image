// The texture the samplers in sampling.wgsl read is the one at binding 3. The shader that uses this declares the bindings 0 and 1 itself.

// The pixel at `at` as its four values, 0 to 255, or transparent past the edges.
fn texel(at: vec2<i32>, dims: vec2<i32>) -> vec4<f32> {
  if (at.x < 0 || at.y < 0 || at.x >= dims.x || at.y >= dims.y) {
    return vec4<f32>(0.0);
  }
  return round(textureLoad(top_tex, at, 0) * 255.0);
}
