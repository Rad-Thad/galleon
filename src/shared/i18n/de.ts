import type { Catalog } from './catalog.ts'

/**
 * RomMix auf Deutsch.
 *
 * Als `Catalog` deklariert: ein Eintrag, der in `en.ts` hinzukommt und hier
 * vergessen wird, scheitert am Typecheck, statt auf dem Bildschirm still auf
 * Englisch zu erscheinen.
 *
 * Eigennamen bleiben stehen — RomM, RomMix, Flatpak, Flathub, AppImage, BIOS —
 * und ebenso jede Beschriftung, die der Nutzer in einem anderen Programm sucht:
 * „Tools → Install Firmware“ steht so in einem Menü, das englisch bleibt.
 *
 * Angesprochen wird gesiezt, weil RomMix vom Sofa aus bedient wird und der Ton
 * überall gleich sein soll.
 */
export const de: Catalog = {
  // -- gemeinsame Wörter ----------------------------------------------------

  'action.back': 'Zurück',
  'action.cancel': 'Abbrechen',
  'action.cancelDownload': 'Download abbrechen',
  'action.pause': 'Pausieren',
  'action.resume': 'Fortsetzen',
  'action.close': 'Schließen',
  'action.keep': 'Behalten',
  'action.delete': 'Löschen',
  'action.next': 'Weiter',
  'action.select': 'Auswählen',
  'action.open': 'Öffnen',
  'action.search': 'Suchen',
  'action.navigate': 'Navigieren',
  'action.menu': 'Menü',
  'action.type': 'Tippen',
  'keyboard.shift': 'Umschalt',
  'keyboard.space': 'Leertaste',
  'keyboard.delete': 'Löschen',
  'keyboard.done': 'Fertig',
  'keyboard.help': '{a} tippt die Taste, {b} löscht, {start} beendet.',
  'action.install': 'Installieren',
  'action.installAll': 'Alle installieren',
  'action.reinstall': 'Neu installieren',
  'action.uninstall': 'Deinstallieren',
  'action.download': 'Herunterladen',
  'action.tryAgain': 'Erneut versuchen',
  'action.trying': 'Neuer Versuch…',
  'action.checking': 'Prüfung…',
  'action.installing': 'Installation…',
  'action.starting': 'Start…',
  'action.expand': 'Ausklappen',
  'action.collapse': 'Einklappen',
  'action.moveUp': 'Nach oben',
  'action.moveDown': 'Nach unten',
  'action.previousTab': 'Vorheriger Tab',
  'action.nextTab': 'Nächster Tab',
  'action.rowActions': 'Aktionen der Zeile',
  'action.openInBrowser': 'Im Browser öffnen',

  'value.on': 'An',
  'value.off': 'Aus',
  'value.yes': 'ja',
  'value.no': 'nein',
  'value.yesTitle': 'Ja',
  'value.noTitle': 'Nein',
  'value.auto': 'Auto',
  'value.none': 'Keiner',
  'value.unknown': 'unbekannt',
  'value.never': 'nie',
  'value.notConfigured': 'Nicht eingerichtet',
  'value.progressBytes': '{received} von {total}',
  'value.progressFiles': 'Datei {done} von {total}',

  'key.enter': 'Enter',
  'key.esc': 'Esc',

  // -- das Gerüst der Anwendung ---------------------------------------------

  'nav.home': 'Start',
  'nav.library': 'Bibliothek',
  'nav.collections': 'Sammlungen',
  'nav.downloads': 'Downloads',
  'nav.emulators': 'Emulatoren',
  'nav.bios': 'BIOS',
  'nav.settings': 'Einstellungen',

  'app.notConnected': 'Nicht verbunden',
  'app.offline': 'Offline',
  'app.offlineNotice': 'Galleon ist im Offline-Modus — der RomM-Server ist nicht erreichbar.',
  'app.loading': 'Wird geladen',
  'app.qrCode': 'QR-Code',
  'app.credit': 'Mit {heart} entwickelt von leclercb',
  'app.version': 'v{version} · {channel}',
  'app.buildVersion': 'v{version} · {commit} · {channel}',
  'app.quitTitle': 'Galleon beenden?',
  'app.stay': 'Bleiben',
  'app.sleep': 'Ruhezustand',
  'app.restartMachine': 'Neu starten',
  'app.turnOff': 'Ausschalten',
  'app.quit': 'Beenden',
  'app.quitRomMix': 'Galleon beenden',
  'app.backToSteam': 'Zurück zu Steam',
  'app.switchToDesktop': 'Zum Desktop wechseln',
  'app.gettingReady': 'Wird vorbereitet',
  'app.gameRunning': 'Spiel läuft',
  'app.emulatorHasFocus': 'Der Emulator hat den Fokus. Beenden Sie ihn, um zurückzukommen.',
  'app.emulatorRunning': '{name} läuft',
  'app.holdToClose': '{key} gedrückt halten, um ihn von hier aus zu schließen.',
  'app.closeEmulator': 'Emulator schließen',
  'app.playingOnSteam': 'Läuft über Steam',
  'app.steamHasFocus': '{name} läuft in Steam. Beenden Sie es dort und kommen Sie dann zurück.',
  'app.holdToReturn': 'Halten Sie {key}, um zu Galleon zurückzukehren.',
  'app.backToGalleon': 'Zurück zu Galleon',
  'app.notClosing':
    'Er hat sich nicht geschlossen. Ihn zu erzwingen verliert alles, was er nicht gespeichert hat.',
  'app.holdToForce': '{key} erneut gedrückt halten, um ihn zu erzwingen.',
  'app.forceClose': 'Schließen erzwingen',
  'app.askingEmulatorToQuit': 'Der Emulator wird zum Beenden aufgefordert…',
  'app.cancelLaunch': 'Abbrechen',
  'app.holdToCancel': '{key} gedrückt halten, um abzubrechen.',
  'app.cancellingLaunch':
    'Wird abgebrochen. Ein Spielstand, der gerade geschrieben wird, wird zuerst fertig…',
  'app.closingEmulatorNow': 'Wird jetzt geschlossen…',
  'app.couldNotClose': 'Es läuft noch. Galleon hat keine andere Möglichkeit, es zu schließen.',

  // -- Benachrichtigungen des Gerüsts ---------------------------------------

  'toast.updateAvailable': 'Galleon {version} ist verfügbar',
  'toast.updateAvailableSettings': 'Galleon {version} ist verfügbar — siehe Einstellungen',
  'toast.updateReadyRestart': 'Galleon {version} ist bereit — zum Verwenden neu starten',
  'toast.updateReadyQuit': 'Galleon {version} ist bereit — beenden und wieder starten',
  'toast.downloadComplete': 'Download abgeschlossen',
  'toast.downloadPaused': 'Download pausiert',
  'toast.downloadWaitingForServer': 'Wartet auf die Rückkehr von RomM',
  'toast.downloadResumed': 'Download fortgesetzt',
  'toast.downloadRequeued': 'Zurück in der Warteschlange',
  'toast.downloadCancelled': 'Download abgebrochen',
  'toast.adoptedOne': 'War schon auf der Platte — zu Ihrer Bibliothek hinzugefügt',
  'toast.adoptedMany_one':
    '{count} Spiel war schon auf der Platte — zu Ihrer Bibliothek hinzugefügt',
  'toast.adoptedMany_other':
    '{count} Spiele waren schon auf der Platte — zu Ihrer Bibliothek hinzugefügt',

  // -- die veröffentlichte Demo ---------------------------------------------

  'demo.notAvailable': 'In der Web-Vorschau nicht verfügbar',
  'demo.noEmulator': 'In der Web-Vorschau gibt es keinen Emulator',
  'demo.noFirmware': 'Firmware nicht gefunden',
  'demo.nothingToReplace': 'Dies ist die Web-Vorschau, hier gibt es nichts zu ersetzen.',
  'demo.nothingChecked': 'Dies ist die Web-Vorschau: geprüft wurde in Wirklichkeit nichts.',
  'demo.connectionClosed':
    'Der Server hat die Verbindung geschlossen, bevor die Datei vollständig war.',
  'demo.variantFaster': 'schneller, weniger genau',
  'demo.variantDefault': 'die Wahl von Galleon',
  'demo.title': 'Galleon — Demo',
  'demo.description':
    'Die Oberfläche von Galleon, auf der Homebrew-Bibliothek der öffentlichen Demo von RomM. Weder ' +
    'ein Server noch ein Emulator ist beteiligt, und es wird nichts heruntergeladen.',

  // -- Ersteinrichtung ------------------------------------------------------

  'setup.stepOf': 'Schritt {step} von {total}',
  'setup.interfaceTitle': 'Wie soll Galleon aussehen?',
  'setup.interfaceSubtitle':
    'Sprache, Farben und Größe. Alles lässt sich später in den Einstellungen ändern.',
  'setup.scaleHint': 'Die ganze Oberfläche, nicht nur der Text.',
  'setup.storageTitle': 'Wohin sollen heruntergeladene Spiele?',
  'setup.storageSubtitle':
    'Wohin jede ROM landet. Jetzt leichter zu beantworten als mit Spielen, die schon auf der ' +
    'Platte liegen.',

  // -- Einstellungen, die der Assistent mitbenutzt --------------------------

  'control.scale': 'Skalierung',
  'storage.label': 'Wohin heruntergeladene Spiele kommen',
  'storage.hintShared':
    'Ein Ordner für alles. Jeder Emulator muss einmal darauf gezeigt werden. Ein ' +
    'Emulatorwechsel verschiebt nichts, und ein Spiel kann geladen werden, bevor etwas ' +
    'installiert ist, das es ausführt.',
  'storage.hintPerEmulator':
    'Der eigene ROM-Ordner jedes Emulators, damit Spiele in seiner Liste auftauchen, wenn Sie ihn ' +
    'selbst starten. Ein Emulatorwechsel für eine Plattform bedeutet, ihre Spiele erneut ' +
    'herunterzuladen.',
  'storage.toEmulatorTitle': 'Spiele im Ordner des jeweiligen Emulators halten?',
  'storage.toEmulatorBody':
    'Downloads gehen dann in den ROM-Ordner des Emulators, der ihre Plattform ausführt. Das ist ' +
    'es, was sie in dessen eigene Spieleliste bringt, wenn Sie ihn selbst starten — und was sie ' +
    'an ihn bindet:',
  'storage.toEmulatorChange':
    'Ein Emulatorwechsel für eine Plattform lässt ihre Spiele im Ordner des alten zurück. Galleon ' +
    'zählt sie nicht mehr als heruntergeladen und bietet sie erneut an.',
  'storage.toEmulatorMissing':
    'Ein Spiel lässt sich nicht für eine Plattform herunterladen, für die noch kein Emulator ' +
    'installiert ist.',
  'storage.toEmulatorExisting':
    'Spiele, die bereits im Galleon-Ordner liegen, bleiben dort und werden erneut angeboten; ' +
    'schalten Sie zurück, tauchen sie wieder auf.',
  'storage.toEmulatorKeep': 'Einen Ordner behalten',
  'storage.toEmulatorConfirm': 'Ordner des jeweiligen Emulators verwenden',
  'storage.toSharedTitle': 'Alle Spiele in einem Ordner halten?',
  'storage.toSharedBody':
    'Downloads gehen dann in den eigenen ROM-Ordner von Galleon — einen Ordner, den kein Emulator ' +
    'liest, solange man es ihm nicht sagt:',
  'storage.toSharedSetup':
    'Fügen Sie diesen Ordner den Spieleverzeichnissen jedes Emulators hinzu, sonst listen sie ' +
    'nicht, was Galleon heruntergeladen hat. Die Startklar-Prüfung nennt den Ordner.',
  'storage.toSharedFree':
    'Ein Emulatorwechsel für eine Plattform verschiebt dann nichts und lädt nichts erneut, und ein ' +
    'Spiel lässt sich herunterladen, bevor überhaupt etwas installiert ist, das es startet.',
  'storage.toSharedExisting':
    'Spiele, die bereits im Ordner eines Emulators liegen, bleiben dort und werden erneut ' +
    'angeboten; schalten Sie zurück, tauchen sie wieder auf.',
  'storage.toSharedKeep': 'Ordner des jeweiligen Emulators behalten',
  'storage.toSharedConfirm': 'Einen Ordner verwenden',
  'storage.optionEmulator': 'Ordner des jeweiligen Emulators',
  'storage.optionRomMix': 'Galleon-Ordner',

  // -- Verbinden ------------------------------------------------------------

  'connect.rommixTitle': 'Die RomM-Anmeldung von RomMix verwenden',
  'connect.rommixSubtitle':
    'RomMix ist auf diesem Gerät bereits bei {address} angemeldet. Galleon kann diese Anmeldung übernehmen, ganz ohne Kopplung.',
  'connect.rommixUse': 'Diese Anmeldung verwenden',
  'connect.rommixDecline': 'Anders anmelden',
  'connect.title': 'Mit RomM verbinden',
  'connect.subtitle': 'Richten Sie Galleon auf Ihren RomM-Server.',
  'connect.serverAddress': 'Serveradresse',
  'connect.serverAddressHint': 'Dieselbe Adresse wie für die Weboberfläche von RomM.',
  'connect.howSignIn': 'Wie möchten Sie sich anmelden?',
  'connect.modeDevice': 'Dieses Gerät koppeln',
  'connect.modeToken': 'API-Token',
  'connect.modePassword': 'Benutzername und Passwort',
  'connect.deviceExplainer':
    'Galleon zeigt einen kurzen Code, den Sie in RomM in einem Browser bestätigen. Kein ' +
    'Passwort am Fernseher.',
  'connect.tokenHint': 'Legen Sie eines in RomM unter Administration → Client tokens an.',
  'connect.username': 'Benutzername',
  'connect.password': 'Passwort',
  'connect.contacting': 'Server wird kontaktiert…',
  'connect.startPairing': 'Kopplung starten',
  'connect.connecting': 'Verbindung…',
  'connect.connect': 'Verbinden',
  'connect.connectedAs': 'Mit RomM verbunden als {user}',
  'connect.connectedOverHttp': 'Über http verbunden (unverschlüsselt)',
  'connect.someone': 'Benutzer',
  'connect.pairTitle': 'Dieses Gerät bestätigen',
  'connect.pairExplainer':
    'Öffnen Sie die Adresse unten in einem Browser, in dem Sie bereits bei RomM angemeldet sind, oder scannen Sie den Code mit einem Telefon, das es ist, und bestätigen Sie den hier gezeigten Code.',
  'connect.pairOpen': 'Im Browser öffnen',
  'connect.pairExpiresIn': 'Code läuft ab in',
  'connect.pairTimeLeft': '{minutes} Min. {seconds} Sek.',
  'connect.pairDenied':
    'Die Kopplung wurde in RomM abgelehnt. Starten Sie neu, um einen neuen Code zu erhalten.',
  'connect.pairExpired': 'Der Kopplungscode ist abgelaufen. Versuchen Sie es erneut.',
  'connect.pairNewCode': 'Neuen Code anfordern',

  // -- Start ----------------------------------------------------------------

  'home.continuePlaying': 'Weiterspielen',
  'home.readyToPlay': 'Spielbereit',
  'home.savesUploaded': 'Alle Spielstände hochgeladen',
  'home.savesWaiting': 'Spielstände warten aufs Hochladen',

  'decky.notRunning': 'Galleon läuft nicht.',
  'decky.unreachable': 'Galleon läuft, hat aber nicht geantwortet.',
  'decky.playing': 'Im Spiel',
  'decky.nothingPlaying': 'Kein Spiel läuft',
  'decky.downloads_one': '{count} Download, {percent} %',
  'decky.downloads_other': '{count} Downloads, {percent} %',
  'decky.savesOff': 'Hochladen von Spielständen ist aus',
  'decky.offline': 'RomM ist nicht erreichbar',
  'decky.quitGame': 'Spiel beenden',
  'decky.quitting': 'Spiel wird beendet …',
  'decky.nothingToQuit': 'Es lief kein Spiel.',
  'decky.setup': 'Einrichtung',
  'decky.install': 'Galleon installieren oder aktualisieren',
  'decky.installNightly': 'Nightly-Version installieren',
  'decky.installing': 'Galleon wird installiert … Das kann einige Minuten dauern.',
  'decky.installed': 'Galleon ist installiert.',
  'decky.installFailed': 'Die Installation wurde nicht abgeschlossen: {reason}',
  'decky.addToSteam': 'Galleon zu Steam hinzufügen',
  'decky.steamAdded': 'Galleon ist in deiner Steam-Bibliothek.',
  'decky.steamRepaired': 'Galleons Verknüpfung in Steam ist aktuell.',
  'decky.steamFailed': 'Steam hat die Verknüpfung nicht übernommen.',
  'decky.notInstalled': 'Installiere zuerst Galleon.',

  'home.favourites': 'Favoriten',
  'home.recentlyAdded': 'Zuletzt hinzugefügt',
  'home.empty':
    'Ihre RomM-Bibliothek sieht leer aus. Legen Sie ROMs auf dem Server ab und starten Sie einen ' +
    'Scan.',
  'home.emptyOffline': 'Auf dieses Gerät wurde noch nichts heruntergeladen.',
  'home.pressToOpen': '{key} drücken zum Öffnen',

  // -- Bibliothek -----------------------------------------------------------

  'library.title': 'Bibliothek',
  'library.browseAll': 'Alles auf Ihrem RomM-Server.',
  'library.count_one': '{count} Spiel',
  'library.count_other': '{count} Spiele',
  'library.countOnPlatform_one': '{count} Spiel auf {platform}',
  'library.countOnPlatform_other': '{count} Spiele auf {platform}',
  'library.searchPlaceholder': 'Spieltitel…',
  'library.searchHint': '{key} drücken, um hierher zu springen, Esc zum Verlassen des Feldes.',
  'library.allPlatforms': 'Alle Plattformen',
  'library.scopeLabel': 'Anzeigen:',
  'library.searchLabel': 'Suche:',
  'library.platformLabel': 'Plattform:',
  'library.scopeAll': 'Alle Spiele',
  'library.scopeDownloaded': 'Nur heruntergeladene',
  'library.noneDownloaded': 'Noch keine Spiele heruntergeladen.',
  'library.platformChip': '{name} ({count})',
  'library.steamPlatform': 'Steam',
  'library.noMatches': 'Kein Spiel passt zu dieser Suche.',
  'library.thatIsAll_one': 'Das ist das einzige.',
  'library.thatIsAll_other': 'Das war alles: {count} insgesamt.',
  'library.downloadedMark': 'Heruntergeladen',
  'library.versions_one': '{count} Fassung',
  'library.versions_other': '{count} Fassungen',
  'versions.current': 'Aktuelle Fassung',

  // -- die eigenen Regale des Nutzers auf RomM -------------------------------

  'collections.mine': 'Sammlungen',
  'collections.derived': 'Virtuelle Sammlungen',
  'collections.count_one': '{count} Sammlung',
  'collections.count_other': '{count} Sammlungen',
  'collections.openExpand': 'Öffnen · Ausklappen',
  'collections.subtitle':
    'Sammlungen, die Sie auf RomM angelegt haben, und die, die RomM selbst bildet.',
  'collections.empty': 'Noch keine Sammlungen auf Ihrem RomM-Server.',
  'collections.emptyShelf': 'Nichts in dieser Sammlung.',
  'status.button': 'Fortschritt',
  'status.dialogTitle': 'Wie weit sind Sie?',
  'status.none': 'Nicht angegeben',
  'status.incomplete': 'Wird gespielt',
  'status.finished': 'Durchgespielt',
  'status.completed_100': 'Vollständig abgeschlossen',
  'status.retired': 'Aufgegeben',
  'status.never_playing': 'Nichts für mich',
  'status.set': 'Als „{status}“ markiert',
  'status.cleared': 'Fortschritt gelöscht',
  'collections.button': 'Sammlungen',
  'collections.dialogTitle': 'In welchen Sammlungen?',
  'collections.none':
    'Sie haben auf RomM noch keine Sammlungen. Legen Sie dort eine an, dann erscheint sie hier.',
  'collections.on': 'Drin',
  'collections.off': 'Hinzufügen',
  'collections.add': 'Zu dieser Sammlung hinzufügen',
  'collections.remove': 'Aus dieser Sammlung entfernen',

  // -- Downloads ------------------------------------------------------------

  'downloads.onDisk_one': '{count} Spiel auf der Platte · {size}',
  'downloads.onDisk_other': '{count} Spiele auf der Platte · {size}',
  'downloads.now': 'Jetzt laden',
  'downloads.next': 'Als Nächstes laden',
  'downloads.notResumable': 'nicht fortsetzbar',
  'downloads.waitingForServer': 'wartet auf den Server',
  'downloads.stalled': 'stockt',
  'downloads.leftSeconds': 'noch {seconds} Sek.',
  'downloads.leftMinutes': 'noch {minutes} Min. {seconds} Sek.',
  'downloads.leftHours': 'noch {hours} Std. {minutes} Min.',
  'downloads.state.paused': 'Pausiert',
  'downloads.state.stalled': 'Wartet auf RomM',
  'downloads.state.queued': 'Wartet',
  'downloads.state.downloading': 'Lädt herunter',
  'downloads.state.checking': 'Wird geprüft',
  'downloads.state.extracting': 'Entpackt',
  'downloads.state.installing': 'Wird installiert',
  'downloads.state.done': 'Installiert',
  'downloads.state.error': 'Fehlgeschlagen',
  'downloads.state.cancelled': 'Abgebrochen',
  'downloads.sort.recent': 'Zuletzt hinzugefügt',
  'downloads.sort.largest': 'Größte zuerst',
  'downloads.sort.name': 'Name',
  'downloads.tabActivity': 'Aktivität',
  'downloads.tabDevice': 'Auf diesem Gerät',
  'downloads.checkingTitle': 'Ihre Bibliothek wird geprüft',
  'downloads.checkedOf': '{checked} von {total} Spielen geprüft',
  'downloads.askingRomM': 'RomM wird gefragt, was Sie haben…',
  'downloads.checkExplainer':
    'Jedes Spiel auf dem Server wird mit dem Ordner verglichen, in den es installiert würde.',
  'downloads.nothingTransferring':
    'Nichts wird übertragen. Wählen Sie ein Spiel und drücken Sie Herunterladen.',
  'downloads.recent': 'Zuletzt',
  'downloads.clearFinished': 'Abgeschlossene entfernen',
  'downloads.cleared_one': '{count} abgeschlossene Übertragung entfernt',
  'downloads.cleared_other': '{count} abgeschlossene Übertragungen entfernt',
  'downloads.driveFree': '{free} frei',
  'downloads.driveOf': 'von {total}',
  'downloads.sortBy': 'Sortierung: {mode}',
  'downloads.groupBySystem': 'Nach System gruppieren: {value}',
  'downloads.syncWithDisk': 'Mit der Platte abgleichen',
  'downloads.nothingDownloaded':
    'Noch nichts heruntergeladen. Wählen Sie ein Spiel und drücken Sie Herunterladen.',
  'downloads.showMore': '{count} weitere von {total} anzeigen',
  'downloads.openExpand': 'Öffnen · Ausklappen',
  'downloads.groupMeta_one': '{count} Spiel · {size}',
  'downloads.groupMeta_other': '{count} Spiele · {size}',
  'downloads.fileCount_one': '{count} Datei',
  'downloads.fileCount_other': '{count} Dateien',
  'downloads.syncFound_one': '{count} auf der Platte gefunden',
  'downloads.syncFound_other': '{count} auf der Platte gefunden',
  'downloads.syncRemoved_one': '{count} nicht mehr vorhanden',
  'downloads.syncRemoved_other': '{count} nicht mehr vorhanden',
  'downloads.syncUnchanged_one': '{count} Spiel geprüft — nichts hat sich geändert',
  'downloads.syncUnchanged_other': '{count} Spiele geprüft — nichts hat sich geändert',
  'downloads.uninstalled': 'Deinstalliert',

  'uninstall.title': 'Dieses Spiel deinstallieren?',
  'uninstall.body':
    'Das Spiel wird aus {folder} gelöscht. Ihre Spielstände auf RomM bleiben erhalten.',
  'uninstall.freeing': 'Deinstallieren und {size} freigeben',

  // -- BIOS -----------------------------------------------------------------

  'bios.allInPlace': 'Jede Galleon bekannte BIOS-Datei liegt an ihrem Platz.',
  'bios.missingSummary_one': '{count} Datei fehlt, {fetchable} davon auf Ihrem RomM-Server',
  'bios.missingSummary_other': '{count} Dateien fehlen, {fetchable} davon auf Ihrem RomM-Server',
  'bios.explainer':
    'BIOS-Dateien kommen von Ihrem RomM-Server. Laden Sie sie dort unter einer Plattform hoch, ' +
    'und Galleon kopiert sie in den Emulator, der sie ausführt. Von anderswo kommt nichts.',
  'bios.nothingToInstall': 'Nichts zu installieren',
  'bios.recheck': 'Erneut prüfen',
  'bios.noPlatforms': 'Noch keine Plattformen auf Ihrem RomM-Server.',
  'bios.installingTitle': 'BIOS-Dateien werden installiert',
  'bios.workingOut': 'Es wird ermittelt, was fehlt…',
  'bios.checkedAllInPlace': 'Geprüft — jede BIOS-Datei liegt an ihrem Platz',
  'bios.checkedMissing_one': 'Geprüft — {count} Datei fehlt weiterhin',
  'bios.checkedMissing_other': 'Geprüft — {count} Dateien fehlen weiterhin',
  'bios.fileInstalled': '{file} installiert',
  'bios.syncInstalled_one': '{count} installiert',
  'bios.syncInstalled_other': '{count} installiert',
  'bios.syncFailed_one': '{count} fehlgeschlagen',
  'bios.syncFailed_other': '{count} fehlgeschlagen',
  'bios.syncUnavailable_one': '{count} nicht auf dem Server',
  'bios.syncUnavailable_other': '{count} nicht auf dem Server',
  'bios.syncUnverified_one': '{count} ungeprüft, selbst zu installieren',
  'bios.syncUnverified_other': '{count} ungeprüft, selbst zu installieren',
  'bios.groupMeta_one': '{installed} von {count} Datei an ihrem Platz',
  'bios.groupMeta_other': '{installed} von {count} Dateien an ihrem Platz',
  'bios.statusUnknown': 'Unbekannt',
  'bios.statusMissing_one': '{count} fehlt',
  'bios.statusMissing_other': '{count} fehlen',
  'bios.statusReady': 'Bereit',
  'bios.itemInstalled': 'Installiert',
  'bios.itemRequired': 'Erforderlich',
  'bios.itemOptional': 'Optional',
  'bios.itemVerified': 'Geprüft',
  'bios.unverifiedTitle': 'Ungeprüftes BIOS installieren?',
  'bios.unverifiedBody':
    'RomM konnte {file} keinem bekannten, intakten Dump zuordnen. Ein falscher oder beschädigter Dump kann verhindern, dass Spiele starten. Installiere ihn nur, wenn du seiner Herkunft vertraust.',
  'bios.unverifiedInstall': 'Trotzdem installieren',
  'bios.uploadedForPlatform': 'Auf RomM für diese Plattform hochgeladen',
  'bios.notOnServer': 'Nicht auf Ihrem Server',

  // Was jede BIOS-Datei ist, in der Zeile unter ihrem Namen.

  'bios.note.scph5500': 'PlayStation-BIOS — Japan',
  'bios.note.scph5501': 'PlayStation-BIOS — Nordamerika',
  'bios.note.scph5502': 'PlayStation-BIOS — Europa',
  'bios.note.saturnBios': 'Saturn-BIOS, unter dem Namen, den die meisten Kerne lesen',
  'bios.note.sega101': 'Saturn-BIOS — Japan',
  'bios.note.mpr17933': 'Saturn-BIOS — Nordamerika und Europa',
  'bios.note.segaCdU': 'Sega-CD-BIOS — Nordamerika',
  'bios.note.segaCdE': 'Mega-CD-BIOS — Europa',
  'bios.note.segaCdJ': 'Mega-CD-BIOS — Japan',
  'bios.note.dcBoot': 'Dreamcast-Boot-ROM',
  'bios.note.dcFlash': 'Dreamcast-Flash, enthält Uhr und Region',
  'bios.note.syscard3': 'PC Engine CD System Card 3',
  'bios.note.neogeo': 'Neo-Geo-BIOS-Satz',
  'bios.note.neocd': 'Neo-Geo-CD-BIOS — CDZ-Modell',
  'bios.note.disksys': 'Famicom-Disk-System-BIOS',
  'bios.note.gbaBios': 'Game-Boy-Advance-BIOS — erhöht die Genauigkeit',
  'bios.note.ndsBios7': 'Nintendo-DS-ARM7-BIOS',
  'bios.note.ndsBios9': 'Nintendo-DS-ARM9-BIOS',
  'bios.note.ndsFirmware': 'Nintendo-DS-Firmware',
  'bios.note.prodKeys': 'Hauptschlüssel der Konsole — ohne sie wird nichts entschlüsselt',
  'bios.note.titleKeys': 'Schlüssel je Titel, für installierte Spiele, Updates und DLC',
  'bios.note.panafz10': '3DO-BIOS — Panasonic FZ-10',
  'bios.note.cdimono1': 'CD-i-Boot-ROMs, als ein Archiv',
  'bios.note.lynxboot': 'Atari-Lynx-Boot-ROM',
  'bios.note.atari5200': 'Atari-5200-BIOS',
  'bios.note.atari7800': 'Atari-7800-BIOS — Nordamerika',
  'bios.note.tos': 'Atari-ST-TOS-Abbild',
  'bios.note.jaguarCd': 'Jaguar-CD-Boot-ROM — ersetzt das des Kerns',
  'bios.note.colecovision': 'ColecoVision-BIOS',
  'bios.note.pcfx': 'PC-FX-BIOS',
  'bios.note.n88': 'PC-8801-BIOS',
  'bios.note.n88Ext': 'PC-8801-Erweiterungs-BIOS',
  'bios.note.n88Disk': 'PC-8801-Disketten-BIOS — ohne es lädt kein Diskettenabbild',
  'bios.note.n88Kanji': 'PC-8801-Kanji-Schrift',
  'bios.note.np2Bios': 'PC-9801-BIOS — ohne es greift der Kern auf sein eigenes zurück',
  'bios.note.np2Font': 'PC-9801-Schrift, für die Textanzeige',
  'bios.note.np2Sound': 'ROM der PC-9801-Soundkarte',
  'bios.note.x1Ipl': 'Sharp-X1-IPL-ROM',
  'bios.note.x68000Ipl': 'X68000-IPL-ROM',
  'bios.note.x68000Cgrom': 'X68000-Zeichengenerator-ROM',
  'bios.note.kickstart13': 'Kickstart 1.3 — Amiga 500',
  'bios.note.kickstart31A1200': 'Kickstart 3.1 — Amiga 1200',
  'bios.note.kickstart31Cd32': 'Kickstart 3.1 — CD32',
  'bios.note.kickstart31Cd32Ext': 'Erweiterungs-ROM der CD32',
  'bios.note.macIIRom': 'Macintosh-II-ROM',
  'bios.note.vircon32Bios': 'Vircon32-BIOS — ersetzt das mitgelieferte des Kerns',

  // Systeme, deren BIOS mehr ist als eine Datei zum Kopieren.

  'bios.setup.ps2':
    'Die PlayStation 2 braucht ein BIOS, das aus einer echten Konsole ausgelesen wurde. Der ' +
    'Dateiname hängt vom Modell ab, deshalb wird alles, was für diese Plattform auf RomM liegt, ' +
    'unverändert installiert.',
  'bios.setup.ps3': 'Die PlayStation 3 braucht ihre Firmware, installiert von RPCS3 selbst.',
  'bios.setup.psvita': 'Die PlayStation Vita braucht einen Firmware-Dump, installiert von Vita3K.',
  'bios.setup.n3ds':
    'Der 3DS braucht seine gemeinsamen Schriftarten und AES-Schlüssel aus einer Konsole.',
  'bios.setup.switch': 'Die Switch braucht prod.keys und einen Firmware-Dump aus einer Konsole.',
  'bios.setup.wiiu': 'Die Wii U braucht Schlüssel und einen OTP-Dump aus einer Konsole.',
  'bios.setup.saturn': 'Saturn-Kerne sind sich nicht einig, wie die BIOS-Datei heißt.',
  'bios.setup.colecovision':
    'Die ColecoVision läuft auf einem Kern, der einen ganzen Maschinenordner liest, keine ' +
    'einzelne Datei.',
  'bios.setup.x1': 'Der X1-Kern liest sein IPL-ROM aus einem xmil-Ordner im BIOS-Ordner.',
  'bios.setup.x68000': 'Der X68000-Kern liest seine ROMs aus einem keropi-Ordner im BIOS-Ordner.',
  'bios.setup.n64dd':
    'Das 64DD braucht sein IPL-ROM, das jeder Kern, der es ausführt, unter einem anderen Namen ' +
    'erwartet.',
  'bios.setup.pc98': 'Der PC-98-Kern liest sein BIOS aus einem np2kai-Ordner im BIOS-Ordner.',
  'bios.setup.cdimono1':
    'Der CD-i-Kern liest seine Boot-ROMs aus einem same_cdi/bios-Ordner im BIOS-Ordner.',

  // Warum das BIOS einer Plattform überhaupt nicht abgelegt werden kann.

  'bios.blockedNoMapping':
    'Galleon hat keine Ordnerzuordnung für {platform} und weiß daher nicht, welcher Emulator ' +
    'sie ausführt. Fügen Sie eine zu systemOverrides in settings.json hinzu.',
  'bios.blockedNoEmulator': 'Kein installierter Emulator führt {system} aus.',
  'bios.blockedNoFolder': 'Galleon weiß nicht, wo {name} seine BIOS-Dateien ablegt.',

  // -- ein Spiel ------------------------------------------------------------

  'game.fallbackTitle': 'Spiel',
  'game.play': 'Spielen',
  'game.running': 'Läuft…',
  'game.resumeDownload': 'Download fortsetzen ({percent} %)',
  'game.pauseDownload': 'Download pausieren ({percent} %)',
  'game.cancelDownload': 'Download abbrechen ({percent} %)',
  'game.addFavourite': 'Zu Favoriten hinzufügen',
  'game.removeFavourite': 'Aus Favoriten entfernen',
  'game.runWith': 'Ausführen mit',
  'game.pullSaves': 'Spielstände holen',
  'game.pushSaves': 'Spielstände senden',
  'game.openBios': 'BIOS öffnen',
  'game.noEmulatorTitle': 'Kein Emulator für {platform}',
  'game.noEmulatorBody':
    'Nichts hier Installiertes führt {platform}-Spiele aus. Installieren Sie jetzt einen Emulator, ' +
    'oder laden Sie das Spiel herunter und installieren Sie später einen.',
  'game.noEmulatorNone':
    'Galleon hat keinen Emulator für {platform} und kann dieses Spiel deshalb nicht starten. Der ' +
    'Download funktioniert trotzdem.',
  'game.installEmulator': 'Emulator installieren',
  'game.downloadAnyway': 'Trotzdem herunterladen',
  'setup.dontShowAgain': 'Nicht mehr anzeigen',
  'game.readMore': 'Mehr lesen',
  'game.showLess': 'Weniger anzeigen',
  'game.tabDetails': 'Details',
  'game.tabSaves': 'Spielstände',
  'game.tabFiles': 'Dateien',
  'game.tabScreenshots': 'Screenshots',
  'game.tabManual': 'Handbuch',
  'game.tabAchievements': 'Erfolge',
  'game.tabVersions': 'Fassungen',
  'game.revision': 'Rev. {revision}',
  'game.ratingOutOf': '/ 100',
  'game.runningAsk':
    'Das Spiel läuft. Galleon fragt beim Beenden des Emulators, was an RomM geschickt werden soll.',
  'game.runningAuto':
    'Das Spiel läuft. Galleon gleicht Ihre Spielstände beim Beenden des Emulators wieder mit RomM ' +
    'ab.',
  'game.biosMissing_one':
    '{platform} braucht {files}, damit die meisten Spiele starten, und es ist nicht installiert.',
  'game.biosMissing_other':
    '{platform} braucht {files}, damit die meisten Spiele starten, und sie sind nicht installiert.',
  'game.biosSetup': 'Bei {platform} muss das BIOS eingerichtet sein, bevor Spiele laufen.',
  'setup.hidden': 'Einrichtungsschritte für {emulator} ausgeblendet',
  'game.alreadyDownloaded': 'Bereits heruntergeladen',
  'game.cardNotInserted': 'Karte nicht eingelegt',
  'game.downloadStarted': 'Download gestartet',
  'game.downloadQueued': 'Zur Warteschlange hinzugefügt',
  'game.couldNotStart': 'Das Spiel konnte nicht gestartet werden',
  'game.sessionEnded': 'Sitzung beendet',
  'game.sessionPending_one': 'Sitzung beendet — {count} Datei zu senden',
  'game.sessionPending_other': 'Sitzung beendet — {count} Dateien zu senden',
  'game.sessionSent_one': 'Sitzung beendet — {count} Spielstand an RomM gesendet',
  'game.sessionSent_other': 'Sitzung beendet — {count} Spielstände an RomM gesendet',
  'game.favouriteAdded': 'Auf RomM zu den Favoriten hinzugefügt',
  'game.favouriteRemoved': 'Aus den Favoriten entfernt',

  // Die vier Fragen vor einem Schritt, der sich nicht zurücknehmen lässt.

  'game.variantTitle': 'Womit sollen {system}-Spiele laufen?',
  'game.variantBody':
    '{emulator} bietet mehrere an. Für {system} gemerkt — später über Ausführen mit änderbar',
  'game.deleteSaveTitle': 'Diesen Spielstand löschen?',
  'game.deleteStateTitle': 'Diesen Savestate löschen?',
  'game.deleteAssetBody': '{file} — {location}',
  'game.deleteOnlyCopy': 'Das ist die einzige Kopie.',
  'game.deleteAt': 'Löschen {where}',
  'game.pushTitle_one': '{count} Datei an RomM senden?',
  'game.pushTitle_other': '{count} Dateien an RomM senden?',
  'game.pushUploadedAs': 'Hochgeladen als {device}.',
  'game.pushSend': 'An RomM senden',
  'game.pushSendNoAsk': 'Senden und nicht mehr fragen',

  // -- was ein Senden gleich übertragen wird --------------------------------

  'push.folderAsZip': 'Ordner, als ein Zip gesendet',
  'push.replaces': '{local} → RomM {remote}',
  'push.replacesFrom': '{local} → RomM {remote} · von {device}',
  'push.sendsNew': '{local} → neu auf RomM',
  'push.thisDevice': 'dieses Gerät',
  'push.anotherDevice': 'ein anderes Gerät',
  'push.andMore_one': 'und {count} weitere Datei.',
  'push.andMore_other': 'und {count} weitere Dateien.',

  // -- Spielstände ----------------------------------------------------------

  'asset.save': 'Spielstand',
  'asset.state': 'Savestate',

  'saves.synced': 'Abgeglichen',
  'saves.syncedHint': 'Dieses Gerät und RomM haben dieselbe Datei.',
  'saves.localNewer': 'Hier neuer',
  'saves.localNewerHint': 'Seit dem letzten Hochladen gespielt. Spielstände senden schickt ihn.',
  'saves.localOnly': 'Nicht auf RomM',
  'saves.localOnlyHint': 'Nur auf diesem Gerät. Spielstände senden schickt ihn.',
  'saves.unchecked': 'Auf diesem Gerät',
  'saves.uncheckedHint':
    'Auf diesem Gerät. RomM konnte nicht gefragt werden, also sagt hier nichts, ob es diese Datei hat.',
  'saves.waitingConflict':
    'Einige Spielstände wurden nicht an RomM gesendet, weil sie mit vorhandenen Spielständen kollidieren.',
  'saves.waitingConfirm':
    'Einige Spielstände wurden nicht an RomM gesendet, weil „Vor dem Senden von Spielständen an RomM fragen“ aktiv ist.',
  'saves.settle': 'Konflikte lösen',
  'conflict.title': 'Welchen Spielstand behalten? {position} von {total}',
  'conflict.thisDevice': 'Dieses Gerät',
  'conflict.romm': 'RomM',
  'conflict.body':
    'Den dieses Geräts behalten ersetzt die Kopie auf RomM. Den von RomM behalten legt die Kopie dieses Geräts vorher beiseite. Überspringen ändert nichts.',
  'conflict.keepDevice': 'Den dieses Geräts behalten',
  'conflict.keepRomm': 'Den von RomM behalten',
  'conflict.skip': 'Überspringen',
  'conflict.keptDevice': '{file} dieses Geräts ist jetzt die Kopie auf RomM',
  'conflict.keptRomm': '{file} von RomM ist jetzt die Kopie auf diesem Gerät',
  'conflict.notKept': '{file} konnte nicht gelöst werden. Beide Kopien sind unverändert.',
  'conflict.none': 'Keine Konflikte mehr für dieses Spiel.',
  'saves.sentAutomatically_one': 'Spielstände von {count} Spiel an RomM gesendet',
  'saves.sentAutomatically_other': 'Spielstände von {count} Spielen an RomM gesendet',
  'saves.sentAutomaticallyOne': 'Spielstände an RomM gesendet',
  'saves.remoteNewer': 'Auf RomM neuer',
  'saves.remoteNewerHint': 'RomM hat eine neuere Kopie. Spielstände holen lädt sie herunter.',
  'saves.remoteOnly': 'Nicht auf diesem Gerät',
  'saves.remoteOnlyHint': 'Nur auf RomM. Spielstände holen lädt sie herunter.',
  'saves.otherEmulator': 'Inkompatibel',
  'saves.otherEmulatorHint':
    'Von einem anderen Emulator geschrieben. Spielstände holen lädt ihn nicht herunter.',
  'saves.stateNotSynced': 'Nicht abgeglichen',
  'saves.stateNotSyncedHint':
    'Savestates dieses Emulators laden nur im selben Core und bleiben daher auf dem Gerät, das sie erstellt hat.',
  'saves.fromDevice': 'von {device}',
  'saves.scopeLocal': 'von diesem Gerät',
  'saves.scopeRemote': 'von RomM',
  'saves.empty': 'Keine Spielstände für dieses Spiel, weder hier noch auf RomM.',
  'saves.emptyPlayable':
    'Keine Spielstände für dieses Spiel, weder hier noch auf RomM. Spiele es einmal, dann erscheint der Spielstand hier.',
  'saves.nothingNewer': 'Nichts Neueres auf RomM',
  'saves.pulling': 'Spielstände werden geholt',
  'saves.pushing': 'Spielstände werden gesendet',
  'saves.noLocalSaves': 'Keine lokalen Spielstände zum Senden',
  'saves.allInSync': 'RomM hat bereits alle Spielstände von hier',
  'saves.pulled_one': '{count} Datei heruntergeladen',
  'saves.pulled_other': '{count} Dateien heruntergeladen',
  'saves.pushed_one': '{count} Datei an RomM gesendet',
  'saves.pushed_other': '{count} Dateien an RomM gesendet',
  'saves.nothingSent': 'Es wurde nichts gesendet',
  'saves.noAskAgain': 'Spielstände werden künftig ohne Nachfrage gesendet',
  'saves.deleted': '{file} gelöscht {where}',
  // -- was ein bestimmter Emulator nicht abgleichen kann, und was er braucht --
  'saves.retrodeckPcsx2':
    'RetroDECK gibt PCSX2 eine einzige Memory Card für alle PS2-Spiele, deshalb gehört keine Speicherdatei zu diesem einen Spiel. Savestates werden synchronisiert.',
  'saves.retrodeckDuckstation':
    'RetroDECK gibt DuckStation eine einzige Memory Card für alle PS1-Spiele, deshalb gehört keine Speicherdatei zu diesem einen Spiel. Savestates werden synchronisiert.',
  'saves.pcsx2':
    'PCSX2 führt eine einzige Memory Card für alle PS2-Spiele, deshalb gehört keine Speicherdatei zu diesem einen Spiel. Savestates werden synchronisiert.',
  'saves.armsx2':
    'ARMSX2 führt eine einzige Memory Card für alle PS2-Spiele und benennt Savestates nach der Disc statt nach dem ROM, deshalb gehört keine Speicherdatei zu diesem einen Spiel, die synchronisiert werden könnte.',
  'saves.dolphinStandalone':
    'Dolphin führt eine GameCube-Memory-Card pro Region und einen Wii-NAND für alle Spiele und benennt Savestates nach dem Spiel statt nach dem ROM, deshalb gehört keine Speicherdatei zu diesem einen Spiel, die synchronisiert werden könnte.',
  'saves.dolphin':
    'Dolphin führt eine GameCube-Memory-Card pro Region und einen einzigen Wii-NAND für alle Spiele, deshalb gehört keine Speicherdatei zu diesem einen Spiel. Savestates werden synchronisiert.',
  'saves.primehack':
    'PrimeHack führt eine einzige Memory Card für alle Spiele, deshalb gehört keine Speicherdatei zu diesem einen Spiel. Savestates werden synchronisiert.',
  'saves.ppsspp':
    'PPSSPP legt Spielstände unter der im Disc-Image hinterlegten Spiel-ID ab statt unter dem ROM-Namen, und Galleon kann diese von außerhalb des Emulators nicht lesen.',
  'saves.rpcs3':
    'RPCS3 legt Spielstände unter der PS3-Title-ID ab statt unter dem ROM-Namen, die Galleon diesem Spiel nicht zuordnen kann.',
  'saves.cemu':
    'Cemu legt Spielstände unter der Wii-U-Title-ID ab statt unter dem ROM-Namen, die Galleon diesem Spiel nicht zuordnen kann.',
  'saves.vita3k':
    'Vita3K legt Spielstände unter der Vita-Title-ID ab statt unter dem ROM-Namen, die Galleon diesem Spiel nicht zuordnen kann.',
  'saves.xenia':
    'Xenia legt Spielstände unter der Xbox-360-Title-ID ab statt unter dem ROM-Namen, die Galleon diesem Spiel nicht zuordnen kann.',
  'saves.flycastStandalone':
    'Flycast führt zwei VMU-Memory-Cards für alle Dreamcast-Spiele, deshalb gehört keine Speicherdatei zu diesem einen Spiel, die synchronisiert werden könnte. Savestates bleiben auf diesem Gerät.',
  'saves.flycast':
    'Flycast führt zwei VMU-Speicherkarten für alle Dreamcast-Spiele, deshalb gehört keine Speicherdatei zu diesem einen Spiel. Savestates werden synchronisiert.',
  'saves.xemu':
    'xemu führt eine einzige emulierte Xbox-Festplatte für alle Spiele, deshalb gehört keine Speicherdatei zu diesem einen Spiel.',
  'saves.xroar':
    'XRoar schreibt keine Batterie-Speicherstände; nur seine Savestates werden synchronisiert.',
  'saves.azahar':
    'Azahar legt Spielstände in einem emulierten SD-Karten-Baum ab, der nach Title-ID sortiert ist und den Galleon diesem Spiel nicht zuordnen kann.',
  'saves.azaharStates':
    'Azahar legt Spielstände in einem emulierten SD-Karten-Baum ab, der nach Title-ID sortiert ist und den Galleon diesem Spiel nicht zuordnen kann. Savestates werden synchronisiert.',
  'saves.shadps4NoData': 'Galleon hat nicht gefunden, wo shadPS4 seine Spielstände ablegt.',
  'saves.shadps4NoSerial':
    'Dieses Spiel nennt keine PS4-Seriennummer, deshalb kann Galleon nicht erkennen, welcher der Spielstandsordner von shadPS4 zu ihm gehört.',
  'setup.edenRoms': 'Den ROM-Ordner von Galleon in Eden eintragen: File → Game Directories.',
  'setup.edenFirmware':
    'Firmware in Eden installieren: Tools → Install Firmware. Die Schlüssel werden für Sie kopiert.',
  'setup.edenControls': 'Den Controller in Eden einrichten: Emulation → Configure → Controls.',
  'setup.edenExitConfirm':
    'Die Beenden-Nachfrage von Eden abschalten: Emulation → Configure → General → Confirm exit ' +
    'while emulation is running.',
  'setup.edenStaging':
    'Firmware in Eden installieren: Tools → Install Firmware, auf die Datei unten zeigen lassen.',
  'setup.shadps4Roms':
    'Den ROM-Ordner von Galleon in shadPS4 eintragen, damit dessen Spieleliste findet, was Sie herunterladen.',

  'saves.switchNoTitleId':
    'Galleon konnte für dieses Spiel keine Title-ID lesen, und genau danach benennt {emulator} ' +
    'seinen Spielstandsordner. Eine ROM, die ihre Title-ID im Dateinamen trägt, oder eine ' +
    'unveränderte NSP oder XCI löst sich von selbst auf.',
  'saves.switchNoProfile':
    '{emulator} hat noch kein Benutzerprofil, ein Spielstand hat also nirgendwo hin. Starten Sie ' +
    'ihn einmal und legen Sie ein Profil an.',

  // -- die Details eines Spiels ---------------------------------------------

  'details.company': 'Firma',
  'details.series': 'Reihe',
  'details.genres': 'Genre',
  'details.released': 'Erschienen',
  'details.players': 'Spieler',
  'details.modes': 'Modi',
  'details.regions': 'Region',
  'details.revision': 'Revision',
  'details.languages': 'Sprachen',
  'details.tags': 'Schlagwörter',
  'details.lastPlayed': 'Zuletzt gespielt',
  'details.played': 'Spielzeit',
  'details.toBeat': 'Durchspielzeit',
  'details.installedTo': 'Installiert in',
  'details.systemFolder': 'Systemordner',
  'details.downloadedFor': 'Heruntergeladen für',
  'details.onDisk': 'Auf der Platte',
  'details.appliedByLauncher': 'Vom Launcher gesetzt',
  'details.appliedSetting': '{setting}: {value}',
  'details.downloaded': 'Heruntergeladen',
  'details.romMixFolder': 'Der eigene Ordner von Galleon',
  'details.empty': 'RomM weiß nichts weiter über dieses Spiel.',

  'files.tagBoth': 'Beide',
  'files.tagServer': 'RomM',
  'files.tagDevice': 'Gerät',
  'files.hintBoth': 'Auf dem Server und auf diesem Gerät.',
  'files.hintServer': 'Nur auf dem Server. Laden Sie das Spiel herunter, um sie zu bekommen.',
  'files.hintDevice': 'Nur auf diesem Gerät. RomM führt sie nicht.',
  'files.empty':
    'RomM führt für dieses Spiel keine Dateien, und auf diesem Gerät liegen auch keine.',
  'shots.empty': 'RomM hat keine Screenshots für dieses Spiel.',
  'shots.view': 'Ansehen',
  'shots.previous': 'Vorheriger Screenshot',
  'shots.next': 'Nächster Screenshot',
  'shots.position': '{index} von {total}',
  'manual.previous': 'Vorherige Seite',
  'manual.next': 'Nächste Seite',
  'manual.read': 'Lesen',
  'manual.missing': 'RomM hat kein Handbuch für dieses Spiel.',
  'manual.offline':
    'Das Handbuch liegt auf Ihrem Server. Es ist wieder da, sobald Galleon ihn erreicht.',
  'achievements.progress': '{earned} von {total} erreicht · {points} von {totalPoints} Punkten',
  'achievements.notLinked':
    'Tragen Sie Ihren RetroAchievements-Namen in Ihrem RomM-Konto ein, um Ihre Erfolge zu sehen.',
  'achievements.earnedIn':
    'Erfolge werden in {emulator} erreicht, das bei RetroAchievements angemeldet sein muss.',
  'achievements.earnedInEmulator':
    'Erfolge werden im Emulator erreicht, der bei RetroAchievements angemeldet sein muss.',
  'achievements.empty': 'RetroAchievements hat nichts für dieses Spiel.',
  'achievements.points_one': '{count} Punkt',
  'achievements.points_other': '{count} Punkte',
  'achievements.earned': 'Erreicht',
  'achievements.locked': 'Offen',

  // -- Einstellungen --------------------------------------------------------

  'settings.tabGeneral': 'Allgemein',
  'settings.tabGames': 'Spiele',
  'settings.tabSystem': 'System',

  'settings.server': 'Server',
  'settings.address': 'Adresse',
  'settings.signedInAs': 'Angemeldet als',
  'settings.rommVersion': 'RomM-Version',
  'settings.tokenKept': 'Anmeldung gespeichert',
  'settings.tokenKeptValue':
    'In einer Datei, die nur Ihr Benutzer lesen kann (nicht verschlüsselt)',
  'settings.tokenRevoke':
    'Wenn dieses Gerät verloren geht, widerrufen Sie sein Token in RomM unter Administration → Client tokens.',
  'settings.missingScopes':
    'Dieser Anmeldung fehlen Berechtigungen, die Galleon braucht: {scopes}. Melde dich erneut an, um sie zu erteilen.',
  'settings.disconnect': 'Verbindung trennen',
  'settings.disconnected': 'Verbindung zu RomM getrennt',
  'settings.interface': 'Oberfläche',
  'settings.sounds': 'Navigationsklänge',
  'settings.soundsHint':
    'Ein leises Klicken, wenn die Auswahl wandert, bestätigt oder zurückgegangen wird.',
  'system.startup': 'Systemstart',
  'system.startOnBoot': 'Beim Systemstart öffnen',
  'system.startOnBootHint': 'Der Spielmodus öffnet Galleon von selbst, sobald Steam gestartet ist.',
  'system.startOnBootRecovery':
    'Startet der Spielmodus einmal nicht mehr, halte während des Startbildschirms Select gedrückt, um in den Desktop-Modus zu starten, und schalte dies dort aus.',
  'system.performance': 'Leistung',
  'system.reportTitle': 'Problem melden',
  'system.reportExplainer':
    'Speichert die Protokolle, die Vorabprüfung und die verwendeten Versionen in einer ZIP-Datei im Ordner reports im Galleon-Ordner. Serveradressen, Passwörter und Tokens werden vorher entfernt. Es muss nichts gesendet werden: Der Bericht wird automatisch abgeholt, wenn dieses Gerät das nächste Mal seine Gerätetests ausführt.',
  'system.reportProblem': 'Problem melden',
  'system.reportWriting': 'Bericht wird geschrieben…',
  'system.reportWritten':
    'Problembericht gespeichert unter {path}. Er wird automatisch abgeholt, wenn dieses Gerät das nächste Mal seine Gerätetests ausführt.',
  'settings.perfOverlay': 'Leistungsanzeige',
  'settings.perfOverlayHint':
    'Bildzeiten und Taktraten in einer Ecke. L3 und R3 zusammen halten, um sie überall ein- oder auszublenden.',
  'perf.screen': 'Bildschirm: {screen}',
  'perf.frameTimes': 'Bildzeit p50 {p50} · p90 {p90} · p99 {p99} ms',
  'perf.janky': 'Ruckelnde Bilder {pct} % bei {hz} Hz',
  'perf.measuring': 'Wird gemessen…',
  'perf.cpu': 'CPU {governor} {cur}/{max} MHz',
  'perf.gpu': 'GPU {governor} {cur}/{max} MHz',
  'perf.profile': 'Armada-Profil: {profile} (startet in {start})',
  'perf.armadaPerf': 'Armada-Perf: {state}',
  'perf.unknown': 'unbekannt',
  'settings.scaleHint':
    'Auto richtet sich nach dem Bildschirm: doppelt so groß auf einem 4K-Fernseher.',
  'settings.language': 'Sprache',
  'settings.languageHint': 'Auto folgt der Sprache, auf die dieser Rechner eingestellt ist.',
  'settings.dateFormat': 'Datumsformat',
  'settings.dateFormatHint':
    'Wie jedes Datum geschrieben wird — {example}. Die Uhrzeit ist immer 24-Stunden.',
  'settings.date.dmy': 'Tag zuerst',
  'settings.date.mdy': 'Monat zuerst',
  'settings.date.iso': 'ISO 8601',
  'settings.date.language': 'Der Sprache folgen',
  'settings.theme': 'Design',
  'settings.themeHint': 'Die Farben, in denen alles gezeichnet wird.',
  'settings.themeBody': 'Der Bildschirm dahinter wird im markierten Design gezeichnet.',
  'settings.themeCurrent': 'In Verwendung',
  'settings.theme.midnight': 'Mitternacht',
  'settings.theme.daylight': 'Tageslicht',
  'settings.theme.lamplight': 'Lampenlicht',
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
  'settings.theme.crt': 'Röhre',
  'settings.theme.arcade': 'Spielhalle',
  'settings.theme.paper': 'Papier',
  'settings.theme.contrast': 'Hoher Kontrast',
  'power.hintTitle': 'Armada is on {profile}', // TODO(i18n)
  'power.hintBody':
    'For smoother browsing, set Performance for this app: Quick Access → Armada Control.', // TODO(i18n)
  'power.hintOk': 'OK', // TODO(i18n)
  'power.hintNever': "Don't show again", // TODO(i18n)
  'themes.noticeTitle': 'Galleon hat jetzt Designs',
  'themes.noticeBody':
    'Die Oberfläche kann in anderen Farben gezeichnet werden – ein helles Design oder eines von einer Konsole. Jedes wird auf dem Bildschirm gezeigt, bevor es bleibt.',
  'themes.noticeChoose': 'Design wählen',
  'themes.noticeLater': 'Später',
  'settings.support': 'RomMix unterstützen',
  'settings.supportBody':
    'Galleon baut auf RomMix auf, das Benjamin Leclerc geschrieben hat und verschenkt. Sie können ihm einen Kaffee ausgeben.',
  'settings.buyCoffee': 'Kaffee ausgeben',
  'settings.scanOrOpen':
    'Scannen Sie das mit Ihrem Telefon oder öffnen Sie es in einem Browser auf diesem Rechner.',
  'settings.application': 'Anwendung',
  'settings.toggleFullscreen': 'Vollbild umschalten',

  'settings.gamesOnDisk': 'Spiele auf der Platte',
  'settings.storageToRomMix':
    'Neue Downloads gehen in den Galleon-Ordner — tragen Sie ihn bei jedem Emulator ein',
  'settings.storageToEmulator': 'Neue Downloads gehen in den eigenen Ordner jedes Emulators',
  'settings.sharedFolderNote':
    'Spiele werden nach {path}/<System> geschrieben. Spiele, die bereits in den eigenen ' +
    'Ordner eines Emulators heruntergeladen wurden, bleiben dort und werden erneut zum Download ' +
    'angeboten; schalten Sie zurück, tauchen sie wieder auf.',
  'settings.libraryFolder': 'Bibliotheksordner',
  'settings.libraryFolderHint':
    'Wo die Spiele liegen. Wählen Sie einen anderen Ordner, sehen Sie zuerst, was verschoben würde und wie groß es ist.',
  'settings.libraryInternal': 'Dieses Gerät',
  'settings.libraryCard': 'SD-Karte {label}',
  'settings.libraryFree': '{size} frei',
  'settings.libraryInUse': 'In Verwendung',
  'settings.libraryMoveHere': 'Hierher verschieben',
  'libraryMove.title': 'Bibliothek verschieben?',
  'libraryMove.planning': 'Spiele werden gemessen…',
  'libraryMove.body_one': '{count} Spiel, {size}, wird von {from} nach {to} verschoben.',
  'libraryMove.body_other': '{count} Spiele, {size}, werden von {from} nach {to} verschoben.',
  'libraryMove.sameDrive':
    'Beide Ordner liegen auf einem Laufwerk, daher wird jedes Spiel umbenannt statt kopiert.',
  'libraryMove.otherDrive':
    'Jedes Spiel wird kopiert und geprüft; die alte Kopie wird erst entfernt, wenn die neue vollständig ist.',
  'libraryMove.free': 'Dort sind {size} frei.',
  'libraryMove.taken_one': '{count} Spiel bleibt, wo es ist: Sein Platz dort ist schon belegt.',
  'libraryMove.taken_other':
    '{count} Spiele bleiben, wo sie sind: Ihr Platz dort ist schon belegt.',
  'libraryMove.missing_one':
    '{count} Spiel hat keine Dateien auf dem Datenträger, also gibt es nichts zu verschieben.',
  'libraryMove.missing_other':
    '{count} Spiele haben keine Dateien auf dem Datenträger, also gibt es nichts zu verschieben.',
  'libraryMove.settingOnly':
    'Es gibt keine Spiele zu verschieben: Nur der Bibliotheksordner ändert sich.',
  'libraryMove.noRoom': 'Nicht genug Platz: Die Spiele brauchen {size}, dort sind {free} frei.',
  'libraryMove.more_one': 'und {count} weiteres Spiel',
  'libraryMove.more_other': 'und {count} weitere Spiele',
  'libraryMove.stays': 'Bleibt',
  'libraryMove.keep': 'Dort lassen, wo sie ist',
  'libraryMove.confirm': 'Spiele verschieben',
  'libraryMove.confirmSetting': 'Diesen Ordner verwenden',
  'libraryMove.moving_one':
    '{count} Spiel wird verschoben. Lassen Sie Galleon geöffnet, bis es fertig ist.',
  'libraryMove.moving_other':
    '{count} Spiele werden verschoben. Lassen Sie Galleon geöffnet, bis es fertig ist.',
  'libraryMove.done_one': '{count} Spiel nach {path} verschoben',
  'libraryMove.done_other': '{count} Spiele nach {path} verschoben',
  'libraryMove.doneSetting': 'Die Bibliothek liegt jetzt in {path}',
  'libraryMove.leftovers_one':
    '{count} alte Kopie ließ sich nicht entfernen und belegt noch Platz: {paths}',
  'libraryMove.leftovers_other':
    '{count} alte Kopien ließen sich nicht entfernen und belegen noch Platz: {paths}',
  'libraryMove.stoppedTitle': 'Das Verschieben wurde angehalten',
  'libraryMove.stopped':
    'Es hielt bei {name} an: {reason}. Die Bibliothek bleibt in {path}, und die bereits verschobenen Spiele liegen im neuen Ordner. Wählen Sie den Ordner erneut, um fortzufahren.',
  'stockLibrary.title': 'Spiele aus RomMix',
  'stockLibrary.unknown_one': '{count} Spiel, das RomMix vor Galleon heruntergeladen hat',
  'stockLibrary.unknown_other': '{count} Spiele, die RomMix vor Galleon heruntergeladen hat',
  'stockLibrary.known_one': '{count} Spiel liegt noch im Ordner von RomMix',
  'stockLibrary.known_other': '{count} Spiele liegen noch im Ordner von RomMix',
  'stockLibrary.size': '{size} zu verschieben',
  'stockLibrary.adopt': 'Dort verwenden, wo sie sind',
  'stockLibrary.move': 'In die Bibliothek verschieben',
  'stockLibrary.adopted_one': 'Galleon hat jetzt {count} Spiel aus RomMix',
  'stockLibrary.adopted_other': 'Galleon hat jetzt {count} Spiele aus RomMix',
  'stockLibrary.moveTitle': 'Spiele aus RomMix verschieben?',
  'stockLibrary.nothingToCarry': 'Es gibt keine Spiele zu verschieben.',
  'stockLibrary.stopped':
    'Es hielt bei {name} an: {reason}. Die noch nicht verschobenen Spiele bleiben in {path} und lassen sich dort spielen. Wählen Sie erneut Verschieben, um fortzufahren.',
  'settings.saveSync': 'Spielstand-Abgleich',
  'settings.syncDown': 'Neuere Spielstände vor dem Spielen herunterladen',
  'settings.syncDownHint':
    'Nur wenn sie echt neuer sind. Die letzten lokalen Kopien bleiben im Galleon-Ordner ' +
    'erhalten.',
  'settings.syncUp': 'Spielstände nach dem Spielen hochladen',
  'settings.syncUpHint': 'Gesendet wird nur, was die Sitzung geschrieben hat.',
  'settings.confirmPush': 'Vor dem Senden von Spielständen an RomM fragen',
  'settings.confirmPushHint': 'Zeigt vor dem Senden, was gesendet wird.',
  'settings.confirmUninstall': 'Vor dem Löschen eines heruntergeladenen Spiels fragen',
  'settings.confirmUninstallHint': 'Ohne dies löscht ein Druck den Download.',

  'emulators.explainer':
    'Was Galleon hier gefunden hat, in der Reihenfolge der Präferenz. Eine Plattform auf ' +
    'Standard bekommt den ersten installierten Emulator, der sie abdeckt.',
  'emulators.platforms': 'Plattformen',
  'emulators.platformsExplainer':
    'Welcher Emulator jede Plattform Ihrer Bibliothek ausführt. Ändern Sie einen, und Galleon ' +
    'verwendet Ihre Wahl nur für diese Plattform — und sagt es, wenn er fehlt, statt ihn zu ' +
    'ersetzen.',

  // -- ein Emulator ---------------------------------------------------------

  'emulator.notChecked': 'Nicht geprüft',
  'emulator.installed': 'Installiert',
  'emulator.needsSetup': 'Einrichtung nötig',
  'emulator.notInstalled': 'Nicht installiert',
  'emulator.kindFlatpak': 'Flatpak',
  'emulator.kindBinary': 'Programm',
  'emulator.kindAppImage': 'AppImage',
  'emulator.kindScripts': 'Starter',
  'emulator.groupGeneral': 'Allgemein',
  'emulator.groupFolders': 'Ordner',
  'emulator.platforms_one': '{count} Plattform',
  'emulator.platforms_other': '{count} Plattformen',
  'emulator.homepage': 'Website',
  'emulator.home': 'Basis',
  'emulator.roms': 'Roms',
  'emulator.saves': 'Spielstände',
  'emulator.bios': 'Bios',
  'emulator.notFound': 'nicht gefunden',
  'emulator.setByYou': '(von Ihnen gesetzt)',
  'emulator.homeFolder': 'Basisordner',
  'emulator.homeFolderHint':
    'Roms, Spielstände, Savestates und BIOS werden aus diesem Ordner gelesen. Lassen Sie ihn ' +
    'leer, um wieder automatisch zu suchen.',
  'emulator.useThisFolder': 'Diesen Ordner verwenden',
  'emulator.changeVersion': 'Version wechseln',
  'emulator.run': 'Starten',
  'emulator.movedUp': '{name} nach oben verschoben',
  'emulator.movedDown': '{name} nach unten verschoben',
  'emulator.rootSet': '{name} wird aus {path} gelesen',
  'emulator.rootCleared': 'Der Ordner von {name} wird wieder automatisch gefunden',
  'emulator.installedTitle': '{name} ist installiert',
  'emulator.setupTitle': '{name} einrichten',
  'emulator.setupSteps': 'Einrichtungsschritte',
  'emulator.setupIntro':
    'Was übrig bleibt, geschieht in {name} selbst — Galleon kann es von außen weder erledigen noch ' +
    'nachprüfen:',
  'emulator.contactingFlathub': 'Flathub wird kontaktiert…',
  'emulator.installTitle': '{name} installieren',
  'emulator.fromFlathub': '{appId}, von Flathub',
  'emulator.buildIntoRomMix': 'der Build Ihrer Wahl, in den eigenen Ordner von Galleon',
  'emulator.manualInstall': '{name} muss von Hand installiert werden.',
  'emulator.manualInstallFrom': '{name} muss von Hand installiert werden, von {homepage}.',
  'emulator.reasonNotInstalled': '{name} ist nicht installiert.',
  'emulator.reasonNotRun':
    '{name} wurde noch nie gestartet, deshalb existieren seine Ordner nicht.',

  'platforms.connectFirst':
    'Verbinden Sie sich mit RomM, um die Plattformen Ihrer Bibliothek zu sehen.',
  'platforms.noneCovers': 'Kein Emulator deckt das ab',
  'platforms.noneInstalled': 'Keiner installiert',
  'platforms.meta_one': '{system} · {count} Spiel',
  'platforms.meta_other': '{system} · {count} Spiele',
  'platforms.defaultNamed': '{name} (Vorgabe)',
  'platforms.dialogTitle': 'Was führt {platform} aus?',
  'platforms.useDefault': 'Standard',
  'platforms.inUse': 'In Benutzung',

  // -- einen Build zum Installieren wählen ----------------------------------

  'host.flatpakExited': 'Die Flatpak-Installation endete ohne Angabe eines Grundes (Code {code}).',
  'install.installing': '{name} wird installiert',
  'install.title': '{name} installieren',
  'install.flow': 'Emulator installieren',
  'install.whichEmulator': 'Welcher Emulator?',
  'install.whichEmulatorFor': '{platform}-Spiele laufen in jedem davon.',
  'install.chooseEmulator': 'Diesen Emulator wählen',
  'install.whichMethod': 'Wie soll er installiert werden?',
  'install.chooseMethod': 'Auf diese Weise installieren',
  'install.failedTitle': '{name} konnte nicht installiert werden',
  'install.nothingElse': 'Nichts weiter einzurichten — {name} ist bereit.',
  'install.noBuilds': 'Für diesen Rechner wurden keine Builds veröffentlicht.',
  'install.whichVersion': 'Welche Version?',
  'install.publishedAt': 'Veröffentlicht auf {url}.',
  'install.latest': 'Neueste',
  'install.prerelease': 'Vorabversion',
  'install.noDate': 'kein Veröffentlichungsdatum',
  'install.builds_one': '{count} Build für diesen Rechner',
  'install.builds_other': '{count} Builds für diesen Rechner',
  'install.chooseVersion': 'Diese Version wählen',
  'install.chooseBuild': 'Diesen Build installieren',
  'install.whichBuild':
    'Wählen Sie den Build, der zu Ihrer Hardware passt. Im Zweifel ist der schlichteste Name ' +
    'der allgemeine.',

  // -- RomMix' eigene Updates -----------------------------------------------

  'update.label': 'Neue Versionen von Galleon',
  'update.policyAuto': 'Automatisch',
  'update.policyNotify': 'Bescheid geben',
  'update.policyOff': 'Aus',
  'update.hintAuto':
    'Neue Versionen werden im Hintergrund heruntergeladen und beim nächsten Start von Galleon ' +
    'verwendet.',
  'update.hintNotify':
    'Galleon meldet, wenn eine neue Version erscheint, und wartet darauf, dass Sie sie holen.',
  'update.hintOff': 'Galleon sieht nie von selbst nach. Die Schaltfläche unten schon.',
  'update.prereleases': 'Testversionen',
  'update.prereleasesHint':
    'Testversionen, gekennzeichnet wie 1.0.0-rc.1. Sie kommen vor einer fertigen Version und ' +
    'waren weniger im Einsatz.',
  'update.installed': 'Installiert',
  'update.installedBuild': '{version} · {commit}',
  'update.channel': 'Kanal',
  'update.channel.releases': 'Versionen',
  'update.channel.candidates': 'Release-Kandidaten',
  'update.channel.canary': 'Canary',
  'update.newestPublished': 'Neueste veröffentlichte',
  'update.checking': 'wird geprüft…',
  'update.notCheckedYet': 'noch nicht geprüft',
  'update.lastChecked': 'Zuletzt geprüft',
  'update.available': 'Galleon {version} ist verfügbar.',
  'update.availableAutoLine': '{version} Sie wird jetzt geladen.',
  'update.availableManualLine':
    '{version} Lade sie, wann es dir passt — vorher wird nichts heruntergeladen.',
  'update.availableBlockedLine': '{version} Lade sie von der Releases-Seite herunter.',
  'update.readyLine':
    '{version} Sie läuft beim nächsten Start von Galleon, oder jetzt, wenn du neu startest.',
  'update.downloadingLine': 'Galleon {version} wird heruntergeladen: {size}',
  'update.ready': 'Galleon {version} ist bereit.',
  'update.upToDate': 'Galleon ist aktuell.',
  'update.checkNow': 'Jetzt prüfen',
  'update.downloadVersion': '{version} herunterladen',
  'update.downloadAction': 'Die neue Version herunterladen',
  'update.restartNow': 'Jetzt neu starten',
  'update.releasesPage': 'Releases-Seite',
  'update.newest': 'Galleon {version} ist die neueste Version',
  'update.steamBlocked':
    'Steam hat Galleon gestartet und lässt ein Programm sich nicht selbst neu starten. Beenden Sie ' +
    'Galleon und drücken Sie erneut auf Spielen — die neue Version liegt bereits an ihrem Platz.',
  'update.noBuildForMachine': 'Release {version} hat keinen Build für diesen Rechner ({arch}).',
  'update.noVersionTag': 'Das neueste Release hat kein Versions-Tag',
  'update.noBuildCommit':
    'Dieser Build trägt keinen Commit, deshalb kann Galleon ihn nicht vom Canary-Build unterscheiden.',
  'update.noCanaryCommit': 'Das Canary-Tag benennt keinen Commit.',
  'update.nothingToDownload': 'Es gibt keine neue Version zum Herunterladen',
  'update.nothingToRestartInto':
    'Es gibt keine heruntergeladene Version, in die neu gestartet werden könnte',
  'rollback.title': 'Zur vorherigen Version zurückkehren?',
  'rollback.body':
    'Diese Version von Galleon hat sich kurz nach dem Start mehrmals hintereinander von selbst geschlossen. Die Version vor dem letzten Update ist noch vorhanden, und du kannst zu ihr zurückkehren.',
  'rollback.running': 'Läuft jetzt:',
  'rollback.previous': 'Vorherige Version:',
  'rollback.build': 'erstellt {date}, Commit {commit}',
  'rollback.steamQuits':
    'Zurückkehren schließt Galleon. Drücke in Steam erneut auf Spielen, um die vorherige Version zu starten.',
  'rollback.keep': 'Diese Version behalten',
  'rollback.goBack': 'Zurückkehren',
  'update.nothingToGoBackTo': 'Es gibt keine frühere Version, zu der zurückgekehrt werden könnte.',
  'update.devBuild': 'Dies ist ein Entwicklungs-Build, Galleon ersetzt ihn nicht.',
  'update.notAppImage':
    'Galleon wurde nicht aus einem AppImage gestartet und kann sich deshalb nicht selbst ersetzen. ' +
    'Laden Sie die neue Version von der Releases-Seite herunter.',
  'update.cannotWrite':
    'Galleon kann nicht nach {dir} schreiben und sich dort deshalb nicht selbst ersetzen. ' +
    'Verschieben Sie das AppImage an einen Ort, der Ihnen gehört, oder laden Sie die neue Version ' +
    'von der Releases-Seite herunter.',
  'update.noRoom': 'Auf {dir} ist nicht genug Platz für die neue Version.',
  'update.githubResponded': 'GitHub antwortete {status}',
  'update.downloadFailed': 'Download fehlgeschlagen: {url} antwortete {status}',

  // -- die Installation selbst ----------------------------------------------

  'system.updates': 'Updates',
  'system.romMixFolder': 'Galleon-Ordner',
  'system.folderExplainer':
    'Einstellungen, Zugangsdaten, der Download-Index und jeder von Galleon installierte Emulator. ' +
    'Verschieben Sie diesen Ordner, um die ganze Installation zu verschieben.',
  'system.folder': 'Ordner',
  'system.folderHintEnv': 'Durch GALLEON_HOME gesetzt, was Vorrang vor allem hier Gewählten hat.',
  'system.folderHint':
    'Einstellungen, Spielstände und die Offline-Bibliothek werden kopiert. Spiele und ' +
    'installierte Emulatoren werden nicht verschoben.',
  'system.moveAndRestart': 'Verschieben und neu starten',
  'system.folderMoved': 'Galleon-Ordner verschoben — Neustart',
  'system.preflight': 'Startklar-Prüfung',
  'system.flatpakAvailable': 'Flatpak vorhanden',
  'system.flathubSetUp': 'Flathub eingerichtet',
  'system.flathubOnFirstInstall': 'nein — wird bei der ersten Installation hinzugefügt',
  'system.emulatorsInstalled': 'Emulatoren installiert',
  'system.countOf': '{count} von {total}',
  'system.romsWritable': 'ROM-Ordner beschreibbar',
  'system.freeSpace': 'Freier Speicher',
  'system.freeOf': '{free} frei von {total} in {path}',
  'system.onLabelledVolume': 'Auf {label} ({mount}), {fsType}',
  'system.onVolume': 'Auf {mount}, {fsType}',
  'system.foundBy': 'Found by', // TODO(i18n)
  'system.foundByBundled': "{name}: ES-DE's {rule} rule, {entry}", // TODO(i18n)
  'system.foundByCustom': '{name}: custom_systems {rule} rule, {entry}', // TODO(i18n)
  'system.foundByRoute': '{name}: {path}', // TODO(i18n)
  'system.power': 'Power', // TODO(i18n)
  'system.controller': 'Controller',
  'system.noController': 'keiner gesehen — drücken Sie eine seiner Tasten',
  'system.logFile': 'Protokolldatei',
  'system.allReady': 'Alles sieht spielbereit aus.',
  'system.rerunCheck': 'Prüfung wiederholen',
  'system.checkedReady': 'Geprüft — alles sieht spielbereit aus',
  'system.checkedProblems_one': 'Geprüft — {count} Sache zu erledigen',
  'system.checkedProblems_other': 'Geprüft — {count} Sachen zu erledigen',

  'change.title': 'Den Emulator wechseln, der das ausführt?',
  'change.body':
    'Jeder Emulator führt seine eigenen Dateien, und beim Wechsel geht nichts davon mit:',
  'change.bios': 'BIOS-Dateien müssen für den neuen Emulator erneut installiert werden.',
  'change.gamesShared':
    'Die Spiele bleiben, wo sie sind — sie liegen im eigenen Ordner von Galleon, auf den Sie jeden ' +
    'Emulator zeigen.',
  'change.gamesPerEmulator':
    'Heruntergeladene Spiele bleiben im Ordner des alten Emulators und müssen erneut ' +
    'heruntergeladen werden.',
  'change.saves':
    'Die Spielstände liegen im Baum des alten Emulators. Holen Sie sie nach dem Wechsel von RomM.',
  'change.confirm': 'Wechseln',
  'change.confirmNoAsk': 'Wechseln und nicht mehr fragen',

  // -- was die Startklar-Prüfung meldet -------------------------------------

  'diagnostics.noFlatpak':
    'flatpak ist nicht installiert, deshalb kann Galleon die so verteilten Emulatoren weder finden ' +
    'noch installieren. Installieren Sie es aus Ihrer Distribution und wiederholen Sie diese ' +
    'Prüfung.',
  'diagnostics.noFlathub':
    'Flathub ist für Ihren Benutzer nicht eingerichtet, es gibt also noch keine Quelle für die ' +
    'flatpak-Emulatoren. Galleon fügt sie hinzu, sobald Sie den ersten installieren, oder Sie ' +
    'fügen sie selbst hinzu mit: flatpak remote-add --user --if-not-exists flathub ' +
    'https://dl.flathub.org/repo/flathub.flatpakrepo',
  'diagnostics.noEmulatorSuggest':
    'Kein Emulator gefunden. Installieren Sie {name}, der die meisten Systeme abdeckt, vom ' +
    'Emulatoren-Bildschirm.',
  'diagnostics.noEmulator':
    'Kein Emulator gefunden. Installieren Sie einen vom Emulatoren-Bildschirm.',
  'diagnostics.romsNotWritable':
    'Der ROM-Ordner von {name}, {path}, ist nicht beschreibbar. Prüfen Sie seine Rechte oder ob ' +
    'das Laufwerk, auf dem er liegt, eingehängt ist.',
  'diagnostics.sharedFolder':
    'Spiele werden nach {path} heruntergeladen. Fügen Sie diesen Ordner den Spieleverzeichnissen ' +
    'jedes Emulators hinzu, sonst listen sie nicht, was Galleon heruntergeladen hat.',

  // -- Fehler, die der Hauptprozess meldet ----------------------------------

  'error.serverAddressEmpty': 'Die Serveradresse ist leer',
  'error.noServerConfigured': 'Kein RomM-Server eingerichtet',
  'error.cannotReach': '{url} ist nicht erreichbar: {reason}',
  'error.httpNotHttps':
    '{url} hat nicht geantwortet, aber {http} ist ein RomM-Server ohne Verschlüsselung. Geben ' +
    'Sie die Adresse mit http:// ein, um ihn zu verwenden.',
  'error.nothingAnswered': 'Unter {url} hat nichts geantwortet: {reason}',
  'error.nothingAnsweredEither':
    'Weder unter {https} noch unter {http} hat etwas geantwortet: {reason}',
  'error.notRomm': '{url} hat geantwortet, ist aber kein RomM-Server',
  'error.certificate':
    '{url} hat geantwortet, aber sein Zertifikat wurde abgelehnt: {reason}. Galleon wechselt ' +
    'deshalb nicht zu http; geben Sie http:// nur vor der Adresse ein, wenn Sie diesem Netz vertrauen.',
  'error.neitherScheme': 'Versucht: {https} ({first}) und {http} ({second}).',
  'error.attemptNothing': 'nichts hat geantwortet: {reason}',
  'error.attemptNotRomm': 'hat geantwortet, aber nicht als RomM-Server',
  'error.notTestServer':
    'Der Selbsttest sendet nur an seinen eigenen Testserver, daher wurde diese {method}-Anfrage nicht gesendet.',
  'error.readOnly':
    'Der Selbsttest liest nur vom Server, daher wurde diese {method}-Anfrage nicht gesendet.',
  'error.savesNotFetched_one': '{count} Spielstand konnte nicht von RomM geladen werden.',
  'error.savesNotFetched_other': '{count} Spielstände konnten nicht von RomM geladen werden.',
  'error.savesNotSent_one': '{count} Spielstand konnte nicht an RomM gesendet werden.',
  'error.savesNotSent_other': '{count} Spielstände konnten nicht an RomM gesendet werden.',
  'error.serverTimedOut': 'Der RomM-Server unter {url} hat nicht rechtzeitig geantwortet.',
  'error.serverTooOld':
    'Dieser RomM-Server hat Version {version}. Galleon benötigt Version {minimum} oder neuer — bitte aktualisieren Sie ihn.',
  'error.notAuthorised': 'Nicht berechtigt — melden Sie sich erneut an',
  'error.permissionDenied': 'Zugriff verweigert: {detail}',
  'error.rommReturned': 'RomM antwortete {status}: {detail}',
  'error.wrongCredentials': 'Falscher Benutzername oder falsches Passwort',
  'error.sessionExpired': 'Sitzung abgelaufen — melden Sie sich erneut an',
  'error.downloadInterrupted':
    'Die Übertragung von RomM brach nach {received} von {total} immer wieder ab.',
  'error.power': 'Der Rechner hat abgelehnt: {reason}',
  'error.powerUnavailable': 'Dieser Rechner kann darum nicht gebeten werden.',
  'error.noRoom': 'Nicht genug Platz: {needed} nötig, {free} frei in {path}.',
  'error.unsafeName': '{name} ist kein Name, den Galleon auf die Platte schreibt.',
  'error.downloadNotPublished':
    '{name} ist nicht die veröffentlichte Datei. Sie wurde gelöscht statt installiert.',
  'error.downloadCorrupt':
    'Was angekommen ist, ist nicht die Datei, die RomM hält, und wurde verworfen',
  'error.emptyResponseBody': 'RomM hat einen leeren Antwortkörper geliefert',
  'error.transferEndedEarly':
    'Der Download endete, bevor die ganze Datei angekommen war. Er wird fortgesetzt.',
  'error.saveEndedEarly':
    'Von {name} kam nur ein Teil von RomM an, daher blieb die Datei unberührt.',
  'error.saveBadTime':
    'Die Zeitangabe eines Spielstands ist unlesbar ({value}), daher wurde er nicht verglichen.',
  'error.saveNotBackedUp':
    '{name} konnte vorher nicht gesichert werden und wurde deshalb nicht verändert.',
  'error.saveIsFolder':
    '{name} ist auf diesem Gerät ein Ordner, daher wurde keine Datei darüber geschrieben.',
  'error.saveTreeTooLarge':
    'Dieser Spielstand-Ordner ist zu groß, um als ein Archiv gesendet zu werden.',
  'error.emptyAssetBody': 'Leerer Dateiinhalt',
  'error.credentialsRequired': 'Benutzername und Passwort sind erforderlich',
  'error.tokenRequired': 'Ein API-Token ist erforderlich',
  'error.noRommixSignin':
    'Hier gibt es keine RomMix-Anmeldung zum Übernehmen. Koppeln Sie stattdessen dieses Gerät.',
  'error.couldNotSignIn': 'Anmeldung nicht möglich',

  'error.notDownloadedForEmulator':
    'Diese ROM ist nicht für den Emulator heruntergeladen, den diese Plattform verwendet',
  'error.notDownloadedYet': 'Diese ROM ist noch nicht heruntergeladen',
  'error.cardNotInserted': 'Dieses Spiel liegt auf einer Karte, die nicht eingelegt ist',
  'error.downloadWaitsForCard':
    'Wartet auf die Karte: legen Sie sie ein und setzen Sie diesen Download fort',
  'error.libraryMoveBusy':
    'Die Bibliothek kann während eines Downloads nicht verschoben werden: Lassen Sie die Downloads fertig laufen oder pausieren Sie sie',
  'error.libraryMoveInside': 'Dieser Ordner liegt in der Bibliothek: Wählen Sie einen außerhalb',
  'error.libraryMoveNoRoom': 'In {path} ist nicht genug Platz für die Spiele',
  'error.libraryFolderNotWritable': 'Galleon kann nicht in {path} schreiben',
  'error.libraryMoveIncomplete':
    'Die Kopie von {name} ist unvollständig, das Spiel bleibt, wo es war',
  'error.downloadedForOther':
    'Diese Kopie wurde für einen anderen Emulator heruntergeladen. Laden Sie sie erneut für den ' +
    'herunter, den diese Plattform jetzt verwendet.',
  'error.noEmulatorForSystem': 'Kein installierter Emulator kann „{system}“ ausführen.',
  'error.noEmulatorInstallOne':
    'Kein installierter Emulator kann „{system}“ ausführen. Installieren Sie {name} und ' +
    'versuchen Sie es erneut.',
  'error.noFolderMapping':
    'Galleon weiß nicht, welchem Ordner „{platform}“ entspricht. Fügen Sie „{slug}“ zu ' +
    'systemOverrides in settings.json hinzu.',
  'error.noRomFolder': 'Galleon weiß nicht, wo {name} seine Spiele ablegt',

  'error.unknownEmulator': 'Galleon kennt keinen Emulator namens {id}',
  'error.emulatorNotInstalled': '{name} ist nicht installiert',
  'error.cannotInstall': 'Galleon kann {name} nicht für Sie installieren',
  'error.assetNotRunnable': '{asset} ist nichts, was Galleon ausführen kann',
  'error.assetWrongArch': '{asset} ist nicht für diesen Rechner gebaut ({arch})',
  'error.notAFlatpak': '{name} wird nicht als Flatpak verteilt',

  'error.rootMustBeAbsolute': 'Der Galleon-Ordner muss ein absoluter Pfad sein',
  'error.romMixHomeSet':
    'GALLEON_HOME ist gesetzt und hat Vorrang vor dem hier gewählten Ordner. Entfernen Sie es und ' +
    'starten Sie Galleon neu, um den Ordner aus den Einstellungen heraus zu verschieben.',
  'error.startOnBootNotFromSteam':
    '„Beim Systemstart öffnen“ gibt es nur, wenn Galleon aus Steam gestartet wurde',
  'error.startOnBootFailed': '„Beim Systemstart öffnen“ lässt sich nicht ändern: {reason}',
  'error.onlyWebAddresses': 'Galleon öffnet nur Webadressen',

  'error.biosListFailed': 'Die BIOS-Dateien auf dem Server sind nicht lesbar: {reason}',
  'error.biosGone': 'Diese BIOS-Datei liegt nicht mehr auf dem Server',
  'error.biosUnverified': '{name} ist von RomM nicht geprüft und wurde deshalb nicht installiert',
  'error.biosNowhere': 'Galleon hat keinen Ort für diese BIOS-Datei',

  'error.assetGone': '{file} ist nicht mehr da, um gelöscht zu werden',
  'error.assetNotLocal': '{file} liegt nicht auf diesem Gerät, um gelöscht zu werden',
  'error.assetNotRemote': '{file} liegt nicht auf RomM, um gelöscht zu werden',

  'error.emptyArchive': '{name} kam als Archiv ohne Inhalt an.',
  'error.cannotOpenArchive': 'Archiv lässt sich nicht öffnen',
  'error.badZipEntry': 'Ungültiger Zip-Eintrag',
  'error.releasesResponded': '{api} antwortete {status}',
  'error.assetDownloadFailed': 'Download fehlgeschlagen: {url} antwortete {status}',
  'error.noAppImageInArchive': '{archive} enthält kein AppImage',

  // -- ein Spiel starten ----------------------------------------------------

  'launch.installingCore': 'Der Core {core} wird installiert…',
  'launch.installingCorePercent': 'Der Core {core} wird installiert… {percent} %',
  'launch.alreadyRunning': 'Es läuft bereits ein Spiel',
  'launch.cannotRunSystem':
    '{emulator} kann „{system}“ nicht ausführen. Wählen Sie auf dem Emulatoren-Bildschirm ' +
    'einen anderen Emulator für diese Plattform, oder installieren Sie einen, der sie abdeckt.',
  'launch.launcherMissing':
    '{emulator} hat keinen Launcher für „{system}“ installiert. Fügen Sie einen in {emulator} ' +
    'hinzu, oder wählen Sie auf dem Emulatoren-Bildschirm einen anderen Emulator für diese ' +
    'Plattform.',
  'launch.stoppedBeforeStart': 'Vor dem Start des Spiels abgebrochen',
  'launch.checkingSave': 'Spielstand wird geprüft…',
  'launch.downloadingSave': 'Spielstand wird heruntergeladen…',
  'launch.launching': 'Wird gestartet…',
  'steam.notInstalled': 'Dieses Steam-Spiel ist nicht mehr installiert.',
  'steam.addSteamRunning':
    'Steam läuft und schreibt seine Verknüpfungsliste beim Beenden neu. Beende Steam (Steam > Beenden) und führe dies dann erneut aus. Es wurde nichts geändert.',
  'steam.addNoSteamUser':
    'Kein Steam-Benutzer gefunden. Öffne Steam einmal und melde dich an, dann führe dies erneut aus. Es wurde nichts geändert.',
  'steam.addDone_one': 'Galleon ist für {count} Steam-Benutzer in Steam.',
  'steam.addDone_other': 'Galleon ist für {count} Steam-Benutzer in Steam.',
  'steam.addUnreadable_one':
    '{count} Steam-Verknüpfungsliste ließ sich nicht genau lesen und blieb unverändert.',
  'steam.addUnreadable_other':
    '{count} Steam-Verknüpfungslisten ließen sich nicht genau lesen und blieben unverändert.',
  'steam.addNext': 'Öffne Steam: Galleon ist in deiner Bibliothek.',
  'steam.addBackups':
    'Die geänderten Listen wurden vorher daneben gesichert, als shortcuts.vdf.galleon-backup-*.',
  'steam.addFailed':
    'Das Hinzufügen von Galleon zu Steam wurde abgebrochen: {reason}. Jede bereits geänderte Liste hat daneben eine Sicherung.',
  'launch.badLaunchFile':
    "The emulator's launch file {name} cannot be written: it is not a plain file name", // TODO(i18n)
  'launch.badSettingsFile':
    "The emulator's settings file {name} cannot be changed: it is outside the emulator's config folder", // TODO(i18n)
  'launch.syncWarning': 'Warnung beim Spielstand-Abgleich: {details}',
  'launch.hardcoreHeldBack':
    'Der Hardcore-Modus von RetroAchievements ist an, daher wurden Einstellungen, die er nicht erlaubt, für dieses Spiel weggelassen.',
  'launch.shaderMissing':
    'Ein für dieses Spiel eingestellter Shader wurde nicht gefunden, daher lief es ohne.',
  'launch.shaderFailed':
    'Ein für dieses Spiel eingestellter Shader konnte nicht geladen werden, daher lief es ohne.',
  'launch.couldNotStartEmulator': 'Der Emulator ließ sich nicht starten: {reason}',
  'launch.couldNotStartNamed': '{name} ließ sich nicht starten: {reason}',
  'launch.emulatorCrashed': 'Der Emulator wurde mittendrin beendet ({signal}).',
  'launch.emulatorReported': 'Der Emulator meldete: {detail}',
  'launch.quitImmediatelyDetail': 'Der Emulator beendete sich sofort: {detail}',
  'launch.quitImmediately': 'Der Emulator beendete sich sofort.',
  'launch.quitImmediatelySignal': 'Der Emulator wurde sofort beendet ({signal}).',
  'launch.quitImmediatelyCode': 'Der Emulator beendete sich sofort (Code {code}).',
  'launch.emulatorQuitDetail': '{name} beendete sich sofort: {detail}',
  'launch.emulatorQuitCode': '{name} beendete sich sofort (Code {code}).',

  'core.noneForMachine':
    'Für diesen Rechner ist kein {core}-Core veröffentlicht. Installieren Sie ihn über den ' +
    'Online Updater des Emulators.',
  'core.downloadFailed': 'Der Core {core} ließ sich nicht herunterladen: {url} antwortete {status}',
  'core.missingFile': 'Der Download von {core} enthielt {file} nicht',

  'host.addingFlathub': 'Die Flathub-Quelle wird hinzugefügt…',
  'host.flathubFailed':
    'Das Flathub-Remote konnte nicht hinzugefügt werden. Fügen Sie es von Hand hinzu mit: ' +
    'flatpak remote-add --user --if-not-exists {remote} {repo}',
  'host.suspiciousAppId': 'Installation einer verdächtigen App-ID verweigert: {appId}',
  'host.flatpakFailed': 'flatpak ließ sich nicht ausführen: {reason}'
}
