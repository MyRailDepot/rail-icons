import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { optimize } from 'svgo'

const STANDARD_VIEWBOX = '0 0 24 24'
const STANDARD_VIEWBOX_NUMS = [0, 0, 24, 24]

/**
 * Extracts the viewBox attribute from the root <svg> tag of a source string.
 * Returns null when the attribute is absent (absent is a valid, standard state).
 */
function extractViewBox(svgSource) {
  const match = svgSource.match(/<svg\b[^>]*\bviewBox\s*=\s*["']([^"']*)["']/i)
  return match ? match[1].trim() : null
}

/** Splits a viewBox string on whitespace and/or commas (both are spec-legal separators). */
function parseViewBoxNumbers(viewBox) {
  return viewBox
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number)
}

/** A viewBox is valid iff it is exactly 4 numbers with a positive width and height. */
function isValidViewBox(viewBox) {
  const nums = parseViewBoxNumbers(viewBox)
  if (nums.length !== 4) return false
  if (nums.some((n) => Number.isNaN(n))) return false
  const [, , width, height] = nums
  return width > 0 && height > 0
}

/** Numeric comparison so whitespace/separator formatting never affects the standard-grid decision. */
function isStandardViewBox(viewBox) {
  const nums = parseViewBoxNumbers(viewBox)
  return nums.length === 4 && nums.every((n, i) => n === STANDARD_VIEWBOX_NUMS[i])
}

/** Extracts d/fill/stroke from every self-closed <path> in an SVGO-optimized SVG string. */
function extractPaths(optimizedSvg) {
  const paths = []
  const pathTagRegex = /<path\b([^>]*)\/>/g
  let match
  while ((match = pathTagRegex.exec(optimizedSvg))) {
    const attrs = match[1]
    const d = attrs.match(/\bd\s*=\s*["']([^"']*)["']/)?.[1]
    if (!d) continue
    const fill = attrs.match(/\bfill\s*=\s*["']([^"']*)["']/)?.[1]
    const stroke = attrs.match(/\bstroke\s*=\s*["']([^"']*)["']/)?.[1]
    paths.push({ d, ...(fill !== undefined ? { fill } : {}), ...(stroke !== undefined ? { stroke } : {}) })
  }
  return paths
}

function normalizeColor(value) {
  return value.trim().toLowerCase()
}

/**
 * The single color that visually represents a path, for mono/multi classification.
 * - An explicit non-'none' fill wins.
 * - Else an explicit non-'none' stroke is used (outline-only paths).
 * - Else, if fill is absent entirely, SVG's implicit default fill (black) applies.
 * - Else (fill="none" and no stroke) the path has no paint at all — excluded (null).
 */
function activeColor(fill, stroke) {
  if (fill !== undefined && normalizeColor(fill) !== 'none') return normalizeColor(fill)
  if (stroke !== undefined && normalizeColor(stroke) !== 'none') return normalizeColor(stroke)
  if (fill === undefined) return '#000000'
  return null
}

function computeColorMode(rawPaths) {
  const distinctColors = new Set(rawPaths.map((p) => activeColor(p.fill, p.stroke)).filter((c) => c !== null))
  return distinctColors.size > 1 ? 'multi' : 'mono'
}

/**
 * Normalizes one icon source into stage 1's canonical record.
 * Throws on a missing <svg> root or a malformed (present-but-invalid) viewBox —
 * callers decide how to surface that as a fail-fast exit (AD-8).
 */
export function normalizeIcon(name, svgSource) {
  if (!/<svg[\s>]/i.test(svgSource)) {
    throw new Error(`icon "${name}": no <svg> root element found`)
  }

  const sourceViewBox = extractViewBox(svgSource)

  if (sourceViewBox !== null && !isValidViewBox(sourceViewBox)) {
    throw new Error(`icon "${name}": malformed viewBox "${sourceViewBox}"`)
  }

  // Absent viewBox is standard (AC3), not malformed — falls through to gridExempt: false below.
  const gridExempt = sourceViewBox !== null && !isStandardViewBox(sourceViewBox)
  const viewBox = gridExempt ? sourceViewBox : STANDARD_VIEWBOX

  const { data: optimizedSvg } = optimize(svgSource, {
    multipass: true,
    plugins: [
      // Promotes recognized presentation properties (fill, stroke, ...) out of
      // a style="..." attribute into real XML attributes, where extractPaths()
      // can see them — source SVGs commonly author color via style= (e.g. every
      // Inkscape export), which extractPaths()'s fill=/stroke= regex otherwise
      // never sees at all.
      'convertStyleToAttrs',
      {
        name: 'preset-default',
        params: {
          overrides: {
            // circle/ellipse are NOT flattened by preset-default unless this is set explicitly.
            convertShapeToPath: { convertArcs: true },
          },
        },
      },
      // A leftover style="..." attribute (irrelevant properties convertStyleToAttrs
      // didn't recognize) blocks SVGO's internal transform-baking step
      // (applyTransforms skips any element with a non-empty style attribute).
      // This runs in the same preset-default pass as applyTransforms, so it
      // can't unblock baking for THAT pass — it only clears the way for the
      // NEXT one. Depends on multipass: true below for that second pass to
      // actually happen; verified this reliably bakes a <g transform="..."> in
      // one multipass call (see generate.test.js's normalizeIcon "bakes a <g
      // transform>" test) but don't set multipass: false without re-verifying.
      { name: 'removeAttrs', params: { attrs: 'style' } },
    ],
  })

  const rawPaths = extractPaths(optimizedSvg)
  const colorMode = computeColorMode(rawPaths)

  const paths = rawPaths.map(({ d, fill, stroke }) =>
    colorMode === 'mono'
      ? { d }
      : { d, ...(fill !== undefined ? { fill } : {}), ...(stroke !== undefined ? { stroke } : {}) },
  )

  return { name, viewBox, gridExempt, colorMode, paths }
}

