// The weight of `Mask::from_color_range`, written to every channel. Keep it the same as the CPU version in mask.rs.
struct Params {
  hue: f32,
  hue_range: f32,
  min_saturation: f32,
  min_value: f32,
  feather: f32,
  unused_0: f32,
  unused_1: f32,
  unused_2: f32,
}

@group(0) @binding(0) var input_tex: texture_2d<f32>;
@group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var<uniform> params: Params;

// Keeps a pixel that is exactly on a limit on the same side as the CPU, whose rounding differs.
const SLACK: f32 = 0.0001;

fn at_most(value: f32, limit: f32) -> f32 {
  if (value <= limit + SLACK) {
    return 1.0;
  }
  if (limit * params.feather > 0.0) {
    return max(1.0 - (value - limit) / (limit * params.feather), 0.0);
  }
  return 0.0;
}

fn at_least(value: f32, limit: f32) -> f32 {
  if (value >= limit - SLACK) {
    return 1.0;
  }
  if (limit * params.feather > 0.0) {
    return max(1.0 - (limit - value) / (limit * params.feather), 0.0);
  }
  return 0.0;
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dims = textureDimensions(input_tex);
  if (gid.x >= dims.x || gid.y >= dims.y) {
    return;
  }
  let at = vec2<i32>(i32(gid.x), i32(gid.y));
  let p = textureLoad(input_tex, at, 0).rgb;
  let maximum = max(p.r, max(p.g, p.b));
  let delta = maximum - min(p.r, min(p.g, p.b));
  var hue = 0.0;
  var saturation = 0.0;
  if (delta > 0.0) {
    if (maximum == p.r) {
      hue = (p.g - p.b) / delta + select(0.0, 6.0, p.g < p.b);
    } else if (maximum == p.g) {
      hue = (p.b - p.r) / delta + 2.0;
    } else {
      hue = (p.r - p.g) / delta + 4.0;
    }
    hue *= 60.0;
    saturation = delta / maximum;
  }
  var distance = abs(hue - params.hue);
  distance = min(distance, 360.0 - distance);
  let weight = at_most(distance, params.hue_range) * at_least(saturation, params.min_saturation) * at_least(maximum, params.min_value);
  textureStore(output_tex, at, vec4<f32>(clamp(weight, 0.0, 1.0)));
}
