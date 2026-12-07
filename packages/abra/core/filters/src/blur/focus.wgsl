@group(0) @binding(0) var input_tex: texture_2d<f32>;
@group(0) @binding(1) var output_tex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(3) var areas_tex: texture_2d<f32>;
@group(0) @binding(4) var base_tex: texture_2d<f32>;

// `mode` 0 mixes a blurred image into the original, 1 blurs across and 2 blurs down. `radius` is the full blur in photo pixels.
// `gray` is how much color is taken away outside the areas.
struct Params { shape: u32, count: u32, mode: u32, radius: u32, gray: f32, pad0: u32, pad1: u32, pad2: u32 }
@group(0) @binding(2) var<uniform> params: Params;

struct Window { origin: vec2<f32>, scale: f32, scale_y: f32, full: vec2<f32>, pad2: vec2<f32> }
@group(0) @binding(5) var<uniform> window: Window;

// One number of an area: the four bytes of a texel are an f32.
fn value(column: i32, area: i32) -> f32 {
  let bytes = vec4<u32>(round(textureLoad(areas_tex, vec2<i32>(column, area), 0) * 255.0));
  return bitcast<f32>(bytes.x | (bytes.y << 8u) | (bytes.z << 16u) | (bytes.w << 24u));
}

// Blur strength an area gives the photo pixel at `at`: the same steps as `FocusGeometry::weight`.
fn weight(area: i32, at: vec2<f32>) -> f32 {
  let unit = max(min(window.full.x, window.full.y) / 2.0, 1.0);
  let d = (at - vec2<f32>(value(0, area), value(1, area)) * window.full) / unit;
  let radius = value(2, area);
  let rotation = value(6, area);
  let local = vec2<f32>(d.x * cos(rotation) + d.y * sin(rotation), -d.x * sin(rotation) + d.y * cos(rotation));
  let a = abs(vec2<f32>(local.x, local.y / (1.0 - value(5, area) * 0.95)));
  var distance = length(a);
  switch params.shape {
    case 1u: { distance = max(a.x, a.y); }
    case 2u: { distance = a.x + a.y; }
    case 3u: { distance = abs(local.y); }
    case 4u: { distance = abs(local.x); }
    default: {}
  }
  let inner = radius * value(3, area);
  if (distance <= inner) { return 0.0; }
  if (distance >= radius) { return 1.0; }
  let t = (distance - inner) / (radius - inner);
  return pow(t, log(0.5) / log(clamp(value(4, area), 0.01, 0.99)));
}

// How much of the blur lands on the photo pixel at `at`: the same steps as `FocusBlur::amount`.
fn grayed(color: vec4<f32>, fade: f32) -> vec4<f32> {
  let gray = dot(color.rgb, vec3<f32>(0.299, 0.587, 0.114));
  return vec4<f32>(mix(color.rgb, vec3<f32>(gray), fade * params.gray), color.a);
}

// The first number is how far outside the areas the pixel is, the second how much of the blur lands on it.
fn amount_at(at: vec2<f32>) -> vec2<f32> {
  let unit = max(min(window.full.x, window.full.y) / 2.0, 1.0);
  var fade = 1.0;
  var strengths = 0.0;
  var shares = 0.0;
  for (var area = 0; area < i32(params.count); area++) {
    fade = min(fade, weight(area, at));
    let d = (at - vec2<f32>(value(0, area), value(1, area)) * window.full) / unit;
    let share = 1.0 / (dot(d, d) + 0.0001);
    strengths += share * value(7, area);
    shares += share;
  }
  if (shares > 0.0) { return vec2<f32>(fade, fade * strengths / shares); }
  return vec2<f32>(fade);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dims = vec2<i32>(textureDimensions(input_tex));
  let pos = vec2<i32>(gid.xy);
  if (pos.x >= dims.x || pos.y >= dims.y) { return; }
  let at = window.origin + (vec2<f32>(pos) + 0.5) * vec2<f32>(window.scale, window.scale_y);
  let found = amount_at(at);
  let amount = found.y;
  // Color is taken away once, by the last pass: blurring down, or mixing.
  let fade = select(found.x, 0.0, params.mode == 1u);

  if (params.mode != 0u) {
    // The radius in pixels of this picture, which may show the photo smaller or larger.
    let radius = amount * f32(params.radius) / window.scale;
    if (radius < 0.01) {
      textureStore(output_tex, pos, grayed(textureLoad(input_tex, pos, 0), fade));
      return;
    }
    let direction = select(vec2<i32>(1, 0), vec2<i32>(0, 1), params.mode == 2u);
    let sigma = max(radius / 2.0, 0.001);
    let reach = i32(ceil(radius));
    var sums = vec4<f32>(0.0);
    var total = 0.0;
    for (var offset = -reach; offset <= reach; offset++) {
      let cover = clamp(radius - f32(abs(offset)) + 1.0, 0.0, 1.0);
      let share = cover * exp(-f32(offset * offset) / (2.0 * sigma * sigma));
      sums += share * textureLoad(input_tex, clamp(pos + direction * offset, vec2<i32>(0), dims - 1), 0);
      total += share;
    }
    textureStore(output_tex, pos, grayed(sums / total, fade));
    return;
  }

  // `input_tex` is the blur result and `base_tex` is the unblurred image.
  textureStore(output_tex, pos, grayed(mix(textureLoad(base_tex, pos, 0), textureLoad(input_tex, pos, 0), amount), fade));
}
