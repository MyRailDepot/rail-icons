# @myraildepot/rail-icons

A modern, tree-shakeable Vue 3 icon library for model-railway iconography — direction, turnout, and DCC decoder-function icons (headlights, sound, doors, pantographs, and more). Every icon ships two ways: as a Vue component, and as a framework-agnostic SVG sprite. Ships with TypeScript declarations. ESM only (no CommonJS/`require`).

## Installation

```sh
npm install @myraildepot/rail-icons
```

Requires `vue@^3.5.0` as a peer dependency and Node `>=24`.

## Using a Vue component

Every icon is exported by its PascalCase name (52 icons today — see [Finding an icon](#finding-an-icon) below).

```vue
<script setup>
import { Headlight } from '@myraildepot/rail-icons'
</script>

<template>
  <Headlight size="32" color="#0066cc" />
</template>
```

Works the same way with the Options API (`components: { Headlight }`) if you're not using `<script setup>`.

Each component accepts:

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `size` | `number \| string` | `24` | Sets both `width` and `height` on the root `<svg>`. |
| `color` | `string` | `'currentColor'` | Sets `fill` on the root `<svg>`. Icons with their own fixed multi-color paths keep those colors regardless of this prop. |
| `strokeWidth` | `number \| string` | *(unset)* | Only emitted as `stroke-width` if you pass it. |

`class`, `style`, `aria-*`, and event listeners (`@click`, etc.) all pass through to the root `<svg>` as well — they can't override the icon's own geometry/color, but everything else works as you'd expect from any Vue component.

### Finding an icon

Every generated component name is exported from the package root, so TypeScript users get autocomplete for the full list. If you're working in this repo, `npm run generate` also produces `build/showcase.html` — every icon, grouped and labeled, for browsing.

## Using the sprite

Every icon is also available as a `<symbol>` in a single sprite file, for use outside Vue (or inside Vue via `<use>`, if you prefer):

```html
<svg width="24" height="24">
  <!-- "sprite.svg" below is a placeholder — point it at wherever YOUR build
       serves the file described underneath this snippet, not this literal path -->
  <use href="sprite.svg#headlight"></use>
</svg>
```

`@myraildepot/rail-icons/sprite.svg` resolves to the package's `dist/sprite.svg`. Getting it in front of that `<use href>` is your own build's job — copy it into your app's static/public assets (or however your bundler handles static asset imports) and point `href` at wherever it ends up being served from.

Note: browsers block fetching an *external* SVG file referenced via `<use href="...">` when the page is opened directly from disk (`file://`) — this is a Chrome/Safari security restriction, not specific to this package. Serve the page (a dev server, static hosting, anything over `http(s)://`) rather than double-clicking an HTML file to see the icons render.

## Contributing

Dev setup: Node `>=24`, pnpm. `pnpm install`, then `pnpm generate` (builds `src/generated/`, the sprite, and the showcase from `src/icons/`) and `pnpm test`.

Content rules:

- Icons must be original creations — no tracing or adapting existing icon sets.
- Source SVG filenames are kebab-case (e.g. `turnout-left-left.svg`).
- Scope is railway/DCC iconography only, not a general-purpose icon set.

## License

MIT © My Rail Depot — see [LICENSE](./LICENSE).