/**
 * Stage 1: reads every *.svg in iconsDir (deterministic, alphabetical order) and
 * normalizes each into a record. Stops and throws on the first invalid icon —
 * no partial/best-effort results (AD-8). Stays in-memory; nothing is written to disk.
 */
export function runStage1(iconsDir) {
  const files = readdirSync(iconsDir)
    .filter((f) => f.toLowerCase().endsWith('.svg'))
    .sort()

  return files.map((file) => {
    // basename()'s extension arg is case-sensitive; strip case-insensitively ourselves.
    const name = basename(file).replace(/\.svg$/i, '')
    const filePath = join(iconsDir, file)
    const svgSource = readFileSync(filePath, 'utf8')
    try {
      return normalizeIcon(name, svgSource)
    } catch (err) {
      throw new Error(`${err.message} (${filePath})`)
    }
  })
}

const VALID_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/
// "index" would collide with the barrel's own filename (index.ts) on
// case-insensitive filesystems (macOS default) — reserved regardless of case.
const RESERVED_NAMES = new Set(['index'])

/** `headlight` -> `Headlight`, `turnout-single-cross-left-cross` -> `TurnoutSingleCrossLeftCross`. */
export function toPascalCase(kebabName) {
  const pascalName = kebabName
    .split('-')
    .filter(Boolean)
    .map((segment) => segment[0].toUpperCase() + segment.slice(1))
    .join('')

  if (!VALID_IDENTIFIER.test(pascalName)) {
    throw new Error(`icon "${kebabName}": derived name "${pascalName}" is not a valid JS identifier`)
  }
  if (RESERVED_NAMES.has(pascalName.toLowerCase())) {
    throw new Error(`icon "${kebabName}": derived name "${pascalName}" collides with the generated barrel (index.ts)`)
  }

  return pascalName
}

function componentFileSource(pascalName, viewBox, paths) {
  // Hardcodes a one-level-deep relative import: only correct because runStage2
  // is always called with outDir = 'src/generated' (one level under src/).
  return `import { createIcon } from '../shared/createIcon'\n\nexport const ${pascalName} = createIcon('${pascalName}', '${viewBox}', ${JSON.stringify(paths, null, 2)})\n`
}

function barrelSource(pascalNames) {
  return pascalNames.map((name) => `export { ${name} } from './${name}'`).join('\n') + '\n'
}

/**
 * Validates every record and derives its PascalCase name BEFORE any disk write
 * happens — a bad icon (empty paths, name collision) must fail before outDir is
 * touched, never after it's already been wiped (AD-8: fail-fast must not leave
 * outDir worse off than before the run).
 */
export function planStage2(records) {
  const plan = records.map((record) => {
    if (record.paths.length === 0) {
      throw new Error(
        `icon "${record.name}": has zero paths — createIcon() would throw the moment this component is imported`,
      )
    }
    return { record, pascalName: toPascalCase(record.name) }
  })

  const seenBy = new Map()
  for (const { record, pascalName } of plan) {
    const collidingIcon = seenBy.get(pascalName)
    if (collidingIcon) {
      throw new Error(`icons "${collidingIcon}" and "${record.name}" both derive the name "${pascalName}" — rename one`)
    }
    seenBy.set(pascalName, record.name)
  }

  return plan
}

/**
 * Stage 2: for each stage-1 record, writes one PascalCase-named component file
 * under outDir (importing the shared factory only — never src/icons/), plus a
 * fresh barrel index.ts. Cleans outDir first (AD-5) — but only after the full
 * plan validates (see planStage2), so a bad icon never destroys a previously
 * good build.
 */
