/** Xây URL cho các trang renderer: dùng Vite dev server khi phát triển, app:// khi chạy bản build. */
export function rendererUrl(page: 'index.html' | 'lock.html' | 'scanner.html', query = ''): string {
  const devServer = process.env.ELECTRON_RENDERER_URL
  if (devServer) {
    return `${devServer.replace(/\/+$/, '')}/${page}${query}`
  }
  return `app://bundle/${page}${query}`
}

export function isDevServer(): boolean {
  return Boolean(process.env.ELECTRON_RENDERER_URL)
}
