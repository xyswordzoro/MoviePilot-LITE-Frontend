// 构建后生成 dist/version.txt，供后端与前端版本一致性检查使用
import { readFileSync, writeFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'))
const version = `v${pkg.version}`
writeFileSync(new URL('../dist/version.txt', import.meta.url), `${version}\n`, 'utf-8')
console.log(`[build] dist/version.txt -> ${version}`)
