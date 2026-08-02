import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/generated/index.ts'],
  // Browser/bundler target: this is a Vue component library, not a Node.js
  // package. Without this, tsdown defaults to platform: 'node', which flips
  // its fixedExtension default and emits dist/index.mjs + dist/index.d.mts —
  // mismatching package.json's declared dist/index.js + dist/index.d.ts.
  platform: 'browser',
  format: ['esm'],
  dts: true,
  sourcemap: true,
  clean: true,
  // publint runs as a separate `build` script step (after copy-sprite.js), not
  // here — tsdown's own inline `publint: true` validates dist/ *before*
  // copy-sprite.js has run, so it always errors on the not-yet-copied
  // dist/sprite.svg and the build script's `&&` chain never reaches the copy
  // step at all. Validating after copy-sprite.js still catches the same
  // main/module/types/exports mismatches, just once dist/ is actually complete.
})
