import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createIcon } from './createIcon'

const monoPath = [{ d: 'M2 2h20v20H2z' }]

const multiPaths = [
  { d: 'M2 2h10v10H2z', fill: '#ff0000' },
  { d: 'M12 12h10v10H12z', fill: '#0000ff' },
]

describe('createIcon', () => {
  it('renders a 24x24 currentColor SVG with default props', () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', monoPath)
    const wrapper = mount(Icon)
    const svg = wrapper.find('svg')
    expect(svg.attributes('viewBox')).toBe('0 0 24 24')
    expect(svg.attributes('width')).toBe('24')
    expect(svg.attributes('height')).toBe('24')
    expect(svg.attributes('fill')).toBe('currentColor')
  })

  it('resizes via the size prop', () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', monoPath)
    const wrapper = mount(Icon, { props: { size: 32 } })
    const svg = wrapper.find('svg')
    expect(svg.attributes('width')).toBe('32')
    expect(svg.attributes('height')).toBe('32')
  })

  it('passes a class attr through to the root svg, not a wrapper', () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', monoPath)
    const wrapper = mount(Icon, { attrs: { class: 'text-red-500' } })
    expect(wrapper.element.tagName.toLowerCase()).toBe('svg')
    expect(wrapper.find('svg').classes()).toContain('text-red-500')
  })

  it('passes a style attr through to the root svg', () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', monoPath)
    const wrapper = mount(Icon, { attrs: { style: 'opacity: 0.5;' } })
    expect(wrapper.find('svg').attributes('style')).toContain('opacity: 0.5')
  })

  it('passes an event listener through to the root svg', async () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', monoPath)
    const onClick = vi.fn()
    const wrapper = mount(Icon, { attrs: { onClick } })
    await wrapper.find('svg').trigger('click')
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('preserves explicit per-path fill, never overridden by the color prop', () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', multiPaths)
    const wrapper = mount(Icon, { props: { color: 'green' } })
    const paths = wrapper.findAll('path')
    expect(paths[0]?.attributes('fill')).toBe('#ff0000')
    expect(paths[1]?.attributes('fill')).toBe('#0000ff')
  })

  it('preserves explicit per-path stroke, never overridden by the color prop', () => {
    const strokePaths = [
      { d: 'M2 2h10v10H2z', fill: 'none', stroke: '#ff0000' },
      { d: 'M12 12h10v10H12z', fill: 'none', stroke: '#0000ff' },
    ]
    const Icon = createIcon('TestIcon', '0 0 24 24', strokePaths)
    const wrapper = mount(Icon, { props: { color: 'green' } })
    const paths = wrapper.findAll('path')
    expect(paths[0]?.attributes('stroke')).toBe('#ff0000')
    expect(paths[1]?.attributes('stroke')).toBe('#0000ff')
  })

  it('mono paths carry no fill attribute of their own (inherit the root fill)', () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', monoPath)
    const wrapper = mount(Icon)
    expect(wrapper.find('path').attributes('fill')).toBeUndefined()
    expect(wrapper.find('svg').attributes('fill')).toBe('currentColor')
  })

  it('has no side effects at import time', async () => {
    const logSpy = vi.spyOn(console, 'log')
    vi.resetModules()
    await import('./createIcon')
    expect(logSpy).not.toHaveBeenCalled()
    logSpy.mockRestore()
  })

  it('two instances of the same createIcon() result do not interfere with each other', () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', monoPath)
    const wrapperA = mount(Icon, { props: { size: 16 } })
    const wrapperB = mount(Icon, { props: { size: 48 } })
    expect(wrapperA.find('svg').attributes('width')).toBe('16')
    expect(wrapperB.find('svg').attributes('width')).toBe('48')
  })

  it('throws on an empty paths array', () => {
    expect(() => createIcon('TestIcon', '0 0 24 24', [])).toThrow(/paths must not be empty/)
  })

  it('throws on an empty viewBox', () => {
    expect(() => createIcon('TestIcon', '', monoPath)).toThrow(/viewBox must be a non-empty string/)
  })

  it('treats an empty-string path fill as absent, not as a color', () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', [{ d: 'M2 2h20v20H2z', fill: '' }])
    const wrapper = mount(Icon)
    expect(wrapper.find('path').attributes('fill')).toBeUndefined()
  })

  it('a stray viewBox/fill attr cannot override the icon\'s own computed values', () => {
    const Icon = createIcon('TestIcon', '0 0 24 24', monoPath)
    const wrapper = mount(Icon, { attrs: { viewBox: '0 0 999 999', fill: 'purple' } })
    const svg = wrapper.find('svg')
    expect(svg.attributes('viewBox')).toBe('0 0 24 24')
    expect(svg.attributes('fill')).toBe('currentColor')
  })

  it('two different createIcon() calls produce fully independent components', () => {
    const IconA = createIcon('IconA', '0 0 24 24', [{ d: 'M0 0h1v1H0z' }])
    const IconB = createIcon('IconB', '0 0 32 32', [{ d: 'M0 0h2v2H0z' }])
    const wrapperA = mount(IconA)
    const wrapperB = mount(IconB)
    expect(wrapperA.find('svg').attributes('viewBox')).toBe('0 0 24 24')
    expect(wrapperB.find('svg').attributes('viewBox')).toBe('0 0 32 32')
  })
})
