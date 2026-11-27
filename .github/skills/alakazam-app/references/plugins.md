## Alakazam Plugins Are Not Abra Plugins

The plugins on this page are the application's plugins: folders with a `plugin.yml` under `apps/alakazam/{desktop,mobile}/plugins/*`, written in TypeScript and loaded by the app at runtime. They are not the Rust crates in `packages/abra/plugins/*` (`collage`, `word-cloud`, `lighting`, `particle-system`). Those are **Abra plugins**: library add-ons for CLI-type tools, compiled in, with no `plugin.yml`, and not exported through uniffi. See the `abra-library` skill.

So an Alakazam plugin uses only `@alakazam/sdk` and the core bindings (`@abra/core/*`), and composes core operations itself when it needs behavior an Abra plugin has. It never depends on an Abra plugin crate.

## Alakazam Plugins

Alakazam plugins extend the functionality of the Alakazam platform. They allow developers to add new features, integrate with external services, and customize the behavior of the application. Each plugin typically consists of a set of components, configurations, and scripts that the Alakazam runtime can load and execute.

### Alakazam Team Plugins

Plugins maintained by the Alakazam team are located at `apps/alakazam/{desktop,mobile}/plugins/*`. These plugins are officially supported and regularly updated by the Alakazam team to ensure compatibility and stability within the platform.

### Migrating Plugins

When converting a plugin from a built-in feature to a plugin feature:

1. Make sure `@alakazam/sdk` is generic and not tightly coupled to any specific plugin.
2. Move all the logic to the plugin needs into the plugin itself, ensuring that the plugin is self-contained and does not rely on built-in features. It should use the `@alakazam/sdk` to interact with the application, or `@abra/core/*` to interact with the image processing core.
