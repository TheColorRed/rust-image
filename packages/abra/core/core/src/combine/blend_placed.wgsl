// Blends the texture at binding 3 over the input, scaled and turned about a point, in one pass. This file is joined after
// `blend_modes.wgsl`, `sampling_top.wgsl` and `sampling.wgsl`, which hold `composite`, every mode and the samplers (reading the top).
//
// A pixel of the photo `p` (its center, in photo pixels) reads the top at the spot `row_x . (p, 1)`, `row_y . (p, 1)` (the spot with the first
// pixel's center at 0), which is what the scale and the turn put there. Where the top does not reach, the input is left as it is, and at its
// edges the sampler fades it out, so a turned picture has smooth edges. `params.kernel` is 0 nearest, 1 bilinear, 2 bicubic, 3 lanczos.
struct Params {
  opacity: f32,
  mode: u32,
  kernel: u32,
  // How many pixels of the top lie under one pixel of the photo, along each side: more than 1 for a top that is shrunk.
  stretch: f32,
  row_x: vec4<f32>,
  row_y: vec4<f32>,
  // When `flat_ink.w` is not 0 the top is read as a flat shape: the color `flat_ink.xyz`, with the top's alpha, except that an alpha above
  // `flat_ink.w - 1` is fully opaque (a shadow's shape, as in blend.wgsl). 0 reads the top as it is.
  flat_ink: vec4<u32>,
}

@group(0) @binding(0) var input_tex: texture_2d<f32>;
@group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> params: Params;
@group(0) @binding(3) var top_tex: texture_2d<f32>;
// Where this image sits in the photo it is a view of: pixel `p` is the photo's pixel `origin + (p + 0.5) * scale`. See blend.wgsl.
struct Window {
  origin: vec2<f32>,
  scale: f32,
  pad: f32,
  full: vec2<f32>,
  pad2: vec2<f32>,
}
@group(0) @binding(5) var<uniform> window: Window;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dims = textureDimensions(input_tex);
  if (gid.x >= dims.x || gid.y >= dims.y) {
    return;
  }
  let pos = vec2<i32>(i32(gid.x), i32(gid.y));
  let dst = round(textureLoad(input_tex, pos, 0) * 255.0);
  let photo = window.origin + (vec2<f32>(pos) + 0.5) * window.scale;
  let spot = vec2<f32>(
    params.row_x.x * photo.x + params.row_x.y * photo.y + params.row_x.z,
    params.row_y.x * photo.x + params.row_y.y * photo.y + params.row_y.z,
  );
  let top_dims = vec2<i32>(textureDimensions(top_tex));
  // Further past the edges than any sampler reaches, nothing of the top shows.
  let reach = max(4.0, params.stretch * window.scale);
  if (spot.x < -reach || spot.y < -reach || spot.x > f32(top_dims.x) + reach || spot.y > f32(top_dims.y) + reach) {
    textureStore(output_tex, pos, dst / 255.0);
    return;
  }
  let below = floor(spot);
  var src = vec4<f32>(0.0);
  if (params.kernel == 0u) {
    src = texel(vec2<i32>(floor(spot + vec2<f32>(0.5))), top_dims);
  } else if (params.stretch * window.scale > 2.0) {
    // The top is shrunk to less than half (or the photo is viewed from that far out), and the samplers read a fixed handful of pixels and would
    // skip the ones between. The mean of what lies under this pixel is taken instead, from a grid of up to 16 by 16 spots.
    let width = params.stretch * window.scale;
    let count = min(i32(ceil(width)), 16);
    var sum = vec4<f32>(0.0);
    for (var y = 0; y < count; y = y + 1) {
      for (var x = 0; x < count; x = x + 1) {
        let at = spot + (vec2<f32>(f32(x) + 0.5, f32(y) + 0.5) / f32(count) - 0.5) * width;
        sum = sum + premultiplied(vec2<i32>(floor(at + 0.5)), top_dims);
      }
    }
    src = unpremultiply(sum / f32(count * count));
  } else {
    src = sample_kernel(vec2<i32>(below), spot - below, params.kernel, top_dims);
  }
  if (src.a <= 0.0) {
    textureStore(output_tex, pos, dst / 255.0);
    return;
  }
  if (params.flat_ink.w != 0u) {
    var alpha = u32(src.a);
    if (alpha > params.flat_ink.w - 1u) {
      alpha = 255u;
    }
    src = vec4<f32>(f32(params.flat_ink.x), f32(params.flat_ink.y), f32(params.flat_ink.z), f32(alpha));
  }
  textureStore(output_tex, pos, composite(dst, src, params.opacity, params.mode) / 255.0);
}
