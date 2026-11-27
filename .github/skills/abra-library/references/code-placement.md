# Sections

The library is organized into several sections that perform different types of image processing and effects. They each have functions that ....

## Adjustments

Adjustments modify the global color and tonal properties of an image, such as brightness, contrast, and saturation.

## Filters

Filters alters the spatial structure, texture, or appearance of an image, such as applying blur, sharpening, or artistic effects.

## Tools

Tools reuse adjustments and filters so that they don't create redundant computations, such as applying a series of adjustments or filters in a single operation like adjusting the brightness, contrast, and saturation together.

## Plugins

There are two kinds, and they are not the same. **Alakazam plugins** (this section) are the application's plugins. **Abra plugins** (`packages/abra/plugins/*`, below) are Rust add-ons for CLI-type tools.

Alakazam plugins are added at runtime, not compiled in: a plugin is a folder with a `plugin.yml` (see `packages/react-native/alakazam/src/plugins`), and an app gains it by adding the folder, with no rebuild and no change to the app's code. It can add AI models (described entirely by their manifests), pipelines (lists of library operations) and TypeScript scripts, each with the capabilities it provides, and a feature asks for a capability and offers whatever plugins give it. Code a plugin needs in order to run belongs in the host (the AI runtime, the app's JavaScript engine), written once for every plugin, and never in the app for one plugin.

Abra plugins are Rust crates in `packages/abra/plugins/*` (`collage`, `word-cloud`, `lighting`, `particle-system`). They are library add-ons for CLI-type tools that call them from plain Rust, not plugins of the app. They are not loaded at runtime, they have no `plugin.yml`, and they are **not exported through uniffi**: the bindings expose Abra's core crates only, so an Alakazam plugin composes core operations itself and does not call an Abra plugin. Do not implement a trait to make something an Alakazam plugin; describe it in a `plugin.yml`.