export function runStage2(records, outDir) {
  if (!outDir || outDir === '.' || outDir === '/') {
    throw new Error(`runStage2: refusing to use "${outDir}" as a deletion target`)
  }

  const plan = planStage2(records)

  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })

  for (const { record, pascalName } of plan) {
    const source = componentFileSource(pascalName, record.viewBox, record.paths)
    writeFileSync(join(outDir, `${pascalName}.ts`), source)
  }

  writeFileSync(join(outDir, 'index.ts'), barrelSource(plan.map((p) => p.pascalName)))
}

const VALID_SVG_ID = /^[A-Za-z][A-Za-z0-9-]*$/

/** Escapes a value for safe interpolation into a double-quoted XML attribute. */
function escapeXmlAttr(value) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function pathAttrs({ d, fill, stroke }) {
  return `<path d="${escapeXmlAttr(d)}"${fill !== undefined ? ` fill="${escapeXmlAttr(fill)}"` : ''}${stroke !== undefined ? ` stroke="${escapeXmlAttr(stroke)}"` : ''}/>`
}

function symbolSource(record) {
  const paths = record.paths.map(pathAttrs).join('')
  return `<symbol id="${record.name}" viewBox="${record.viewBox}" fill="currentColor">${paths}</symbol>`
}

/**
 * Validates every record's name is a safe SVG/XML id BEFORE any stage-3 disk
 * write happens — mirrors planStage2's validate-before-write discipline so a
 * bad icon can never leave build/ wiped-but-not-replaced (AD-8).
 */
export function planStage3(records) {
  for (const record of records) {
    if (!VALID_SVG_ID.test(record.name)) {
      throw new Error(`icon "${record.name}": not a safe SVG/XML id for a <symbol>`)
    }
  }
  return records
}

/**
 * Stage 3: builds build/sprite.svg — one <symbol> per stage-1 record, id = the
 * record's already-unique kebab-case name (AD-7; no PascalCase derivation here,
 * so stage 2's duplicate-name collision risk does not apply). Reuses stage-1
 * data directly (no re-running SVGO) so the sprite and the Vue components render
 * the same icon. Creates its output directory but does not clean build/ itself —
 * that is a one-time step owned by the isMain orchestrator (see below).
 */
export function runStage3(records, outPath) {
  planStage3(records)
  const symbols = records.map(symbolSource).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg">${symbols}</svg>\n`
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, svg)
}

// Iteration order is load-bearing: runStage5 (stage 5) iterates this Set
// directly to fix the showcase's category display order. Keep it in this
// exact sequence — don't alphabetize or otherwise reorder it.
const VALID_CATEGORIES = new Set(['direction', 'lighting', 'turnout', 'decoder-function'])

