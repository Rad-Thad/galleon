// An emulator stand-in for the AppImages of the armadaOS fixture root: it
// puts up one fullscreen window, takes the focus and leaves on SIGTERM, which
// with the stub AppImage's exit status is all a launch cycle asks of an
// emulator. CommonJS, since
// Electron loads it as its main script with no build step in between.
const { app, BrowserWindow } = require('electron')

process.on('SIGTERM', () => app.exit(0))
app.whenReady().then(() => {
  const window = new BrowserWindow({ fullscreen: true, backgroundColor: '#000000' })
  window.once('ready-to-show', () => window.focus())
  void window.loadURL('data:text/html,<body style="background:black">')
})
