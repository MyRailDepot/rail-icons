import { copyFileSync, mkdirSync } from 'node:fs'

mkdirSync('dist', { recursive: true })
copyFileSync('build/sprite.svg', 'dist/sprite.svg')
