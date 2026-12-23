// Runs the built app on a Mac and checks that a closed window comes back from
// the Window menu and the Dock with its page intact, and that Quit still quits.
//   npm run build && npx electron scripts/check-mac-window.cjs
const { app, BrowserWindow, Menu } = require('electron')
const fail = (msg) => { console.error(`FAILED: ${msg}`); app.exit(1) }
const timeout = setTimeout(() => fail('timed out'), 60000)
const wait = async (what, test) => {
  for (let i = 0; i < 100; i++) {
    if (test()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(what)
}

require('../dist-electron/main.cjs')

app.whenReady().then(async () => {
  await wait('the window did not open', () => BrowserWindow.getAllWindows()[0]?.isVisible())
  const win = BrowserWindow.getAllWindows()[0]
  if (win.webContents.isLoading()) await new Promise((r) => win.webContents.once('did-finish-load', r))
  await win.webContents.executeJavaScript('window.__stillHere = true')

  const reopen = {
    'the Window menu': () => Menu.getApplicationMenu().getMenuItemById('show-main-window').click(),
    'the Dock': () => app.emit('activate'),
  }
  for (const [name, show] of Object.entries(reopen)) {
    win.close()
    await wait('closing did not hide the window', () => !win.isDestroyed() && !win.isVisible())
    show()
    await wait(`${name} did not bring the window back`, () => win.isVisible())
    if (!(await win.webContents.executeJavaScript('window.__stillHere === true'))) throw new Error(`${name} reloaded the page`)
    console.log(`ok: ${name} reopens the window`)
  }

  win.close()
  await wait('closing did not hide the window', () => !win.isVisible())
  app.on('will-quit', () => { clearTimeout(timeout); console.log('ok: Quit still quits') })
  app.quit()
}).catch((e) => fail(e.message))
