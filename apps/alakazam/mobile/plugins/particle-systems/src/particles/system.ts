import { SpriteBatch, TrailBatch, sprites, type SpritesLike } from '@abra/core/sprites';
import { release } from '@alakazam/sdk';
import type { MadeSystem } from './definition';

/**
 * The particles of a made system `progress` (0 to 1) of the way through its life, as sprites for the library to draw: a `Sprites` effect, which is an
 * effect like any other, so it can be applied to a picture or set as a live effect on a layer, which the engine draws on its own thread each time it
 * composes. The library works out every particle in one call (`Ensemble.evaluate`) and gives them as tables, which go to the sprite renderer as they are,
 * so nothing is worked out here for each particle. The caller lets the effect go with `release`.
 */
export const particleSprites = (made: MadeSystem, progress: number): SpritesLike => {
  const natives: object[] = [];
  const keep = <T extends object>(native: T): T => {
    natives.push(native);
    return native;
  };
  // A system that makes particles over time is drawn at a time in seconds, and `progress` is how far through its duration that is.
  const frame = made.ensemble.evaluate(made.duration > 0 ? progress * made.duration : progress);
  let drawn: SpritesLike = keep(sprites());
  for (const run of frame.histories) {
    keep(run.points);
    // The streak is as wide as the particle is across, which the library reads off the `size` of each place.
    const batch = keep(keep(new TrailBatch()).withBlend(made.blend));
    drawn = keep(drawn.addTrails(run.points, keep(batch.withHardness(made.groups[run.tag]?.trailHardness ?? 0.5))));
  }
  for (const run of frame.poses) {
    keep(run.poses);
    const group = made.groups[run.tag];
    let batch = keep(keep(keep(new SpriteBatch()).withBlend(made.blend)).withHardness(group?.hardness ?? 0));
    if (group) batch = keep(keep(batch.withFrames(group.frames[0], group.frames[1])).withPictureColor(group.pictureColor));
    if (group?.texture) batch = keep(batch.withTexture(group.texture));
    drawn = keep(drawn.addSprites(run.poses, batch));
  }
  const result = drawn;
  release(...natives.filter(native => native !== result));
  return result;
};
