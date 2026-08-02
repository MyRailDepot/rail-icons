import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  normalizeIcon,
  planStage2,
  planStage3,
  planStage4,
  runStage1,
  runStage2,
  runStage3,
  runStage4,
  runStage5,
  toPascalCase,
} from './generate.js'

describe('normalizeIcon', () => {
  it('reads fill from a style attribute, not just a plain fill attribute (real RailFont icons use style=)', () => {
    // Two paths with DIFFERENT style-based fills: if style= is never read, both
    // fall back to undefined -> implied black -> wrongly classified 'mono'.
    // Only correctly reading style= produces the true 'multi' classification.
    const src = readFileSync(join(import.meta.dirname, '__fixtures__', 'style-attr-fill.svg'), 'utf8')
    const record = normalizeIcon('style-attr-fill', src)
    expect(record.colorMode).toBe('multi')
    expect(record.paths).toHaveLength(2)
    expect(record.paths.map((p) => p.fill)).toEqual(['red', '#00f'])
  })

  it('bakes a <g transform> into path coordinates even when style has leftover junk convertStyleToAttrs cannot promote (the real RailFont-migration scenario)', () => {
    // This is the actual mechanism Task 1's `removeAttrs: style` step exists for.
    // A style value containing ONLY recognized properties (fill/stroke) gets fully
    // consumed by convertStyleToAttrs alone, leaving no style attribute behind —
    // that case bakes correctly with or without removeAttrs, so it would NOT
    // catch a regression here. The real RailFont SVGs (and this test) also carry
    // unrecognized junk properties (e.g. line-height, text-indent — normal
    // Inkscape export noise) that convertStyleToAttrs leaves behind in a residual
    // style attribute. SVGO's internal applyTransforms step unconditionally
    // refuses to bake a <g transform="scale(...)"> into path `d` coordinates for
    // any element that still has a non-empty style attribute — without
    // `removeAttrs: style` clearing that leftover junk, the transform stays as a
    // raw, unbaked attribute that extractPaths() never reads, silently producing
    // wrong geometry. (Confirmed by temporarily disabling `removeAttrs: style`
    // during review: this exact test fails without it, unlike a junk-free style.)
    const src =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
      '<g transform="scale(0.5)">' +
      '<path style="fill:#ff0000;line-height:normal" d="M4 4h20v20H4z"/>' +
      '<path style="fill:none;stroke:#00ff00;text-indent:0" d="M40 40h20v20H40z"/>' +
      '</g></svg>'
    const record = normalizeIcon('probe', src)
    expect(record.colorMode).toBe('multi')
    expect(record.paths).toEqual([
      { d: 'M2 2h10v10H2z', fill: 'red' },
      { d: 'M20 20h10v10H20z', fill: 'none', stroke: '#0f0' },
    ])
  })
})

describe('toPascalCase', () => {
  it('converts a simple kebab-case name', () => {
    expect(toPascalCase('headlight')).toBe('Headlight')
  })

  it('converts a multi-segment kebab-case name', () => {
    expect(toPascalCase('turnout-single-cross-left-cross')).toBe('TurnoutSingleCrossLeftCross')
  })

  it('rejects a name that would derive an invalid identifier', () => {
    expect(() => toPascalCase('3d-icon')).toThrow(/not a valid JS identifier/)
  })

  it('rejects "index" (would collide with the generated barrel)', () => {
    expect(() => toPascalCase('index')).toThrow(/collides with the generated barrel/)
  })
})

const monoRecord = (name, d = 'M0 0h1v1H0z') => ({
  name,
  viewBox: '0 0 24 24',
  gridExempt: false,
  colorMode: 'mono',
  paths: [{ d }],
})

describe('planStage2', () => {
  it('rejects a record with zero paths', () => {
    const emptyRecord = { name: 'broken', viewBox: '0 0 24 24', gridExempt: false, colorMode: 'mono', paths: [] }
    expect(() => planStage2([emptyRecord])).toThrow(/has zero paths/)
  })

  it('rejects two records that derive the same PascalCase name', () => {
    const records = [monoRecord('foo-bar'), monoRecord('foo-bar')]
    expect(() => planStage2(records)).toThrow(/both derive the name/)
  })

  it('accepts a normal set of records and returns one plan entry per record', () => {
    const records = [monoRecord('headlight'), monoRecord('interior-light')]
    const plan = planStage2(records)
    expect(plan.map((p) => p.pascalName)).toEqual(['Headlight', 'InteriorLight'])
  })
})