/** A missing categories file is tolerated as an empty map; a malformed one is not. */
function loadCategories(categoriesPath) {
  let raw
  try {
    raw = readFileSync(categoriesPath, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return {}
    throw new Error(`${categoriesPath}: ${err.message}`)
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    throw new Error(`${categoriesPath}: invalid JSON (${err.message})`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${categoriesPath}: expected a JSON object mapping icon name to { category, tags }`)
  }
  return parsed
}

/**
 * Validates and builds every manifest entry BEFORE any write happens (mirrors
 * planStage2/planStage3's validate-before-write discipline, AD-8). Reads
 * categoriesPath (icon-name -> { category, tags }, AD-13) and merges each
 * stage-1 record with its hand-authored category/tags. colorMode/gridExempt
 * are relayed from the record, never recomputed (AD-1). A categoriesPath key
 * with no matching record (a stale entry) is silently ignored — only records
 * drive the output. A missing categoriesPath is tolerated as an empty map;
 * this only matters when records is also empty, since any real record with no
 * matching entry always fails fast regardless of why the entry is missing.
 */
export function planStage4(records, categoriesPath) {
  const categories = loadCategories(categoriesPath)

  return records.map((record) => {
    // Object.hasOwn (not a bracket-access truthy check) so a record named
    // e.g. "constructor" or "toString" can't accidentally resolve to an
    // inherited Object.prototype value instead of failing "no entry".
    const entry = Object.hasOwn(categories, record.name) ? categories[record.name] : undefined
    if (entry === undefined || entry === null || typeof entry !== 'object') {
      throw new Error(`icon "${record.name}": no entry in ${categoriesPath}`)
    }
    if (entry.category === undefined) {
      throw new Error(`icon "${record.name}": missing "category" in ${categoriesPath}`)
    }
    if (!VALID_CATEGORIES.has(entry.category)) {
      throw new Error(
        `icon "${record.name}": category "${entry.category}" is not one of ${[...VALID_CATEGORIES].join(', ')}`,
      )
    }
    if (entry.tags !== undefined && !Array.isArray(entry.tags)) {
      throw new Error(`icon "${record.name}": tags must be an array`)
    }
    return {
      name: record.name,
      category: entry.category,
      tags: entry.tags ?? [],
      colorMode: record.colorMode,
      gridExempt: record.gridExempt,
    }
  })
}

/**
 * Stage 4: writes manifest.json — one entry per stage-1 record, merging
 * hand-authored category/tags (AD-13) with pipeline-derived colorMode/gridExempt
 * (AD-1). Creates its own output directory; does not clean build/ itself (same
 * one-time-clean-in-isMain rule as stage 3).
 */
export function runStage4(records, categoriesPath, outPath) {
  const manifest = planStage4(records, categoriesPath)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n')
}

function iconEntryHtml({ name }) {
  const safeName = escapeXmlAttr(name)
  return `<li><svg width="24" height="24"><use href="#${safeName}"></use></svg><span>${safeName}</span></li>`
}

function categorySectionHtml(category, entries) {
  const safeCategory = escapeXmlAttr(category)
  return `<section><h2>${safeCategory}</h2><ul>${entries.map(iconEntryHtml).join('')}</ul></section>`
}

/**
 * Stage 5: builds build/showcase.html — every icon grouped by category (fixed
 * enum order from VALID_CATEGORIES, empty categories omitted), each rendered
 * via a same-document <use href="#name"> plus its name. Gets manifest data by
 * calling planStage4 directly (in-memory) rather than reading
 * build/manifest.json off disk — see Dev Notes for why. tags are not rendered
 * — out of scope per AC1-3.
 *
 * Symbols are inlined directly into this document (via the same symbolSource
 * stage 3 uses) rather than referenced externally as `<use href="sprite.svg#
 * name">` against build/sprite.svg. An external same-directory reference is
 * what AD-11 originally described, but Chrome and Safari block the fetch a
 * cross-file <use> needs when the page is opened via file:// (the default way
 * a developer would view a freshly generated static HTML file) — confirmed
 * empirically during this story's code review, not a theoretical concern.
 * Inlining trades a small amount of duplicated markup (the same path data
 * already in build/sprite.svg) for guaranteed rendering regardless of
 * protocol or browser. This only affects build/showcase.html's own internal
 * representation — build/sprite.svg and dist/sprite.svg are unchanged.
 *
 * Calls planStage3(records) itself (unlike stages 2/4, which only need
 * planStage4) because the inlined <symbol id="..."> markup requires the same
 * safe-SVG-id guarantee stage 3 requires — without it, an unsafe name would
 * silently produce broken inline SVG instead of failing loud.
 */
export function runStage5(records, categoriesPath, outPath) {
  planStage3(records)
  const manifest = planStage4(records, categoriesPath)

  const symbols = records.map(symbolSource).join('')

  const sections = [...VALID_CATEGORIES]
    .map((category) => ({ category, entries: manifest.filter((entry) => entry.category === category) }))
    .filter(({ entries }) => entries.length > 0)
    .map(({ category, entries }) => categorySectionHtml(category, entries))
    .join('')

  const html = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>rail-icons showcase</title></head><body><svg style="display:none" xmlns="http://www.w3.org/2000/svg">${symbols}</svg><h1>rail-icons showcase</h1>${sections}</body></html>\n`

  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, html)
}

const isMain = import.meta.url === `file://${process.argv[1]}`
if (isMain) {
  try {
    const records = runStage1('src/icons')
    // Validate every downstream stage's write preconditions up front, before
    // either runStage2 or the build/ wipe runs — a record that would fail
    // stage 3 or 4 must not be able to destroy a previously-good
    // src/generated/ or build/ with nothing to replace it (the same AD-8
    // guarantee planStage2 already gives stage 2; found missing for stage 3
    // in Story 1.5's code review, applied to stage 4 here from the start).
    planStage3(records)
    planStage4(records, 'src/icons/_categories.json')
    runStage2(records, 'src/generated')
    // AD-5: build/ must be cleaned on every generate run, same as src/generated/.
    // Kept out of runStage3/runStage4/runStage5 themselves so no stage
    // silently wipes another's output — one shared clean, owned by the
    // orchestrator.
    rmSync('build', { recursive: true, force: true })
    runStage3(records, 'build/sprite.svg')
    runStage4(records, 'src/icons/_categories.json', 'build/manifest.json')
    runStage5(records, 'src/icons/_categories.json', 'build/showcase.html')
    console.log(
      `Generated ${records.length} icon(s): src/generated/ (Vue components), build/sprite.svg, build/manifest.json, and build/showcase.html.`,
    )
  } catch (err) {
    console.error(`generate: ${err.message}`)
    process.exit(1)
  }
}
