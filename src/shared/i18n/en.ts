/**
 * Everything RomMix says, in English.
 *
 * The catalogue every other language is typed against: `Catalog` is `typeof en`
 * and `fr.ts`, `de.ts` and `es.ts` are declared as one, so a phrase added here
 * and forgotten there does not compile.
 *
 * Keys are grouped by where they are read rather than by what they say, because
 * that is how they are looked up — someone changing the Downloads screen wants
 * every string on it in one place, not the four verbs it happens to share with
 * the Game screen. A handful of genuinely shared words live under `action.` and
 * `value.` and are used everywhere.
 *
 * `{placeholders}` are substituted at call time. A key ending `_one` / `_other`
 * is a plural set: call sites pass the stem and a `count`, and
 * `Intl.PluralRules` picks the variant — which is why no code anywhere writes
 * `count === 1 ? … : …`.
 *
 * Everything RomMix says is here, including the phrases the emulator
 * descriptors own — those name a key and are resolved by `localize`, because a
 * descriptor is a pure function of an install with no language to hand. That
 * also means one entry serves every frontend that ships the same component.
 */

export const en = {
  // -- shared words ---------------------------------------------------------

  'action.back': 'Back',
  'action.cancel': 'Cancel',
  'action.cancelDownload': 'Cancel download',
  'action.pause': 'Pause',
  'action.resume': 'Resume',
  'action.close': 'Close',
  'action.keep': 'Keep it',
  'action.delete': 'Delete',
  'action.next': 'Next',
  'action.select': 'Select',
  'action.open': 'Open',
  'action.search': 'Search',
  'action.navigate': 'Navigate',
  'action.menu': 'Menu',
  'action.type': 'Type',
  'keyboard.shift': 'Shift',
  'keyboard.space': 'Space',
  'keyboard.delete': 'Delete',
  'keyboard.done': 'Done',
  'keyboard.help': '{a} types the key, {b} deletes, {start} is done.',
  'action.install': 'Install',
  'action.installAll': 'Install all',
  'action.reinstall': 'Reinstall',
  'action.uninstall': 'Uninstall',
  'action.download': 'Download',
  'action.tryAgain': 'Try again',
  'action.trying': 'Trying…',
  'action.checking': 'Checking…',
  'action.installing': 'Installing…',
  'action.starting': 'Starting…',
  'action.expand': 'Expand',
  'action.collapse': 'Collapse',
  'action.moveUp': 'Move up',
  'action.moveDown': 'Move down',
  'action.previousTab': 'Previous tab',
  'action.nextTab': 'Next tab',
  'action.rowActions': 'Row actions',
  'action.openInBrowser': 'Open in a browser',

  'value.on': 'On',
  'value.off': 'Off',
  'value.yes': 'yes',
  'value.no': 'no',
  'value.yesTitle': 'Yes',
  'value.noTitle': 'No',
  'value.auto': 'Auto',
  'value.none': 'None',
  'value.unknown': 'unknown',
  'value.never': 'never',
  'value.notConfigured': 'Not configured',
  'value.progressBytes': '{received} of {total}',
  'value.progressFiles': 'File {done} of {total}',

  /** Only the two keys whose names are words. Tab and Shift+Tab are neither. */
  'key.enter': 'Enter',
  'key.esc': 'Esc',

  // -- app shell ------------------------------------------------------------

  'nav.home': 'Home',
  'nav.library': 'Library',
  'nav.collections': 'Collections',
  'nav.downloads': 'Downloads',
  'nav.emulators': 'Emulators',
  'nav.bios': 'BIOS',
  'nav.settings': 'Settings',

  'app.notConnected': 'Not connected',
  'app.offline': 'Offline',
  'app.offlineNotice': 'Galleon is in offline mode — the RomM server cannot be reached.',
  'app.loading': 'Loading',
  'app.qrCode': 'QR code',
  'app.credit': 'Developed with {heart} by leclercb',
  'app.version': 'v{version} · {channel}',
  'app.buildVersion': 'v{version} · {commit} · {channel}',
  'app.quitTitle': 'Quit Galleon?',
  'app.stay': 'Stay',
  'app.sleep': 'Sleep',
  'app.restartMachine': 'Restart',
  'app.turnOff': 'Turn off',
  'app.quit': 'Quit',
  'app.quitRomMix': 'Quit Galleon',
  'app.backToSteam': 'Back to Steam',
  'app.switchToDesktop': 'Switch to Desktop',
  'app.gettingReady': 'Getting ready',
  'app.gameRunning': 'Game running',
  'app.emulatorHasFocus': 'The emulator has focus. Quit it to come back.',
  'app.emulatorRunning': '{name} is running',
  'app.holdToClose': 'Hold {key} to close it from here.',
  'app.closeEmulator': 'Close the emulator',
  'app.playingOnSteam': 'Playing on Steam',
  'app.steamHasFocus': '{name} is running in Steam. Quit it there, then come back.',
  'app.holdToReturn': 'Hold {key} to come back to Galleon.',
  'app.backToGalleon': 'Back to Galleon',
  'app.notClosing': 'It has not closed. Forcing it loses anything it has not saved.',
  'app.holdToForce': 'Hold {key} again to force it.',
  'app.forceClose': 'Force it to close',
  'app.askingEmulatorToQuit': 'Asking the emulator to quit…',
  'app.cancelLaunch': 'Cancel',
  'app.holdToCancel': 'Hold {key} to cancel.',
  'app.cancellingLaunch': 'Cancelling. A save being written is finished first…',
  'app.closingEmulatorNow': 'Closing it now…',
  'app.couldNotClose': 'It is still running. Galleon has no other way to close it.',

  // -- notifications raised by the shell ------------------------------------

  'toast.updateAvailable': 'Galleon {version} is available',
  'toast.updateAvailableSettings': 'Galleon {version} is available — see Settings',
  'toast.updateReadyRestart': 'Galleon {version} is ready — restart to use it',
  'toast.updateReadyQuit': 'Galleon {version} is ready — quit and start it again',
  'toast.downloadComplete': 'Download complete',
  'toast.downloadPaused': 'Download paused',
  'toast.downloadWaitingForServer': 'Waiting for RomM to come back',
  'toast.downloadResumed': 'Download resumed',
  'toast.downloadRequeued': 'Back in the queue',
  'toast.downloadCancelled': 'Download cancelled',
  'toast.adoptedOne': 'Already on disk — added to your library',
  'toast.adoptedMany_one': '{count} game was already on disk — added to your library',
  'toast.adoptedMany_other': '{count} games were already on disk — added to your library',

  // -- the published demo ---------------------------------------------------
  //
  // The browser build only. Nothing in the application has a visible tab.

  'demo.notAvailable': 'Not available in the web preview',
  'demo.noEmulator': 'There is no emulator in the web preview',
  'demo.noFirmware': 'No such firmware',
  'demo.nothingToReplace': 'This is the web preview, so there is nothing here to replace.',
  'demo.nothingChecked': 'This is the web preview: nothing was actually checked.',
  'demo.connectionClosed': 'The server closed the connection before the file was complete.',
  'demo.variantFaster': 'faster, less accurate',
  'demo.variantDefault': 'Galleon’s choice',
  'demo.title': 'Galleon — demo',
  'demo.description':
    'The Galleon interface, running against the homebrew library from RomM’s public demo. No ' +
    'server and no emulator are involved, and nothing is downloaded.',

  // -- first-run setup ------------------------------------------------------

  'setup.stepOf': 'Step {step} of {total}',
  'setup.interfaceTitle': 'How should Galleon look?',
  'setup.interfaceSubtitle':
    'Its language, its colours and its size. All three can be changed later in Settings.',
  'setup.scaleHint': 'The whole interface, not just the text.',
  'setup.storageTitle': 'Where should downloaded games go?',
  'setup.storageSubtitle':
    'Where every ROM lands. Easier to answer now than with games already on disk.',

  // -- settings rows shared with the wizard ---------------------------------

  'control.scale': 'Scale',
  'storage.label': 'Where downloaded games go',
  'storage.hintShared':
    'One folder for everything. Each emulator has to be pointed at it once. Changing emulator ' +
    'moves nothing, and a game can be downloaded before anything that runs it is installed.',
  'storage.hintPerEmulator':
    "Each emulator's own ROM folder, so games show up in its list when you start it yourself. " +
    'Changing emulator for a platform means downloading its games again.',
  'storage.toEmulatorTitle': "Keep games in each emulator's folder?",
  'storage.toEmulatorBody':
    'Downloads will go to the ROM folder of whichever emulator runs their platform. That is what ' +
    'puts them in its own game list when you start it yourself, and it is what ties them to it:',
  'storage.toEmulatorChange':
    'Changing the emulator for a platform leaves its games in the old one’s folder. Galleon stops ' +
    'counting them as downloaded and offers them again.',
  'storage.toEmulatorMissing':
    'A game cannot be downloaded for a platform with no emulator installed yet.',
  'storage.toEmulatorExisting':
    'Games already in the Galleon folder stay there and are offered again; switch back and they ' +
    'reappear.',
  'storage.toEmulatorKeep': 'Keep one folder',
  'storage.toEmulatorConfirm': "Use each emulator's folder",
  'storage.toSharedTitle': 'Keep every game in one folder?',
  'storage.toSharedBody':
    "Downloads will go to Galleon's own ROM folder, which is not a folder any emulator reads " +
    'until it is told to:',
  'storage.toSharedSetup':
    "Add that folder to each emulator's own game directories, or they will not list what Galleon " +
    'has downloaded. The pre-flight check names the folder.',
  'storage.toSharedFree':
    'Changing the emulator for a platform then moves nothing and re-downloads nothing, and a game ' +
    'can be downloaded before anything that runs it is installed.',
  'storage.toSharedExisting':
    "Games already in an emulator's own folder stay there and are offered again; switch back and " +
    'they reappear.',
  'storage.toSharedKeep': "Keep each emulator's folder",
  'storage.toSharedConfirm': 'Use one folder',
  'storage.optionEmulator': "Each emulator's folder",
  'storage.optionRomMix': 'Galleon folder',

  // -- connect --------------------------------------------------------------

  'connect.rommixTitle': 'Use the RomM sign-in from RomMix',
  'connect.rommixSubtitle':
    'RomMix on this device is already signed in to {address}. Galleon can use the same sign-in, with nothing to pair.',
  'connect.rommixUse': 'Use this sign-in',
  'connect.rommixDecline': 'Sign in another way',
  'connect.title': 'Connect to RomM',
  'connect.subtitle': 'Point Galleon at your RomM server.',
  'connect.serverAddress': 'Server address',
  'connect.serverAddressHint': 'The same address you use for the RomM web interface.',
  'connect.howSignIn': 'How would you like to sign in?',
  'connect.modeDevice': 'Pair this device',
  'connect.modeToken': 'API token',
  'connect.modePassword': 'Username & password',
  'connect.deviceExplainer':
    'Galleon shows a short code you approve from RomM in any browser. No password typed on the ' +
    'TV.',
  'connect.tokenHint': 'Create one in RomM under Administration → Client tokens.',
  'connect.username': 'Username',
  'connect.password': 'Password',
  'connect.contacting': 'Contacting server…',
  'connect.startPairing': 'Start pairing',
  'connect.connecting': 'Connecting…',
  'connect.connect': 'Connect',
  'connect.connectedAs': 'Connected to RomM as {user}',
  'connect.connectedOverHttp': 'Connected over http (not encrypted)',
  'connect.someone': 'user',
  'connect.pairTitle': 'Approve this device',
  'connect.pairExplainer':
    'Open the address below in a browser where you are already signed in to RomM, or scan the code with a phone that is, and approve the code shown here.',
  'connect.pairOpen': 'Open in a browser',
  'connect.pairExpiresIn': 'Code expires in',
  'connect.pairTimeLeft': '{minutes}m {seconds}s',
  'connect.pairDenied': 'The pairing was declined in RomM. Start again to get a new code.',
  'connect.pairExpired': 'The pairing code expired. Try again.',
  'connect.pairNewCode': 'Get a new code',

  // -- home -----------------------------------------------------------------

  'home.continuePlaying': 'Continue playing',
  'home.readyToPlay': 'Ready to play',
  'home.savesUploaded': 'All saves uploaded',
  'home.savesWaiting': 'Saves waiting to upload',

  'decky.notRunning': 'Galleon is not running.',
  'decky.unreachable': 'Galleon is running but did not answer.',
  'decky.playing': 'Playing',
  'decky.nothingPlaying': 'No game running',
  'decky.downloads_one': '{count} download, {percent}%',
  'decky.downloads_other': '{count} downloads, {percent}%',
  'decky.savesOff': 'Uploading saves is off',
  'decky.offline': 'RomM is not reachable',
  'decky.quitGame': 'Quit game',
  'decky.quitting': 'Quitting the game…',
  'decky.nothingToQuit': 'No game was running.',
  'decky.setup': 'Setup',
  'decky.install': 'Install or update Galleon',
  'decky.installNightly': 'Install the nightly build',
  'decky.installing': 'Installing Galleon… This can take a few minutes.',
  'decky.installed': 'Galleon is installed.',
  'decky.installFailed': 'The install did not finish: {reason}',
  'decky.addToSteam': 'Add Galleon to Steam',
  'decky.steamAdded': 'Galleon is in your Steam library.',
  'decky.steamRepaired': "Galleon's shortcut in Steam is up to date.",
  'decky.steamFailed': 'Steam did not take the shortcut.',
  'decky.notInstalled': 'Install Galleon first.',

  'home.favourites': 'Favourites',
  'home.recentlyAdded': 'Recently added',
  'home.empty': 'Your RomM library looks empty. Add some ROMs on the server and run a scan.',
  'home.emptyOffline': 'Nothing is downloaded to this device yet.',
  'home.pressToOpen': 'Press {key} to open',

  // -- library --------------------------------------------------------------

  'library.title': 'Library',
  'library.browseAll': 'Everything on your RomM server.',
  'library.count_one': '{count} game',
  'library.count_other': '{count} games',
  'library.countOnPlatform_one': '{count} game on {platform}',
  'library.countOnPlatform_other': '{count} games on {platform}',
  'library.searchPlaceholder': 'Game title…',
  'library.searchHint': 'Press {key} to jump here, Escape to leave the field.',
  'library.allPlatforms': 'All platforms',
  'library.scopeLabel': 'Show:',
  'library.searchLabel': 'Search:',
  'library.platformLabel': 'Platform:',
  'library.scopeAll': 'All games',
  'library.scopeDownloaded': 'Downloaded only',
  'library.noneDownloaded': 'No games downloaded yet.',
  'library.platformChip': '{name} ({count})',
  'library.steamPlatform': 'Steam',
  'library.noMatches': 'No games match that search.',
  'library.thatIsAll_one': 'That is the only one.',
  'library.thatIsAll_other': 'That is all {count} of them.',
  'library.downloadedMark': 'Downloaded',
  'library.versions_one': '{count} version',
  'library.versions_other': '{count} versions',
  'versions.current': 'Current version',

  // -- the user's own shelves on RomM ---------------------------------------

  'collections.mine': 'Collections',
  'collections.derived': 'Virtual collections',
  'collections.count_one': '{count} collection',
  'collections.count_other': '{count} collections',
  'collections.openExpand': 'Open · Expand',
  'collections.subtitle': 'Collections you made on RomM, and the ones RomM builds itself.',
  'collections.empty': 'No collections on your RomM server yet.',
  'collections.emptyShelf': 'Nothing in this collection.',
  // How far through a game the user says they are, kept on RomM so a browser
  // and another device agree. `status.none` is the way back to having not said.
  'status.button': 'Progress',
  'status.dialogTitle': 'How far are you?',
  'status.none': 'Not said',
  'status.incomplete': 'Playing',
  'status.finished': 'Finished',
  'status.completed_100': 'Completed',
  'status.retired': 'Given up',
  'status.never_playing': 'Not for me',
  'status.set': 'Marked as {status}',
  'status.cleared': 'Progress cleared',
  'collections.button': 'Collections',
  'collections.dialogTitle': 'Which collections?',
  'collections.none': 'You have no collections on RomM yet. Make one there and it appears here.',
  'collections.on': 'On',
  'collections.off': 'Add',
  'collections.add': 'Add to this collection',
  'collections.remove': 'Remove from this collection',

  // -- downloads ------------------------------------------------------------

  'downloads.onDisk_one': '{count} game on disk · {size}',
  'downloads.onDisk_other': '{count} games on disk · {size}',
  'downloads.now': 'Download now',
  'downloads.next': 'Download next',
  'downloads.notResumable': 'cannot be resumed',
  'downloads.waitingForServer': 'waiting for server',
  'downloads.stalled': 'stalled',
  'downloads.leftSeconds': '{seconds}s left',
  'downloads.leftMinutes': '{minutes}m {seconds}s left',
  'downloads.leftHours': '{hours}h {minutes}m left',
  'downloads.state.paused': 'Paused',
  'downloads.state.stalled': 'Waiting for RomM',
  'downloads.state.queued': 'Waiting',
  'downloads.state.downloading': 'Downloading',
  'downloads.state.checking': 'Checking',
  'downloads.state.extracting': 'Extracting',
  'downloads.state.installing': 'Installing',
  'downloads.state.done': 'Installed',
  'downloads.state.error': 'Failed',
  'downloads.state.cancelled': 'Cancelled',
  'downloads.sort.recent': 'Recently added',
  'downloads.sort.largest': 'Largest first',
  'downloads.sort.name': 'Name',
  'downloads.tabActivity': 'Activity',
  'downloads.tabDevice': 'On this device',
  'downloads.checkingTitle': 'Checking your library',
  'downloads.checkedOf': '{checked} of {total} games checked',
  'downloads.askingRomM': 'Asking RomM what you have…',
  'downloads.checkExplainer':
    'Every game on the server is compared against the folder it would be installed in.',
  'downloads.nothingTransferring': 'Nothing transferring. Pick a game and press Download.',
  'downloads.recent': 'Recent',
  'downloads.clearFinished': 'Clear finished',
  'downloads.cleared_one': '{count} finished transfer cleared',
  'downloads.cleared_other': '{count} finished transfers cleared',
  'downloads.driveFree': '{free} free',
  'downloads.driveOf': 'of {total}',
  'downloads.sortBy': 'Sort: {mode}',
  'downloads.groupBySystem': 'Group by system: {value}',
  'downloads.syncWithDisk': 'Sync with disk',
  'downloads.nothingDownloaded': 'Nothing downloaded yet. Pick a game and press Download.',
  'downloads.showMore': 'Show {count} more of {total}',
  'downloads.openExpand': 'Open · Expand',
  'downloads.groupMeta_one': '{count} game · {size}',
  'downloads.groupMeta_other': '{count} games · {size}',
  'downloads.fileCount_one': '{count} file',
  'downloads.fileCount_other': '{count} files',
  'downloads.syncFound_one': '{count} found on disk',
  'downloads.syncFound_other': '{count} found on disk',
  'downloads.syncRemoved_one': '{count} no longer there',
  'downloads.syncRemoved_other': '{count} no longer there',
  'downloads.syncUnchanged_one': '{count} game checked — nothing changed',
  'downloads.syncUnchanged_other': '{count} games checked — nothing changed',
  'downloads.uninstalled': 'Uninstalled',

  'uninstall.title': 'Uninstall this game?',
  'uninstall.body': 'The game will be deleted from {folder}. Your saves on RomM are kept.',
  'uninstall.freeing': 'Uninstall, freeing {size}',

  // -- BIOS -----------------------------------------------------------------

  'bios.allInPlace': 'Every BIOS file Galleon knows about is in place.',
  'bios.missingSummary_one': '{count} file missing, {fetchable} of them on your RomM server',
  'bios.missingSummary_other': '{count} files missing, {fetchable} of them on your RomM server',
  'bios.explainer':
    'BIOS files come from your RomM server. Upload them there under a platform and Galleon ' +
    'copies them into the emulator that runs it. Nothing comes from anywhere else.',
  'bios.nothingToInstall': 'Nothing to install',
  'bios.recheck': 'Re-check',
  'bios.noPlatforms': 'No platforms on your RomM server yet.',
  'bios.installingTitle': 'Installing BIOS files',
  'bios.workingOut': 'Working out what is missing…',
  'bios.checkedAllInPlace': 'Checked — every BIOS file is in place',
  'bios.checkedMissing_one': 'Checked — {count} file still missing',
  'bios.checkedMissing_other': 'Checked — {count} files still missing',
  'bios.fileInstalled': '{file} installed',
  'bios.syncInstalled_one': '{count} installed',
  'bios.syncInstalled_other': '{count} installed',
  'bios.syncFailed_one': '{count} failed',
  'bios.syncFailed_other': '{count} failed',
  'bios.syncUnavailable_one': '{count} not on the server',
  'bios.syncUnavailable_other': '{count} not on the server',
  'bios.syncUnverified_one': '{count} unverified, left for you to install',
  'bios.syncUnverified_other': '{count} unverified, left for you to install',
  'bios.groupMeta_one': '{installed} of {count} file in place',
  'bios.groupMeta_other': '{installed} of {count} files in place',
  'bios.statusUnknown': 'Unknown',
  'bios.statusMissing_one': '{count} missing',
  'bios.statusMissing_other': '{count} missing',
  'bios.statusReady': 'Ready',
  'bios.itemInstalled': 'Installed',
  'bios.itemRequired': 'Required',
  'bios.itemOptional': 'Optional',
  'bios.itemVerified': 'Verified',
  'bios.unverifiedTitle': 'Install an unverified BIOS?',
  'bios.unverifiedBody':
    'RomM could not match {file} to a known good dump. A wrong or damaged dump can stop games from starting. Install it only if you trust where it came from.',
  'bios.unverifiedInstall': 'Install anyway',
  'bios.uploadedForPlatform': 'Uploaded to RomM for this platform',
  'bios.notOnServer': 'Not on your server',

  // What each BIOS file is, as the row beneath its name.

  'bios.note.scph5500': 'PlayStation BIOS — Japan',
  'bios.note.scph5501': 'PlayStation BIOS — North America',
  'bios.note.scph5502': 'PlayStation BIOS — Europe',
  'bios.note.saturnBios': 'Saturn BIOS, under the name most cores read',
  'bios.note.sega101': 'Saturn BIOS — Japan',
  'bios.note.mpr17933': 'Saturn BIOS — North America and Europe',
  'bios.note.segaCdU': 'Sega CD BIOS — North America',
  'bios.note.segaCdE': 'Mega-CD BIOS — Europe',
  'bios.note.segaCdJ': 'Mega-CD BIOS — Japan',
  'bios.note.dcBoot': 'Dreamcast boot ROM',
  'bios.note.dcFlash': 'Dreamcast flash, holds the clock and region',
  'bios.note.syscard3': 'PC Engine CD System Card 3',
  'bios.note.neogeo': 'Neo Geo BIOS set',
  'bios.note.neocd': 'Neo Geo CD BIOS — CDZ model',
  'bios.note.disksys': 'Famicom Disk System BIOS',
  'bios.note.gbaBios': 'Game Boy Advance BIOS — improves accuracy',
  'bios.note.ndsBios7': 'Nintendo DS ARM7 BIOS',
  'bios.note.ndsBios9': 'Nintendo DS ARM9 BIOS',
  'bios.note.ndsFirmware': 'Nintendo DS firmware',
  'bios.note.prodKeys': 'Console master keys — nothing decrypts without them',
  'bios.note.titleKeys': 'Per-title keys, for installed games, updates and DLC',
  'bios.note.panafz10': '3DO BIOS — Panasonic FZ-10',
  'bios.note.cdimono1': 'CD-i boot ROMs, as one archive',
  'bios.note.lynxboot': 'Atari Lynx boot ROM',
  'bios.note.atari5200': 'Atari 5200 BIOS',
  'bios.note.atari7800': 'Atari 7800 BIOS — North America',
  'bios.note.tos': 'Atari ST TOS image',
  'bios.note.jaguarCd': 'Jaguar CD boot ROM — replaces the core’s own',
  'bios.note.colecovision': 'ColecoVision BIOS',
  'bios.note.pcfx': 'PC-FX BIOS',
  'bios.note.n88': 'PC-8801 BIOS',
  'bios.note.n88Ext': 'PC-8801 extension BIOS',
  'bios.note.n88Disk': 'PC-8801 disk BIOS — no disk image loads without it',
  'bios.note.n88Kanji': 'PC-8801 kanji font',
  'bios.note.np2Bios': 'PC-9801 BIOS — the core falls back on its own without it',
  'bios.note.np2Font': 'PC-9801 font, for the text display',
  'bios.note.np2Sound': 'PC-9801 sound board ROM',
  'bios.note.x1Ipl': 'Sharp X1 IPL ROM',
  'bios.note.x68000Ipl': 'X68000 IPL ROM',
  'bios.note.x68000Cgrom': 'X68000 character generator ROM',
  'bios.note.kickstart13': 'Kickstart 1.3 — Amiga 500',
  'bios.note.kickstart31A1200': 'Kickstart 3.1 — Amiga 1200',
  'bios.note.kickstart31Cd32': 'Kickstart 3.1 — CD32',
  'bios.note.kickstart31Cd32Ext': 'CD32 extended ROM',
  'bios.note.macIIRom': 'Macintosh II ROM',
  'bios.note.vircon32Bios': 'Vircon32 BIOS — replaces the one the core ships',

  // Systems whose BIOS is more than a file to copy.

  'bios.setup.ps2':
    'PlayStation 2 needs a BIOS dumped from a real console. The filename varies by model, so ' +
    'anything uploaded to RomM for this platform is installed as-is.',
  'bios.setup.ps3': 'PlayStation 3 needs its firmware installed by RPCS3 itself.',
  'bios.setup.psvita': 'PlayStation Vita needs a firmware dump installed by Vita3K.',
  'bios.setup.n3ds': 'The 3DS needs its shared fonts and AES keys dumped from a console.',
  'bios.setup.switch': 'The Switch needs prod.keys and a firmware dump from a console.',
  'bios.setup.wiiu': 'Wii U needs keys and an OTP dump from a console.',
  'bios.setup.saturn': 'Saturn cores disagree on what the BIOS file is called.',
  'bios.setup.colecovision':
    'ColecoVision runs on a core that reads a whole machine folder, not one file.',
  'bios.setup.x1': 'The X1 core reads its IPL ROM from an xmil folder inside the BIOS folder.',
  'bios.setup.x68000':
    'The X68000 core reads its ROMs from a keropi folder inside the BIOS folder.',
  'bios.setup.n64dd':
    'The 64DD needs its IPL ROM, which every core that runs it expects under a different name.',
  'bios.setup.pc98': 'The PC-98 core reads its BIOS from an np2kai folder inside the BIOS folder.',
  'bios.setup.cdimono1':
    'The CD-i core reads its boot ROMs from a same_cdi/bios folder inside the BIOS folder.',

  // Why a platform's BIOS cannot be placed at all.

  'bios.blockedNoMapping':
    'Galleon has no folder mapping for {platform}, so it does not know which emulator runs it. ' +
    'Add one to systemOverrides in settings.json.',
  'bios.blockedNoEmulator': 'No installed emulator runs {system}.',
  'bios.blockedNoFolder': 'Galleon does not know where {name} keeps its BIOS files.',

  // -- a game ---------------------------------------------------------------

  'game.fallbackTitle': 'Game',
  'game.play': 'Play',
  'game.running': 'Running…',
  'game.resumeDownload': 'Resume download ({percent}%)',
  'game.pauseDownload': 'Pause download ({percent}%)',
  'game.cancelDownload': 'Cancel download ({percent}%)',
  'game.addFavourite': 'Add to favourites',
  'game.removeFavourite': 'Remove from favourites',
  'game.runWith': 'Run with',
  'game.pullSaves': 'Pull saves',
  'game.pushSaves': 'Push saves',
  'game.openBios': 'Open BIOS',
  'game.noEmulatorTitle': 'No emulator for {platform}',
  'game.noEmulatorBody':
    'Nothing installed here runs {platform} games. Install an emulator now, or download the game ' +
    'and install one later.',
  'game.noEmulatorNone':
    'Galleon has no emulator for {platform}, so it cannot start this game. The download still works.',
  'game.installEmulator': 'Install an emulator',
  'game.downloadAnyway': 'Download anyway',
  'setup.dontShowAgain': "Don't show this again",
  'game.readMore': 'Read more',
  'game.showLess': 'Show less',
  'game.tabDetails': 'Details',
  'game.tabSaves': 'Saves',
  'game.tabFiles': 'Files',
  'game.tabScreenshots': 'Screenshots',
  'game.tabManual': 'Manual',
  'game.tabAchievements': 'Achievements',
  'game.tabVersions': 'Versions',
  'game.revision': 'Rev {revision}',
  'game.ratingOutOf': '/ 100',
  'game.runningAsk':
    'The game is running. Galleon will ask what to send to RomM when you quit the emulator.',
  'game.runningAuto':
    'The game is running. Galleon will sync your saves back to RomM when you quit the emulator.',
  'game.biosMissing_one': '{platform} needs {files} to start most games, and it is not installed.',
  'game.biosMissing_other':
    '{platform} needs {files} to start most games, and they are not installed.',
  'game.biosSetup': '{platform} needs its BIOS set up before games will run.',
  'setup.hidden': 'Setup steps hidden for {emulator}',
  'game.alreadyDownloaded': 'Already downloaded',
  'game.cardNotInserted': 'Card not inserted',
  'game.downloadStarted': 'Download started',
  'game.downloadQueued': 'Added to the queue',
  'game.couldNotStart': 'The game could not be started',
  'game.sessionEnded': 'Session ended',
  'game.sessionPending_one': 'Session ended — {count} file to send',
  'game.sessionPending_other': 'Session ended — {count} files to send',
  'game.sessionSent_one': 'Session ended — {count} save file sent to RomM',
  'game.sessionSent_other': 'Session ended — {count} save files sent to RomM',
  'game.favouriteAdded': 'Added to favourites on RomM',
  'game.favouriteRemoved': 'Removed from favourites',

  // The four questions the game screen asks before doing something final.

  'game.variantTitle': 'How should {system} games run?',
  'game.variantBody':
    '{emulator} offers several. Remembered for {system} — change it later with Run with',
  'game.deleteSaveTitle': 'Delete this save?',
  'game.deleteStateTitle': 'Delete this state?',
  'game.deleteAssetBody': '{file} — {location}',
  'game.deleteOnlyCopy': 'This is the only copy.',
  'game.deleteAt': 'Delete {where}',
  'game.pushTitle_one': 'Send {count} file to RomM?',
  'game.pushTitle_other': 'Send {count} files to RomM?',
  'game.pushUploadedAs': 'Uploaded as {device}.',
  'game.pushSend': 'Send to RomM',
  'game.pushSendNoAsk': "Send and don't ask again",

  // -- what a push is about to send -----------------------------------------

  'push.folderAsZip': 'folder, sent as one zip',
  'push.replaces': '{local} → RomM {remote}',
  'push.replacesFrom': '{local} → RomM {remote} · from {device}',
  'push.sendsNew': '{local} → new on RomM',
  'push.thisDevice': 'this device',
  'push.anotherDevice': 'another device',
  'push.andMore_one': 'and {count} more file.',
  'push.andMore_other': 'and {count} more files.',

  // -- saves ----------------------------------------------------------------

  'asset.save': 'Save',
  'asset.state': 'State',

  'saves.synced': 'In sync',
  'saves.syncedHint': 'This device and RomM have the same file.',
  'saves.localNewer': 'Newer here',
  'saves.localNewerHint': 'Played since it was last uploaded. Push saves sends it.',
  'saves.localOnly': 'Not on RomM',
  'saves.localOnlyHint': 'Only on this device. Push saves sends it.',
  'saves.unchecked': 'On this device',
  'saves.uncheckedHint':
    'On this device. RomM could not be asked, so nothing here says whether it has this file.',
  'saves.waitingConflict':
    'Some saves were not sent to RomM because there are conflicts with existing saves.',
  'saves.waitingConfirm':
    'Some saves were not sent to RomM because “Ask before sending saves to RomM” is on.',
  'saves.settle': 'Settle conflicts',
  'conflict.title': 'Which save to keep? {position} of {total}',
  'conflict.thisDevice': 'This device',
  'conflict.romm': 'RomM',
  'conflict.body':
    "Keeping this device's replaces RomM's copy. Keeping RomM's sets this device's copy aside first. Skip changes nothing.",
  'conflict.keepDevice': "Keep this device's",
  'conflict.keepRomm': "Keep RomM's",
  'conflict.skip': 'Skip',
  'conflict.keptDevice': "This device's {file} is now the one on RomM",
  'conflict.keptRomm': "RomM's {file} is now the one on this device",
  'conflict.notKept': '{file} could not be settled. Both copies are as they were.',
  'conflict.none': 'No conflicts left for this game.',
  'saves.sentAutomatically_one': 'Saves for {count} game sent to RomM',
  'saves.sentAutomatically_other': 'Saves for {count} games sent to RomM',
  'saves.sentAutomaticallyOne': 'Saves sent to RomM',
  'saves.remoteNewer': 'Newer on RomM',
  'saves.remoteNewerHint': 'RomM has a more recent copy. Pull saves fetches it.',
  'saves.remoteOnly': 'Not on this device',
  'saves.remoteOnlyHint': 'Only on RomM. Pull saves fetches it.',
  'saves.otherEmulator': 'Incompatible',
  'saves.otherEmulatorHint': 'Written by another emulator. Pull saves will leave it.',
  'saves.stateNotSynced': 'Not synced',
  'saves.stateNotSyncedHint':
    'States for this emulator only load in the same core, so they stay on the device that made them.',
  'saves.fromDevice': 'from {device}',
  'saves.scopeLocal': 'from this device',
  'saves.scopeRemote': 'from RomM',
  'saves.empty': 'No saves for this game, here or on RomM.',
  'saves.emptyPlayable':
    'No saves for this game, here or on RomM. Play it once and its save will appear here.',
  'saves.nothingNewer': 'Nothing newer on RomM',
  'saves.pulling': 'Pulling saves',
  'saves.pushing': 'Pushing saves',
  'saves.noLocalSaves': 'No local saves to send',
  'saves.allInSync': 'RomM already has every save here',
  'saves.pulled_one': '{count} file downloaded',
  'saves.pulled_other': '{count} files downloaded',
  'saves.pushed_one': '{count} file sent to RomM',
  'saves.pushed_other': '{count} files sent to RomM',
  'saves.nothingSent': 'Nothing was sent',
  'saves.noAskAgain': 'Saves will be sent without asking',
  'saves.deleted': '{file} deleted {where}',
  // -- what a particular emulator cannot sync, and what it still needs --------
  //
  // Named by the descriptors in `src/config/emulators/`, which are pure
  // functions of an install and have no language to answer in — they hold the
  // key and `localize` resolves it. Held here rather than beside them so that
  // one phrase serves every frontend that ships the same component: RetroDECK
  // and EmuDeck both run Dolphin, and both said so in their own words before.
  'saves.retrodeckPcsx2':
    'RetroDECK gives PCSX2 one memory card shared by every PS2 game, so there is no save file that belongs to this one. Save states are synced.',
  'saves.retrodeckDuckstation':
    'RetroDECK gives DuckStation one memory card shared by every PS1 game, so there is no save file that belongs to this one. Save states are synced.',
  'saves.pcsx2':
    'PCSX2 keeps one memory card shared by every PS2 game, so there is no save file that belongs to this one. Save states are synced.',
  'saves.armsx2':
    'ARMSX2 keeps one memory card shared by every PS2 game and names save states after the disc rather than the ROM, so there is no save file that belongs to this one to sync.',
  'saves.dolphinStandalone':
    'Dolphin keeps one GameCube memory card per region and one Wii NAND for every game, and names save states after the game rather than the ROM, so there is no save file that belongs to this one to sync.',
  'saves.dolphin':
    'Dolphin keeps one GameCube memory card per region and one Wii NAND for every game, so there is no save file that belongs to this one. Save states are synced.',
  'saves.primehack':
    'PrimeHack keeps one memory card for every game, so there is no save file that belongs to this one. Save states are synced.',
  'saves.ppsspp':
    'PPSSPP files saves under the game id printed inside the disc image rather than under the ROM name, which Galleon cannot read from outside the emulator.',
  'saves.rpcs3':
    'RPCS3 files saves under the PS3 title id rather than the ROM name, which Galleon cannot match to this game.',
  'saves.cemu':
    'Cemu files saves under the Wii U title id rather than the ROM name, which Galleon cannot match to this game.',
  'saves.vita3k':
    'Vita3K files saves under the Vita title id rather than the ROM name, which Galleon cannot match to this game.',
  'saves.xenia':
    'Xenia files saves under the Xbox 360 title id rather than the ROM name, which Galleon cannot match to this game.',
  'saves.flycastStandalone':
    'Flycast keeps two VMU memory cards shared by every Dreamcast game, so there is no save file that belongs to this one to sync. Save states stay on this device.',
  'saves.flycast':
    'Flycast keeps two VMU memory cards shared by every Dreamcast game, so there is no save file that belongs to this one. Save states are synced.',
  'saves.xemu':
    'xemu keeps one emulated Xbox hard disk for every game, so there is no save file that belongs to this one.',
  'saves.xroar': 'XRoar writes no battery saves; only its states are synced.',
  'saves.azahar':
    'Azahar keeps saves inside an emulated SD card tree keyed by title id, which Galleon cannot match to this game.',
  'saves.azaharStates':
    'Azahar keeps saves inside an emulated SD card tree keyed by title id, which Galleon cannot match to this game. Save states are synced.',
  'saves.shadps4NoData': 'Galleon has not found where shadPS4 keeps its save data.',
  'saves.shadps4NoSerial':
    "This game states no PS4 serial, so Galleon cannot tell which of shadPS4's save folders is its own.",
  'setup.edenRoms': "Add Galleon's ROM folder to Eden: File → Game Directories.",
  'setup.edenFirmware':
    'Install firmware in Eden: Tools → Install Firmware. Keys are copied for you.',
  'setup.edenControls': 'Set up your controller in Eden: Emulation → Configure → Controls.',
  'setup.edenExitConfirm':
    'Turn off Eden’s exit confirmation: Emulation → Configure → General → Confirm exit while ' +
    'emulation is running.',
  'setup.edenStaging':
    'Install firmware in Eden: Tools → Install Firmware, pointed at the file below.',
  'setup.shadps4Roms':
    "Add Galleon's ROM folder to shadPS4, so its game list finds what you download.",

  'saves.switchNoTitleId':
    'Galleon could not read a title id for this game, which is how {emulator} names its save ' +
    'folder. A ROM that carries its title id in the file name, or an unmodified NSP or XCI, ' +
    'resolves automatically.',
  'saves.switchNoProfile':
    '{emulator} has no user profile yet, so there is nowhere for a save to go. Start it once and ' +
    'create a profile.',

  // -- a game's details -----------------------------------------------------

  'details.company': 'Company',
  'details.series': 'Series',
  'details.genres': 'Genre',
  'details.released': 'Released',
  'details.players': 'Players',
  'details.modes': 'Modes',
  'details.regions': 'Region',
  'details.revision': 'Revision',
  'details.languages': 'Languages',
  'details.tags': 'Tags',
  'details.lastPlayed': 'Last played',
  'details.played': 'Time played',
  'details.toBeat': 'Time to beat',
  'details.installedTo': 'Installed to',
  'details.systemFolder': 'System folder',
  'details.downloadedFor': 'Downloaded for',
  'details.onDisk': 'On disk',
  'details.appliedByLauncher': 'Applied by the launcher',
  'details.appliedSetting': '{setting}: {value}',
  'details.downloaded': 'Downloaded',
  'details.romMixFolder': "Galleon's own folder",
  'details.empty': 'RomM knows nothing more about this game.',

  'files.tagBoth': 'Both',
  'files.tagServer': 'RomM',
  'files.tagDevice': 'Device',
  'files.hintBoth': 'On the server and on this device.',
  'files.hintServer': 'On the server only. Download the game to get it.',
  'files.hintDevice': 'On this device only. RomM does not list it.',
  'files.empty': 'RomM lists no files for this game, and none are on this device.',
  'shots.empty': 'RomM has no screenshots for this game.',
  'shots.view': 'View',
  'shots.previous': 'Previous screenshot',
  'shots.next': 'Next screenshot',
  'shots.position': '{index} of {total}',
  'manual.previous': 'Previous page',
  'manual.next': 'Next page',
  'manual.read': 'Read',
  'manual.missing': 'RomM has no manual for this game.',
  'manual.offline': 'The manual is on your server. It comes back when Galleon can reach it again.',
  'achievements.progress': '{earned} of {total} earned · {points} of {totalPoints} points',
  'achievements.notLinked':
    'Add your RetroAchievements name to your RomM account to see what you have earned.',
  'achievements.earnedIn':
    'Achievements are earned in {emulator}, which has to be signed in to RetroAchievements.',
  'achievements.earnedInEmulator':
    'Achievements are earned in the emulator, which has to be signed in to RetroAchievements.',
  'achievements.empty': 'RetroAchievements has nothing for this game.',
  'achievements.points_one': '{count} point',
  'achievements.points_other': '{count} points',
  'achievements.earned': 'Earned',
  'achievements.locked': 'Locked',

  // -- settings -------------------------------------------------------------

  'settings.tabGeneral': 'General',
  'settings.tabGames': 'Games',
  'settings.tabSystem': 'System',

  'settings.server': 'Server',
  'settings.address': 'Address',
  'settings.signedInAs': 'Signed in as',
  'settings.rommVersion': 'RomM version',
  'settings.tokenKept': 'Sign-in kept',
  'settings.tokenKeptValue': 'In a file only your user can read (not encrypted)',
  'settings.tokenRevoke':
    'If this device is lost, revoke its token in RomM under Administration → Client tokens.',
  'settings.missingScopes':
    'This sign-in is missing permissions Galleon needs: {scopes}. Sign in again to grant them.',
  'settings.disconnect': 'Disconnect',
  'settings.disconnected': 'Disconnected from RomM',
  'settings.interface': 'Interface',
  'settings.sounds': 'Navigation sounds',
  'settings.soundsHint': 'A quiet click as the highlight moves, and when you choose or go back.',
  'system.startup': 'Start-up',
  'system.startOnBoot': 'Start on boot',
  'system.startOnBootHint': 'Game Mode opens Galleon by itself once Steam has started.',
  'system.startOnBootRecovery':
    'If Game Mode ever fails to start, hold Select during the boot splash to start in Desktop Mode instead, and turn this off there.',
  'system.performance': 'Performance',
  'system.reportTitle': 'Report a problem',
  'system.reportExplainer':
    'Saves the logs, the pre-flight check and the versions in use to one zip file in the reports folder inside the Galleon folder. Server addresses, passwords and tokens are removed first. There is nothing to send: the report is picked up automatically the next time this device runs its device tests.',
  'system.reportProblem': 'Report a problem',
  'system.reportWriting': 'Writing the report…',
  'system.reportWritten':
    'Problem report saved to {path}. It is picked up automatically the next time this device runs its device tests.',
  'settings.perfOverlay': 'Performance overlay',
  'settings.perfOverlayHint':
    'Frame times and clock speeds in a corner. Hold L3 and R3 together to show or hide it anywhere.',
  'perf.screen': 'Screen: {screen}',
  'perf.frameTimes': 'Frame time p50 {p50} · p90 {p90} · p99 {p99} ms',
  'perf.janky': 'Janky frames {pct}% at {hz} Hz',
  'perf.measuring': 'Measuring…',
  'perf.cpu': 'CPU {governor} {cur}/{max} MHz',
  'perf.gpu': 'GPU {governor} {cur}/{max} MHz',
  'perf.profile': 'Armada profile: {profile} (starts in {start})',
  'perf.armadaPerf': 'Armada perf: {state}',
  'perf.unknown': 'unknown',
  'settings.scaleHint': 'Auto follows the screen: twice the size on a 4K television.',
  'settings.language': 'Language',
  'settings.languageHint': 'Auto follows the language this machine is set to.',
  'settings.dateFormat': 'Date format',
  'settings.dateFormatHint': 'How every date is written — {example}. The time is always 24-hour.',
  'settings.date.dmy': 'Day first',
  'settings.date.mdy': 'Month first',
  'settings.date.iso': 'ISO 8601',
  'settings.date.language': 'Match the language',
  'settings.theme': 'Theme',
  'settings.themeHint': 'The colours everything is drawn in.',
  'settings.themeBody': 'The screen behind is drawn in whatever the highlight is on.',
  'settings.themeCurrent': 'In use',
  'settings.theme.midnight': 'Midnight',
  'settings.theme.daylight': 'Daylight',
  'settings.theme.lamplight': 'Lamplight',
  'settings.theme.atari': 'Atari 2600',
  'settings.theme.c64': 'Commodore 64',
  'settings.theme.spectrum': 'ZX Spectrum',
  'settings.theme.famicom': 'Famicom',
  'settings.theme.macintosh': 'Macintosh',
  'settings.theme.amiga': 'Amiga',
  'settings.theme.megadrive': 'Mega Drive',
  'settings.theme.gameboy': 'Game Boy',
  'settings.theme.superfamicom': 'Super Famicom',
  'settings.theme.virtualboy': 'Virtual Boy',
  'settings.theme.dreamcast': 'Dreamcast',
  'settings.theme.vmu': 'VMU',
  'settings.theme.gamecube': 'GameCube',
  'settings.theme.crt': 'CRT',
  'settings.theme.arcade': 'Arcade',
  'settings.theme.paper': 'Paper',
  'settings.theme.contrast': 'High contrast',
  'power.hintTitle': 'Armada is on {profile}',
  'power.hintBody':
    'For smoother browsing, set Performance for this app: Quick Access → Armada Control.',
  'power.hintOk': 'OK',
  'power.hintNever': "Don't show again",
  'themes.noticeTitle': 'Galleon has themes now',
  'themes.noticeBody':
    'The interface can be drawn in other colours — a light theme, or one taken from a console. Each is shown on screen before you keep it.',
  'themes.noticeChoose': 'Choose a theme',
  'themes.noticeLater': 'Not now',
  'settings.support': 'Support RomMix',
  'settings.supportBody':
    'Galleon is built on RomMix, which Benjamin Leclerc wrote and gives away. You can buy him a coffee.',
  'settings.buyCoffee': 'Buy me a coffee',
  'settings.scanOrOpen': 'Scan this with your phone, or open it in a browser on this machine.',
  'settings.application': 'Application',
  'settings.toggleFullscreen': 'Toggle fullscreen',

  'settings.gamesOnDisk': 'Games on disk',
  'settings.storageToRomMix': 'New downloads go to the Galleon folder — add it to each emulator',
  'settings.storageToEmulator': "New downloads go to each emulator's own folder",
  'settings.sharedFolderNote':
    'Games are written to {path}/<system>. Games already downloaded into an emulator’s own ' +
    'folder stay there and are offered for download again; switch back and they reappear.',
  'settings.libraryFolder': 'Library folder',
  'settings.libraryFolderHint':
    'Where the games are kept. Choosing another folder shows what would move, and its size, before anything does.',
  'settings.libraryInternal': 'This device',
  'settings.libraryCard': 'SD card {label}',
  'settings.libraryFree': '{size} free',
  'settings.libraryInUse': 'In use',
  'settings.libraryMoveHere': 'Move here',
  'libraryMove.title': 'Move the library?',
  'libraryMove.planning': 'Measuring the games…',
  'libraryMove.body_one': '{count} game, {size}, moves from {from} to {to}.',
  'libraryMove.body_other': '{count} games, {size}, move from {from} to {to}.',
  'libraryMove.sameDrive':
    'Both folders are on one drive, so each game is renamed rather than copied.',
  'libraryMove.otherDrive':
    'Each game is copied and checked, and its old copy is removed only once the new one is whole.',
  'libraryMove.free': '{size} is free there.',
  'libraryMove.taken_one':
    '{count} game stays where it is: something is already in its place there.',
  'libraryMove.taken_other':
    '{count} games stay where they are: something is already in their place there.',
  'libraryMove.missing_one': '{count} game has no files on the disk, so there is nothing to carry.',
  'libraryMove.missing_other':
    '{count} games have no files on the disk, so there is nothing to carry.',
  'libraryMove.settingOnly': 'There are no games to carry: only the library folder changes.',
  'libraryMove.noRoom': 'There is not enough room: the games need {size} and {free} is free there.',
  'libraryMove.stays': 'Stays',
  'libraryMove.more_one': 'and {count} more game',
  'libraryMove.more_other': 'and {count} more games',
  'libraryMove.keep': 'Keep it where it is',
  'libraryMove.confirm': 'Move the games',
  'libraryMove.confirmSetting': 'Use this folder',
  'libraryMove.moving_one': 'Moving {count} game. Leave Galleon open until it finishes.',
  'libraryMove.moving_other': 'Moving {count} games. Leave Galleon open until it finishes.',
  'libraryMove.done_one': 'Moved {count} game to {path}',
  'libraryMove.done_other': 'Moved {count} games to {path}',
  'libraryMove.doneSetting': 'The library is now in {path}',
  'libraryMove.leftovers_one':
    '{count} old copy could not be removed and still takes room: {paths}',
  'libraryMove.leftovers_other':
    '{count} old copies could not be removed and still take room: {paths}',
  'libraryMove.stoppedTitle': 'The move stopped',
  'libraryMove.stopped':
    'It stopped at {name}: {reason}. The library stays in {path}, and the games already moved are in the new folder. Choose the folder again to carry on.',
  'stockLibrary.title': 'Games from RomMix',
  'stockLibrary.unknown_one': '{count} game RomMix downloaded before Galleon',
  'stockLibrary.unknown_other': '{count} games RomMix downloaded before Galleon',
  'stockLibrary.known_one': '{count} game is still in RomMix’s folder',
  'stockLibrary.known_other': '{count} games are still in RomMix’s folder',
  'stockLibrary.size': '{size} to move',
  'stockLibrary.adopt': 'Use them where they are',
  'stockLibrary.move': 'Move into the library',
  'stockLibrary.adopted_one': 'Galleon now has {count} game from RomMix',
  'stockLibrary.adopted_other': 'Galleon now has {count} games from RomMix',
  'stockLibrary.moveTitle': 'Move RomMix’s games?',
  'stockLibrary.nothingToCarry': 'There are no games to carry.',
  'stockLibrary.stopped':
    'It stopped at {name}: {reason}. The games not moved yet stay in {path} and can be played there. Choose Move again to carry on.',
  'settings.saveSync': 'Save sync',
  'settings.syncDown': 'Download newer saves before playing',
  'settings.syncDownHint':
    'Only when strictly newer. The last few local copies are kept in the Galleon folder.',
  'settings.syncUp': 'Upload saves after playing',
  'settings.syncUpHint': 'Only what the session wrote is sent.',
  'settings.confirmPush': 'Ask before sending saves to RomM',
  'settings.confirmPushHint': 'Shows what will be sent before sending it.',
  'settings.confirmUninstall': 'Ask before deleting a downloaded game',
  'settings.confirmUninstallHint': 'Without this, one press deletes the download.',

  'emulators.explainer':
    'What Galleon found here, in preference order. A platform left on Default goes to the first ' +
    'installed emulator that covers it.',
  'emulators.platforms': 'Platforms',
  'emulators.platformsExplainer':
    'Which emulator runs each platform in your library. Change one and Galleon uses your choice ' +
    'for that platform only — and says so if it is missing, rather than substituting.',

  // -- one emulator ---------------------------------------------------------

  'emulator.notChecked': 'Not checked',
  'emulator.installed': 'Installed',
  'emulator.needsSetup': 'Needs setup',
  'emulator.notInstalled': 'Not installed',
  'emulator.kindFlatpak': 'Flatpak',
  'emulator.kindBinary': 'Program',
  'emulator.kindAppImage': 'AppImage',
  'emulator.kindScripts': 'Launchers',
  'emulator.groupGeneral': 'General',
  'emulator.groupFolders': 'Folders',
  'emulator.platforms_one': '{count} platform',
  'emulator.platforms_other': '{count} platforms',
  'emulator.homepage': 'Homepage',
  'emulator.home': 'Home',
  'emulator.roms': 'Roms',
  'emulator.saves': 'Saves',
  'emulator.bios': 'Bios',
  'emulator.notFound': 'not found',
  'emulator.setByYou': '(set by you)',
  'emulator.homeFolder': 'Home folder',
  'emulator.homeFolderHint':
    'Roms, saves, states and BIOS are read from inside this folder. Leave it empty to go back to ' +
    'finding it automatically.',
  'emulator.useThisFolder': 'Use this folder',
  'emulator.changeVersion': 'Change version',
  'emulator.run': 'Run',
  'emulator.movedUp': '{name} moved up',
  'emulator.movedDown': '{name} moved down',
  'emulator.rootSet': '{name} will be read from {path}',
  'emulator.rootCleared': '{name} folder found automatically again',
  'emulator.installedTitle': '{name} is installed',
  'emulator.setupTitle': 'Set up {name}',
  'emulator.setupSteps': 'Setup steps',
  'emulator.setupIntro':
    'What is left is inside {name} itself — Galleon can neither do these from outside it nor check ' +
    'that they are done:',
  'emulator.contactingFlathub': 'Contacting Flathub…',
  'emulator.installTitle': 'Install {name}',
  'emulator.fromFlathub': '{appId}, from Flathub',
  'emulator.buildIntoRomMix': "the build you pick, into Galleon's own folder",
  'emulator.manualInstall': '{name} has to be installed by hand.',
  'emulator.manualInstallFrom': '{name} has to be installed by hand, from {homepage}.',
  'emulator.reasonNotInstalled': '{name} is not installed.',
  'emulator.reasonNotRun': '{name} has not been run yet, so its folders do not exist.',

  'platforms.connectFirst': 'Connect to RomM to see the platforms in your library.',
  'platforms.noneCovers': 'No emulator covers this',
  'platforms.noneInstalled': 'None installed',
  'platforms.meta_one': '{system} · {count} game',
  'platforms.meta_other': '{system} · {count} games',
  'platforms.defaultNamed': '{name} (default)',
  'platforms.dialogTitle': 'What runs {platform}?',
  'platforms.useDefault': 'Default',
  'platforms.inUse': 'In use',

  // -- picking a build to install -------------------------------------------

  'host.flatpakExited': 'The Flatpak install stopped without saying why (code {code}).',
  'install.installing': 'Installing {name}',
  'install.title': 'Install {name}',
  'install.flow': 'Installing an emulator',
  'install.whichEmulator': 'Which emulator?',
  'install.whichEmulatorFor': '{platform} games run in any of these.',
  'install.chooseEmulator': 'Choose this emulator',
  'install.whichMethod': 'How should it be installed?',
  'install.chooseMethod': 'Install it this way',
  'install.failedTitle': 'Could not install {name}',
  'install.nothingElse': 'Nothing else to set up — {name} is ready.',
  'install.noBuilds': 'No builds were published for this machine.',
  'install.whichVersion': 'Which version?',
  'install.publishedAt': 'Published at {url}.',
  'install.latest': 'Latest',
  'install.prerelease': 'Pre-release',
  'install.noDate': 'no publication date',
  'install.builds_one': '{count} build for this machine',
  'install.builds_other': '{count} builds for this machine',
  'install.chooseVersion': 'Choose this version',
  'install.chooseBuild': 'Install this build',
  'install.whichBuild':
    'Pick the build that matches your hardware. In doubt, the plainest name is the ' +
    'general-purpose one.',

  // -- RomMix's own updates -------------------------------------------------

  'update.label': 'New versions of Galleon',
  'update.policyAuto': 'Automatic',
  'update.policyNotify': 'Tell me',
  'update.policyOff': 'Off',
  'update.hintAuto':
    'New versions are downloaded in the background and used the next time Galleon starts.',
  'update.hintNotify':
    'Galleon says when a new version is published and waits for you to fetch it.',
  'update.hintOff': 'Galleon never looks on its own. The button below still does.',
  'update.prereleases': 'Release candidates',
  'update.prereleasesHint':
    'Test builds, tagged like 1.0.0-rc.1. They come before a finished release and have had ' +
    'less use.',
  'update.installed': 'Installed',
  'update.installedBuild': '{version} · {commit}',
  'update.channel': 'Channel',
  'update.channel.releases': 'releases',
  'update.channel.candidates': 'release candidates',
  'update.channel.canary': 'canary',
  'update.newestPublished': 'Newest published',
  'update.checking': 'checking…',
  'update.notCheckedYet': 'not checked yet',
  'update.lastChecked': 'Last checked',
  'update.available': 'Galleon {version} is available.',
  'update.availableAutoLine': '{version} It is being fetched now.',
  'update.availableManualLine':
    '{version} Fetch it whenever suits you — nothing is downloaded until you do.',
  'update.availableBlockedLine': '{version} Download it from the releases page.',
  'update.readyLine': '{version} It runs the next time Galleon starts, or now if you restart.',
  'update.downloadingLine': 'Downloading Galleon {version}: {size}',
  'update.ready': 'Galleon {version} is ready.',
  'update.upToDate': 'Galleon is up to date.',
  'update.checkNow': 'Check now',
  'update.downloadVersion': 'Download {version}',
  'update.downloadAction': 'Download the new version',
  'update.restartNow': 'Restart now',
  'update.releasesPage': 'Releases page',
  'update.newest': 'Galleon {version} is the newest version',
  'update.steamBlocked':
    'Steam started Galleon, and it will not let a program restart itself. Quit Galleon and press ' +
    'Play again — the new version is already in place.',
  'update.noBuildForMachine': 'Release {version} has no build for this machine ({arch}).',
  'update.noVersionTag': 'The newest release has no version tag',
  'update.noBuildCommit':
    'This build carries no commit, so Galleon cannot tell it apart from the canary one.',
  'update.noCanaryCommit': 'The canary tag does not name a commit.',
  'update.nothingToDownload': 'There is no new version to download',
  'update.nothingToRestartInto': 'There is no downloaded version to restart into',
  'rollback.title': 'Go back to the build before?',
  'rollback.body':
    'This build of Galleon has closed by itself soon after starting, more than once in a row. The build you had before the last update is still here, and you can go back to it.',
  'rollback.running': 'Running now:',
  'rollback.previous': 'The build before:',
  'rollback.build': 'built {date}, commit {commit}',
  'rollback.steamQuits':
    'Going back closes Galleon. Press Play again in Steam to start the build before.',
  'rollback.keep': 'Keep this build',
  'rollback.goBack': 'Go back',
  'update.nothingToGoBackTo': 'There is no earlier build to go back to.',
  'update.devBuild': 'This is a development build, so Galleon will not replace it.',
  'update.notAppImage':
    'Galleon was not started from an AppImage, so it cannot replace itself. Download the new ' +
    'version from the releases page.',
  'update.cannotWrite':
    'Galleon cannot write to {dir}, so it cannot replace itself there. Move the AppImage ' +
    'somewhere you own, or download the new version from the releases page.',
  'update.noRoom': 'There is not enough room left on {dir} for the new version.',
  'update.githubResponded': 'GitHub responded {status}',
  'update.downloadFailed': 'Download failed: {url} responded {status}',

  // -- the installation itself ----------------------------------------------

  'system.updates': 'Updates',
  'system.romMixFolder': 'Galleon folder',
  'system.folderExplainer':
    'Settings, credentials, the download index, and any emulator Galleon installed. Move this ' +
    'folder to move the whole installation.',
  'system.folder': 'Folder',
  'system.folderHintEnv': 'Set by GALLEON_HOME, which wins over anything chosen here.',
  'system.folderHint':
    'Settings, saves and the offline library are copied. Games and installed emulators are not ' +
    'moved.',
  'system.moveAndRestart': 'Move and restart',
  'system.folderMoved': 'Galleon folder moved — restarting',
  'system.preflight': 'Pre-flight check',
  'system.flatpakAvailable': 'Flatpak available',
  'system.flathubSetUp': 'Flathub set up',
  'system.flathubOnFirstInstall': 'no — added on first install',
  'system.emulatorsInstalled': 'Emulators installed',
  'system.countOf': '{count} of {total}',
  'system.romsWritable': 'ROM folders writable',
  'system.freeSpace': 'Free space',
  'system.freeOf': '{free} free of {total} in {path}',
  'system.onLabelledVolume': 'On {label} ({mount}), {fsType}',
  'system.onVolume': 'On {mount}, {fsType}',
  'system.foundBy': 'Found by',
  'system.foundByBundled': "{name}: ES-DE's {rule} rule, {entry}",
  'system.foundByCustom': '{name}: custom_systems {rule} rule, {entry}',
  'system.foundByRoute': '{name}: {path}',
  'system.power': 'Power',
  'system.controller': 'Controller',
  'system.noController': 'none seen — press a button on it',
  'system.logFile': 'Log file',
  'system.allReady': 'Everything looks ready to play.',
  'system.rerunCheck': 'Re-run check',
  'system.checkedReady': 'Checked — everything looks ready to play',
  'system.checkedProblems_one': 'Checked — {count} thing to sort out',
  'system.checkedProblems_other': 'Checked — {count} things to sort out',

  'change.title': 'Change which emulator runs this?',
  'change.body': 'Each emulator keeps its own files, and nothing moves across when you change one:',
  'change.bios': 'BIOS files have to be installed again for the new emulator.',
  'change.gamesShared':
    'Games stay where they are — they are in Galleon’s own folder, which you point every emulator ' +
    'at.',
  'change.gamesPerEmulator':
    'Downloaded games stay in the old emulator’s folder and have to be downloaded again.',
  'change.saves': "Saves live in the old emulator's tree. Pull them from RomM after the change.",
  'change.confirm': 'Change it',
  'change.confirmNoAsk': "Change it, don't ask again",

  // -- what the pre-flight check reports ------------------------------------

  'diagnostics.noFlatpak':
    'flatpak is not installed, so Galleon cannot find or install the emulators that are ' +
    'distributed that way. Install it from your distribution, then re-run this check.',
  'diagnostics.noFlathub':
    'Flathub is not set up for your user, so there is nowhere to install the flatpak emulators ' +
    'from yet. Galleon adds it the first time you install one, or you can add it yourself with: ' +
    'flatpak remote-add --user --if-not-exists flathub ' +
    'https://dl.flathub.org/repo/flathub.flatpakrepo',
  'diagnostics.noEmulatorSuggest':
    'No emulator found. Install {name}, which covers most systems, from the Emulators screen.',
  'diagnostics.noEmulator': 'No emulator found. Install one from the Emulators screen.',
  'diagnostics.romsNotWritable':
    "{name}'s ROM folder {path} is not writable. Check its permissions, or that the drive it is " +
    'on is mounted.',
  'diagnostics.sharedFolder':
    "Games are downloaded to {path}. Add that folder to each emulator's own game directories, or " +
    'they will not list what Galleon has downloaded.',

  // -- failures the main process reports ------------------------------------

  'error.serverAddressEmpty': 'Server address is empty',
  'error.noServerConfigured': 'No RomM server configured',
  'error.cannotReach': 'Cannot reach {url}: {reason}',
  'error.httpNotHttps':
    '{url} did not answer, but {http} is a RomM server without encryption. Type the address with ' +
    'http:// to use it.',
  'error.nothingAnswered': 'Nothing answered at {url}: {reason}',
  'error.nothingAnsweredEither': 'Nothing answered at {https} or at {http}: {reason}',
  'error.notRomm': '{url} answered, but it is not a RomM server',
  'error.certificate':
    '{url} answered, but its certificate was refused: {reason}. Galleon does not switch to http ' +
    'for it; type http:// in front of the address only if you trust this network.',
  'error.neitherScheme': 'Tried {https} ({first}) and {http} ({second}).',
  'error.attemptNothing': 'nothing answered: {reason}',
  'error.attemptNotRomm': 'answered, but not as a RomM server',
  'error.notTestServer':
    'The self-test sends only to its own test server, so it did not send this {method} request.',
  'error.readOnly':
    'The self-test only reads from the server, so it did not send this {method} request.',
  'error.savesNotFetched_one': '{count} save could not be fetched from RomM.',
  'error.savesNotFetched_other': '{count} saves could not be fetched from RomM.',
  'error.savesNotSent_one': '{count} save could not be sent to RomM.',
  'error.savesNotSent_other': '{count} saves could not be sent to RomM.',
  'error.serverTimedOut': 'The RomM server at {url} did not answer in time.',
  'error.serverTooOld':
    'This RomM server is version {version}. Galleon needs {minimum} or newer — please update it.',
  'error.notAuthorised': 'Not authorised — sign in again',
  'error.permissionDenied': 'Permission denied: {detail}',
  'error.rommReturned': 'RomM returned {status}: {detail}',
  'error.wrongCredentials': 'Wrong username or password',
  'error.sessionExpired': 'Session expired — sign in again',
  'error.downloadInterrupted':
    'The transfer from RomM kept breaking off after {received} of {total}.',
  'error.power': 'The machine refused: {reason}',
  'error.powerUnavailable': 'This machine cannot be asked to do that.',
  'error.noRoom': 'Not enough room: {needed} needed, {free} free in {path}.',
  'error.unsafeName': '{name} is not a name Galleon will write to disk.',
  'error.downloadNotPublished':
    '{name} is not the file that was published. It has been deleted rather than installed.',
  'error.downloadCorrupt': 'What arrived is not the file RomM holds, so it has been discarded',
  'error.emptyResponseBody': 'RomM returned an empty response body',
  'error.transferEndedEarly':
    'The download ended before the whole file arrived. It will pick up where it left off.',
  'error.saveEndedEarly': 'Only part of {name} arrived from RomM, so it was left alone.',
  'error.saveBadTime': "A save's time could not be read ({value}), so it was not compared.",
  'error.saveNotBackedUp': '{name} could not be copied aside first, so it was left as it was.',
  'error.saveIsFolder': '{name} is a folder on this device, so no file was written over it.',
  'error.saveTreeTooLarge': 'This save folder is too large to send as one archive.',
  'error.emptyAssetBody': 'Empty asset body',
  'error.credentialsRequired': 'Username and password are required',
  'error.tokenRequired': 'An API token is required',
  'error.noRommixSignin': 'There is no RomMix sign-in to use here. Pair this device instead.',
  'error.couldNotSignIn': 'Could not sign in',

  'error.notDownloadedForEmulator':
    'That ROM is not downloaded for the emulator this platform uses',
  'error.notDownloadedYet': 'That ROM is not downloaded yet',
  'error.cardNotInserted': 'That game is on a card that is not inserted',
  'error.downloadWaitsForCard': 'Waiting for the card: insert it, then resume this download',
  'error.libraryMoveBusy':
    'The library cannot move while a game is downloading: let the downloads finish, or pause them',
  'error.libraryMoveInside': 'That folder is inside the library: choose one outside it',
  'error.libraryMoveNoRoom': 'There is not enough room in {path} for the games',
  'error.libraryFolderNotWritable': 'Galleon cannot write to {path}',
  'error.libraryMoveIncomplete':
    'The copy of {name} came out incomplete, so it was left where it was',
  'error.downloadedForOther':
    'This copy was downloaded for a different emulator. Download it again for the one this ' +
    'platform now uses.',
  'error.noEmulatorForSystem': 'No installed emulator can run "{system}".',
  'error.noEmulatorInstallOne':
    'No installed emulator can run "{system}". Install {name}, then try again.',
  'error.noFolderMapping':
    'Galleon does not know which folder "{platform}" maps to. Add "{slug}" to systemOverrides ' +
    'in settings.json.',
  'error.noRomFolder': 'Galleon does not know where {name} keeps its games',

  'error.unknownEmulator': 'Galleon does not know an emulator called {id}',
  'error.emulatorNotInstalled': '{name} is not installed',
  'error.cannotInstall': 'Galleon cannot install {name} for you',
  'error.assetNotRunnable': '{asset} is not something Galleon can run',
  'error.assetWrongArch': '{asset} is not built for this machine ({arch})',
  'error.notAFlatpak': '{name} is not distributed as a flatpak',

  'error.rootMustBeAbsolute': 'The Galleon folder must be an absolute path',
  'error.romMixHomeSet':
    'GALLEON_HOME is set, and it overrides the folder chosen here. Unset it and restart Galleon to ' +
    'move the folder from Settings.',
  'error.startOnBootNotFromSteam':
    'Start on boot is only available when Galleon is started from Steam',
  'error.startOnBootFailed': 'Cannot change Start on boot: {reason}',
  'error.onlyWebAddresses': 'Galleon only opens web addresses',

  'error.biosListFailed': 'Cannot read the BIOS files on the server: {reason}',
  'error.biosGone': 'That BIOS file is no longer on the server',
  'error.biosUnverified': '{name} is not verified by RomM, so it was not installed',
  'error.biosNowhere': 'Galleon has nowhere to put that BIOS file',

  'error.assetGone': '{file} is no longer there to delete',
  'error.assetNotLocal': '{file} is not on this device to delete',
  'error.assetNotRemote': '{file} is not on RomM to delete',

  'error.emptyArchive': '{name} arrived as an archive with nothing in it.',
  'error.cannotOpenArchive': 'Cannot open archive',
  'error.badZipEntry': 'Bad zip entry',
  'error.releasesResponded': '{api} responded {status}',
  'error.assetDownloadFailed': 'Download failed: {url} responded {status}',
  'error.noAppImageInArchive': '{archive} holds no AppImage',

  // -- starting a game ------------------------------------------------------

  'launch.installingCore': 'Installing the {core} core…',
  'launch.installingCorePercent': 'Installing the {core} core… {percent}%',
  'launch.alreadyRunning': 'A game is already running',
  'launch.cannotRunSystem':
    '{emulator} cannot run "{system}". Pick another emulator for this platform on the ' +
    'Emulators screen, or install one that covers it.',
  'launch.launcherMissing':
    '{emulator} has no launcher installed for "{system}". Add one from {emulator}, or pick ' +
    'another emulator for this platform on the Emulators screen.',
  'launch.stoppedBeforeStart': 'Stopped before the game started',
  'launch.checkingSave': 'Checking the save…',
  'launch.downloadingSave': 'Downloading the save…',
  'launch.launching': 'Launching…',
  'steam.notInstalled': 'That Steam game is no longer installed.',
  'steam.addSteamRunning':
    'Steam is running, and it rewrites its shortcut list when it quits. Quit Steam (Steam > Exit), then run this again. Nothing was changed.',
  'steam.addNoSteamUser':
    'No Steam user was found. Open Steam once and sign in, then run this again. Nothing was changed.',
  'steam.addDone_one': 'Galleon is in Steam for {count} Steam user.',
  'steam.addDone_other': 'Galleon is in Steam for {count} Steam users.',
  'steam.addUnreadable_one':
    '{count} Steam shortcut list could not be read exactly, so it was left as it was.',
  'steam.addUnreadable_other':
    '{count} Steam shortcut lists could not be read exactly, so they were left as they were.',
  'steam.addNext': 'Open Steam: Galleon is in your library.',
  'steam.addBackups':
    'The lists it changed were copied beside themselves first, as shortcuts.vdf.galleon-backup-*.',
  'steam.addFailed':
    'Adding Galleon to Steam stopped: {reason}. Each list already changed has a backup beside it.',
  'launch.badLaunchFile':
    "The emulator's launch file {name} cannot be written: it is not a plain file name",
  'launch.badSettingsFile':
    "The emulator's settings file {name} cannot be changed: it is outside the emulator's config folder",
  'launch.syncWarning': 'Save sync warning: {details}',
  'launch.hardcoreHeldBack':
    'RetroAchievements hardcore mode is on, so settings it does not allow were left out of this game.',
  'launch.shaderMissing':
    'A shader set for this game could not be found, so it played without one.',
  'launch.shaderFailed': 'A shader set for this game failed to load, so it played without one.',
  'launch.couldNotStartEmulator': 'Could not start the emulator: {reason}',
  'launch.couldNotStartNamed': 'Could not start {name}: {reason}',
  'launch.emulatorCrashed': 'The emulator was killed part-way through ({signal}).',
  'launch.emulatorReported': 'The emulator reported: {detail}',
  'launch.quitImmediatelyDetail': 'The emulator quit immediately: {detail}',
  'launch.quitImmediately': 'The emulator quit immediately.',
  'launch.quitImmediatelySignal': 'The emulator was killed immediately ({signal}).',
  'launch.quitImmediatelyCode': 'The emulator quit immediately (code {code}).',
  'launch.emulatorQuitDetail': '{name} quit immediately: {detail}',
  'launch.emulatorQuitCode': '{name} quit immediately (code {code}).',

  'core.noneForMachine':
    "No {core} core is published for this machine. Install it from the emulator's own Online " +
    'Updater.',
  'core.downloadFailed': 'Could not download the {core} core: {url} responded {status}',
  'core.missingFile': 'The {core} download did not contain {file}',

  'host.addingFlathub': 'Adding the Flathub remote…',
  'host.flathubFailed':
    'Could not add the Flathub remote. Add it by hand with: flatpak remote-add --user ' +
    '--if-not-exists {remote} {repo}',
  'host.suspiciousAppId': 'Refusing to install a suspicious app id: {appId}',
  'host.flatpakFailed': 'Could not run flatpak: {reason}'
}