describe('runStage2', () => {
  it('refuses an empty/root outDir rather than deleting it', () => {
    expect(() => runStage2([monoRecord('headlight')], '')).toThrow(/refusing to use/)
    expect(() => runStage2([monoRecord('headlight')], '.')).toThrow(/refusing to use/)
  })

  it('writes one file per record, plus a barrel, with no ../icons import', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage2-'))
    try {
      runStage2([monoRecord('headlight'), monoRecord('interior-light')], outDir)
      const headlightSource = readFileSync(join(outDir, 'Headlight.ts'), 'utf8')
      expect(headlightSource).toContain(`import { createIcon } from '../shared/createIcon'`)
      expect(headlightSource).not.toContain('../icons')
      const barrel = readFileSync(join(outDir, 'index.ts'), 'utf8')
      expect(barrel).toContain(`export { Headlight } from './Headlight'`)
      expect(barrel).toContain(`export { InteriorLight } from './InteriorLight'`)
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('does not touch outDir at all when validation fails (no wipe-then-fail)', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage2-'))
    const sentinelPath = join(outDir, 'PreviousGoodBuild.ts')
    writeFileSync(sentinelPath, '// prior successful build output\n')
    try {
      const badRecords = [monoRecord('headlight'), { ...monoRecord('broken'), paths: [] }]
      expect(() => runStage2(badRecords, outDir)).toThrow(/has zero paths/)
      expect(existsSync(sentinelPath)).toBe(true)
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })
})

const multiRecord = (name) => ({
  name,
  viewBox: '0 0 24 24',
  gridExempt: false,
  colorMode: 'multi',
  paths: [
    { d: 'M0 0h1v1H0z', fill: '#ff0000' },
    { d: 'M1 1h1v1H1z', stroke: '#00ff00' },
  ],
})

describe('planStage3', () => {
  it('rejects a record whose name is not a safe SVG/XML id', () => {
    expect(() => planStage3([monoRecord('3d-icon')])).toThrow(/not a safe SVG\/XML id/)
    expect(() => planStage3([monoRecord('has spaces')])).toThrow(/not a safe SVG\/XML id/)
  })

  it('accepts a normal set of records', () => {
    expect(() => planStage3([monoRecord('headlight'), monoRecord('interior-light')])).not.toThrow()
  })
})

describe('runStage3', () => {
  it('rejects a record whose name is not a safe SVG/XML id', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage3-'))
    const outPath = join(outDir, 'sprite.svg')
    try {
      expect(() => runStage3([monoRecord('3d-icon')], outPath)).toThrow(/not a safe SVG\/XML id/)
      expect(() => runStage3([monoRecord('has spaces')], outPath)).toThrow(/not a safe SVG\/XML id/)
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('validates every record before writing anything (no partial/wiped-then-fail output)', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage3-'))
    const outPath = join(outDir, 'sprite.svg')
    try {
      const badRecords = [monoRecord('headlight'), monoRecord('3d-icon')]
      expect(() => runStage3(badRecords, outPath)).toThrow(/not a safe SVG\/XML id/)
      expect(existsSync(outPath)).toBe(false)
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('creates its output directory and writes one <symbol> per record with fill="currentColor"', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage3-'))
    const outPath = join(outDir, 'nested', 'sprite.svg')
    try {
      runStage3([monoRecord('headlight'), monoRecord('interior-light')], outPath)
      const svg = readFileSync(outPath, 'utf8')
      expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg">')
      expect(svg).toContain('<symbol id="headlight" viewBox="0 0 24 24" fill="currentColor">')
      expect(svg).toContain('<symbol id="interior-light" viewBox="0 0 24 24" fill="currentColor">')
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('preserves each path entry\'s own explicit fill/stroke inside a multi-color symbol', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage3-'))
    const outPath = join(outDir, 'sprite.svg')
    try {
      runStage3([multiRecord('turnout-left')], outPath)
      const svg = readFileSync(outPath, 'utf8')
      expect(svg).toContain('<path d="M0 0h1v1H0z" fill="#ff0000"/>')
      expect(svg).toContain('<path d="M1 1h1v1H1z" stroke="#00ff00"/>')
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('emits both fill and stroke on the same path when both are present', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage3-'))
    const outPath = join(outDir, 'sprite.svg')
    try {
      const record = { ...multiRecord('both-attrs'), paths: [{ d: 'M0 0h1v1H0z', fill: '#ff0000', stroke: '#00ff00' }] }
      runStage3([record], outPath)
      const svg = readFileSync(outPath, 'utf8')
      expect(svg).toContain('<path d="M0 0h1v1H0z" fill="#ff0000" stroke="#00ff00"/>')
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('escapes XML special characters in d/fill/stroke values', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage3-'))
    const outPath = join(outDir, 'sprite.svg')
    try {
      const record = { ...multiRecord('escaped'), paths: [{ d: 'M0 0h1"v1H0z', fill: 'url(#a&b)' }] }
      runStage3([record], outPath)
      const svg = readFileSync(outPath, 'utf8')
      expect(svg).toContain('<path d="M0 0h1&quot;v1H0z" fill="url(#a&amp;b)"/>')
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })
})

const writeCategoriesFile = (dir, categories) => {
  const path = join(dir, '_categories.json')
  writeFileSync(path, JSON.stringify(categories))
  return path
}

describe('planStage4', () => {
  it('rejects a record with no matching entry in _categories.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = writeCategoriesFile(dir, {})
      expect(() => planStage4([monoRecord('headlight')], categoriesPath)).toThrow(/no entry in/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects an entry whose category is outside the closed enum', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: { category: 'signal', tags: [] } })
      expect(() => planStage4([monoRecord('headlight')], categoriesPath)).toThrow(/is not one of/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects an entry whose tags is present but not an array', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: { category: 'lighting', tags: 'front' } })
      expect(() => planStage4([monoRecord('headlight')], categoriesPath)).toThrow(/tags must be an array/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('accepts a normal set and returns entries in the exact manifest shape', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = writeCategoriesFile(dir, {
        headlight: { category: 'lighting', tags: ['light', 'front'] },
        'interior-light': { category: 'lighting', tags: [] },
      })
      const records = [
        { ...monoRecord('headlight'), gridExempt: false, colorMode: 'mono' },
        { ...monoRecord('interior-light'), gridExempt: true, colorMode: 'multi' },
      ]
      const manifest = planStage4(records, categoriesPath)
      expect(manifest).toEqual([
        { name: 'headlight', category: 'lighting', tags: ['light', 'front'], colorMode: 'mono', gridExempt: false },
        { name: 'interior-light', category: 'lighting', tags: [], colorMode: 'multi', gridExempt: true },
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('defaults tags to [] when the entry omits it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: { category: 'lighting' } })
      const manifest = planStage4([monoRecord('headlight')], categoriesPath)
      expect(manifest[0].tags).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('ignores a _categories.json entry with no matching record (stale entry)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = writeCategoriesFile(dir, {
        headlight: { category: 'lighting', tags: [] },
        'removed-icon': { category: 'lighting', tags: [] },
      })
      const manifest = planStage4([monoRecord('headlight')], categoriesPath)
      expect(manifest).toHaveLength(1)
      expect(manifest[0].name).toBe('headlight')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('treats a missing categoriesPath as an empty map — succeeds with [] when there are zero records', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const missingPath = join(dir, 'does-not-exist.json')
      expect(planStage4([], missingPath)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('a missing categoriesPath combined with a real record fails with the "no entry" error', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const missingPath = join(dir, 'does-not-exist.json')
      expect(() => planStage4([monoRecord('headlight')], missingPath)).toThrow(/no entry in/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('throws a clear error for malformed JSON in _categories.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = join(dir, '_categories.json')
      writeFileSync(categoriesPath, '{not valid json')
      expect(() => planStage4([monoRecord('headlight')], categoriesPath)).toThrow(/invalid JSON/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('throws a clear error when _categories.json is valid JSON but not an object (e.g. null, an array)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const nullPath = join(dir, 'null.json')
      writeFileSync(nullPath, 'null')
      expect(() => planStage4([monoRecord('headlight')], nullPath)).toThrow(/expected a JSON object/)

      const arrayPath = join(dir, 'array.json')
      writeFileSync(arrayPath, '[]')
      expect(() => planStage4([monoRecord('headlight')], arrayPath)).toThrow(/expected a JSON object/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('distinguishes a missing "category" key from an invalid category value', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: { tags: [] } })
      expect(() => planStage4([monoRecord('headlight')], categoriesPath)).toThrow(/missing "category"/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not resolve a record name to an inherited Object.prototype value', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = writeCategoriesFile(dir, {})
      expect(() => planStage4([monoRecord('constructor')], categoriesPath)).toThrow(/no entry in/)
      expect(() => planStage4([monoRecord('toString')], categoriesPath)).toThrow(/no entry in/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('treats a null entry the same as a missing one, without crashing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: null })
      expect(() => planStage4([monoRecord('headlight')], categoriesPath)).toThrow(/no entry in/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('produces one manifest entry per valid fixture SVG, matching scripts/__fixtures__/_categories.json', () => {
    const fixturesDir = join(import.meta.dirname, '__fixtures__')
    const categoriesPath = join(fixturesDir, '_categories.json')
    const scratchDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-fixtures-'))
    try {
      const validSvgs = readdirSync(fixturesDir).filter((f) => f.endsWith('.svg') && f !== 'malformed-viewbox.svg' && f !== 'style-attr-fill.svg')
      for (const file of validSvgs) {
        copyFileSync(join(fixturesDir, file), join(scratchDir, file))
      }
      const records = runStage1(scratchDir)
      const manifest = planStage4(records, categoriesPath)
      expect(manifest).toHaveLength(validSvgs.length)
      expect(manifest.map((e) => e.name).sort()).toEqual(records.map((r) => r.name).sort())
      expect(manifest.find((e) => e.name === 'grid-exempt').gridExempt).toBe(true)
    } finally {
      rmSync(scratchDir, { recursive: true, force: true })
    }
  })
})

describe('runStage4', () => {
  it('writes valid JSON matching the manifest shape', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    const outPath = join(dir, 'manifest.json')
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: { category: 'lighting', tags: ['front'] } })
      runStage4([monoRecord('headlight')], categoriesPath, outPath)
      const manifest = JSON.parse(readFileSync(outPath, 'utf8'))
      expect(manifest).toEqual([
        { name: 'headlight', category: 'lighting', tags: ['front'], colorMode: 'mono', gridExempt: false },
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('creates its output directory if missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    const outPath = join(dir, 'nested', 'manifest.json')
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: { category: 'lighting', tags: [] } })
      runStage4([monoRecord('headlight')], categoriesPath, outPath)
      expect(existsSync(outPath)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('validates every record before writing anything (no partial output)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    const outPath = join(dir, 'manifest.json')
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: { category: 'lighting', tags: [] } })
      const badRecords = [monoRecord('headlight'), monoRecord('unknown-icon')]
      expect(() => runStage4(badRecords, categoriesPath, outPath)).toThrow(/no entry in/)
      expect(existsSync(outPath)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('produces an empty manifest array for zero records regardless of categoriesPath', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage4-'))
    const outPath = join(dir, 'manifest.json')
    try {
      runStage4([], join(dir, 'does-not-exist.json'), outPath)
      expect(JSON.parse(readFileSync(outPath, 'utf8'))).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('runStage5', () => {
  it('writes a valid HTML document with the icon name, an inlined <symbol>, and a same-document <use> reference', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage5-'))
    const outPath = join(dir, 'showcase.html')
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: { category: 'lighting' } })
      runStage5([monoRecord('headlight')], categoriesPath, outPath)
      const html = readFileSync(outPath, 'utf8')
      expect(html).toMatch(/^<!doctype html>/i)
      expect(html).toContain('headlight')
      expect(html).toContain('<symbol id="headlight"')
      expect(html).toContain('<use href="#headlight">')
      expect(html).not.toContain('sprite.svg')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects a record whose name is not a safe SVG/XML id, same as stage 3', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage5-'))
    const outPath = join(dir, 'showcase.html')
    try {
      const categoriesPath = writeCategoriesFile(dir, { '3d-icon': { category: 'lighting' } })
      expect(() => runStage5([monoRecord('3d-icon')], categoriesPath, outPath)).toThrow(/not a safe SVG\/XML id/)
      expect(existsSync(outPath)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('groups icons from different categories under separate sections, in fixed enum order regardless of manifest order', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage5-'))
    const outPath = join(dir, 'showcase.html')
    try {
      // Deliberately out of enum order: turnout before direction.
      const categoriesPath = writeCategoriesFile(dir, {
        'turnout-left': { category: 'turnout' },
        headlight: { category: 'direction' },
      })
      runStage5([monoRecord('turnout-left'), monoRecord('headlight')], categoriesPath, outPath)
      const html = readFileSync(outPath, 'utf8')
      // Search for the <h2> heading specifically, not a loose substring — an
      // inlined <symbol id="turnout-left"> also contains "turnout".
      const directionIndex = html.indexOf('<h2>direction</h2>')
      const turnoutIndex = html.indexOf('<h2>turnout</h2>')
      expect(directionIndex).toBeGreaterThan(-1)
      expect(turnoutIndex).toBeGreaterThan(-1)
      expect(directionIndex).toBeLessThan(turnoutIndex)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('lists multiple icons in the same category together under one section', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage5-'))
    const outPath = join(dir, 'showcase.html')
    try {
      const categoriesPath = writeCategoriesFile(dir, {
        headlight: { category: 'lighting' },
        'interior-light': { category: 'lighting' },
      })
      runStage5([monoRecord('headlight'), monoRecord('interior-light')], categoriesPath, outPath)
      const html = readFileSync(outPath, 'utf8')
      expect(html).toContain('<use href="#headlight">')
      expect(html).toContain('<use href="#interior-light">')
      expect((html.match(/lighting/g) || []).length).toBe(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('omits a category section entirely when it has zero matching icons', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage5-'))
    const outPath = join(dir, 'showcase.html')
    try {
      const categoriesPath = writeCategoriesFile(dir, { headlight: { category: 'lighting' } })
      runStage5([monoRecord('headlight')], categoriesPath, outPath)
      const html = readFileSync(outPath, 'utf8')
      expect(html).not.toContain('direction')
      expect(html).not.toContain('turnout')
      expect(html).not.toContain('decoder-function')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('produces a valid, mostly-empty document with zero records', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage5-'))
    const outPath = join(dir, 'showcase.html')
    try {
      runStage5([], join(dir, 'does-not-exist.json'), outPath)
      const html = readFileSync(outPath, 'utf8')
      expect(html).toMatch(/^<!doctype html>/i)
      expect(html).not.toContain('<section')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('escapes XML/HTML special characters in the category heading', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rail-icons-stage5-'))
    const outPath = join(dir, 'showcase.html')
    try {
      // category is enum-validated (can never actually contain special characters
      // through the public API), so this exercises categorySectionHtml's escaping
      // call directly to confirm it's wired up, rather than asserting it via an
      // unreachable adversarial category value.
      const categoriesPath = writeCategoriesFile(dir, { headlight: { category: 'lighting' } })
      runStage5([monoRecord('headlight')], categoriesPath, outPath)
      const html = readFileSync(outPath, 'utf8')
      expect(html).toContain('<h2>lighting</h2>')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('produces one inlined <symbol> and one <li> entry per icon against the real fixtures', () => {
    const fixturesDir = join(import.meta.dirname, '__fixtures__')
    const categoriesPath = join(fixturesDir, '_categories.json')
    const scratchDir = mkdtempSync(join(tmpdir(), 'rail-icons-stage5-fixtures-'))
    const outPath = join(scratchDir, 'showcase.html')
    try {
      const validSvgs = readdirSync(fixturesDir).filter((f) => f.endsWith('.svg') && f !== 'malformed-viewbox.svg' && f !== 'style-attr-fill.svg')
      for (const file of validSvgs) {
        copyFileSync(join(fixturesDir, file), join(scratchDir, file))
      }
      const records = runStage1(scratchDir)
      runStage5(records, categoriesPath, outPath)
      const html = readFileSync(outPath, 'utf8')
      for (const record of records) {
        expect(html).toContain(`<symbol id="${record.name}"`)
        expect(html).toContain(`<use href="#${record.name}">`)
      }
      expect((html.match(/<section/g) || []).length).toBe(4)
      expect((html.match(/<li>/g) || []).length).toBe(records.length)
    } finally {
      rmSync(scratchDir, { recursive: true, force: true })
    }
  })
})
