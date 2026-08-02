import { defineComponent, h } from 'vue'

export interface IconPath {
  d: string
  fill?: string
  stroke?: string
}

/**
 * Builds one Vue render-function component per icon. Pure factory: no module-level
 * state, no side effects — each call returns a fully independent component (AD-2).
 *
 * Color strategy: `fill` is set on the root <svg>, not on individual mono paths.
 * A <path> with no fill/stroke of its own (colorMode: 'mono', per stage 1) inherits
 * the root's fill — SVG fill is CSS-inheritable. A path that DOES carry an explicit
 * fill/stroke (colorMode: 'multi') keeps it, overriding the inherited value, because
 * an attribute set directly on an element always wins over inheritance.
 */
export function createIcon(name: string, viewBox: string, paths: IconPath[]) {
  if (!viewBox) {
    throw new Error(`createIcon("${name}"): viewBox must be a non-empty string`)
  }
  if (paths.length === 0) {
    throw new Error(`createIcon("${name}"): paths must not be empty`)
  }

  return defineComponent({
    name,
    inheritAttrs: false,
    props: {
      size: {
        type: [Number, String],
        default: 24,
      },
      color: {
        type: String,
        default: 'currentColor',
      },
      // Only relevant for stroke-based icons (FR-5). No current icon uses stroke —
      // verified against all 22 real RailFont sources (Story 1.2) — so this is
      // forward-looking API surface, not exercised by any real icon today.
      strokeWidth: {
        type: [Number, String],
        default: undefined,
      },
    },
    render() {
      return h(
        'svg',
        {
          // $attrs first: a consumer-provided class/style/listener passes through,
          // but can't silently clobber the icon's own geometry/color below.
          ...this.$attrs,
          viewBox,
          width: this.size,
          height: this.size,
          fill: this.color,
          ...(this.strokeWidth !== undefined ? { 'stroke-width': this.strokeWidth } : {}),
        },
        paths.map((path, index) =>
          h('path', {
            key: index,
            d: path.d,
            // Falsy (including '') is treated the same as absent — an empty string
            // is not a meaningful color and must not defeat fill inheritance.
            ...(path.fill ? { fill: path.fill } : {}),
            ...(path.stroke ? { stroke: path.stroke } : {}),
          }),
        ),
      )
    },
  })
}
