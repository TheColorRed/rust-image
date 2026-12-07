// Writes one color to every pixel. The color is the four channels, 0 to 255, in the uniform. The input is only there for its size.
struct Params {
  r: u32,
  g: u32,
  b: u32,
  a: u32,
}

@group(0) @binding(0) var input_tex: texture_2d<f32>;
@group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> params: Params;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dims = textureDimensions(input_tex);
  if (gid.x >= dims.x || gid.y >= dims.y) {
    return;
  }
  let color = vec4<f32>(f32(params.r), f32(params.g), f32(params.b), f32(params.a)) / 255.0;
  textureStore(output_tex, vec2<i32>(gid.xy), color);
}
