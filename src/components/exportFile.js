// Hand a text file to the user: the share sheet where the browser offers one (phones),
// otherwise a plain download. Call it straight from a click handler, with no earlier
// await, or the browser refuses to share.

function downloadFile(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Revoking at once can cancel the download in Safari; give it time to start.
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export async function shareOrDownload(name, text, env = { navigator: globalThis.navigator, download: downloadFile }) {
  const { navigator: nav, download } = env
  const file = new File([text], name, { type: 'application/json' })
  const data = { files: [file], title: name }
  if (nav && nav.canShare && nav.canShare(data)) {
    try {
      await nav.share(data)
      return 'shared'
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled'
    }
  }
  download(name, text)
  return 'downloaded'
}
