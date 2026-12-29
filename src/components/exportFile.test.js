import { test, expect } from 'bun:test'
import { shareOrDownload } from './exportFile.js'

function setup(nav) {
  const downloads = []
  const env = { navigator: nav, download: (name, text) => downloads.push([name, text]) }
  return { env, downloads }
}
const reject = name => () => Promise.reject(Object.assign(new Error(name), { name }))

test('shares a JSON file when the browser can', async () => {
  const shared = []
  const { env, downloads } = setup({ canShare: () => true, share: async d => { shared.push(d) } })
  expect(await shareOrDownload('a.json', '{}', env)).toBe('shared')
  expect(downloads).toEqual([])
  expect(shared[0].files[0].name).toBe('a.json')
  expect(shared[0].files[0].type.startsWith('application/json')).toBe(true)
})

test('downloads when there is no canShare or it says no', async () => {
  for (const nav of [{}, { canShare: () => false, share: async () => {} }]) {
    const { env, downloads } = setup(nav)
    expect(await shareOrDownload('a.json', '{}', env)).toBe('downloaded')
    expect(downloads).toEqual([['a.json', '{}']])
  }
})

test('a dismissed share sheet is cancelled, not downloaded', async () => {
  const { env, downloads } = setup({ canShare: () => true, share: reject('AbortError') })
  expect(await shareOrDownload('a.json', '{}', env)).toBe('cancelled')
  expect(downloads).toEqual([])
})

test('a refused share falls back to download', async () => {
  const { env, downloads } = setup({ canShare: () => true, share: reject('NotAllowedError') })
  expect(await shareOrDownload('a.json', '{}', env)).toBe('downloaded')
  expect(downloads).toEqual([['a.json', '{}']])
})
