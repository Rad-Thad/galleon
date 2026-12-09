import type { Catalog } from './catalog.ts'

/**
 * RomMix en español.
 *
 * Declarado como `Catalog`: una entrada añadida a `en.ts` y olvidada aquí falla
 * en la comprobación de tipos, en lugar de salir calladamente en inglés.
 *
 * Los nombres propios no se traducen — RomM, RomMix, Flatpak, Flathub,
 * AppImage, BIOS — ni las etiquetas que el usuario va a buscar dentro de otro
 * programa: «Tools → Install Firmware» está escrito en un menú que sigue en
 * inglés.
 *
 * Se tutea, que es como habla el resto de una interfaz de salón.
 */
export const es: Catalog = {
  // -- palabras compartidas -------------------------------------------------

  'action.back': 'Atrás',
  'action.cancel': 'Cancelar',
  'action.cancelDownload': 'Cancelar la descarga',
  'action.pause': 'Pausar',
  'action.resume': 'Reanudar',
  'action.close': 'Cerrar',
  'action.keep': 'Conservarlo',
  'action.delete': 'Eliminar',
  'action.next': 'Siguiente',
  'action.select': 'Elegir',
  'action.open': 'Abrir',
  'action.search': 'Buscar',
  'action.navigate': 'Navegar',
  'action.menu': 'Menú',
  'action.type': 'Escribir',
  'keyboard.shift': 'Mayús',
  'keyboard.space': 'Espacio',
  'keyboard.delete': 'Borrar',
  'keyboard.done': 'Listo',
  'keyboard.help': '{a} escribe la tecla, {b} borra, {start} termina.',
  'action.install': 'Instalar',
  'action.installAll': 'Instalar todo',
  'action.reinstall': 'Reinstalar',
  'action.uninstall': 'Desinstalar',
  'action.download': 'Descargar',
  'action.tryAgain': 'Reintentar',
  'action.trying': 'Reintentando…',
  'action.checking': 'Comprobando…',
  'action.installing': 'Instalando…',
  'action.starting': 'Arrancando…',
  'action.expand': 'Desplegar',
  'action.collapse': 'Plegar',
  'action.moveUp': 'Subir',
  'action.moveDown': 'Bajar',
  'action.previousTab': 'Pestaña anterior',
  'action.nextTab': 'Pestaña siguiente',
  'action.rowActions': 'Acciones de la fila',
  'action.openInBrowser': 'Abrir en un navegador',

  'value.on': 'Activado',
  'value.off': 'Desactivado',
  'value.yes': 'sí',
  'value.no': 'no',
  'value.yesTitle': 'Sí',
  'value.noTitle': 'No',
  'value.auto': 'Auto',
  'value.none': 'Ninguno',
  'value.unknown': 'desconocida',
  'value.never': 'nunca',
  'value.notConfigured': 'Sin configurar',
  'value.progressBytes': '{received} de {total}',
  'value.progressFiles': 'Archivo {done} de {total}',

  'key.enter': 'Intro',
  'key.esc': 'Esc',

  // -- el armazón de la aplicación ------------------------------------------

  'nav.home': 'Inicio',
  'nav.library': 'Biblioteca',
  'nav.collections': 'Colecciones',
  'nav.downloads': 'Descargas',
  'nav.emulators': 'Emuladores',
  'nav.bios': 'BIOS',
  'nav.settings': 'Ajustes',

  'app.notConnected': 'Sin conexión',
  'app.offline': 'Sin conexión',
  'app.offlineNotice':
    'Galleon está en modo sin conexión: no se puede contactar con el servidor RomM.',
  'app.loading': 'Cargando',
  'app.qrCode': 'Código QR',
  'app.credit': 'Desarrollado con {heart} por leclercb',
  'app.version': 'v{version} · {channel}',
  'app.buildVersion': 'v{version} · {commit} · {channel}',
  'app.quitTitle': '¿Salir de Galleon?',
  'app.stay': 'Quedarse',
  'app.sleep': 'Suspender',
  'app.restartMachine': 'Reiniciar',
  'app.turnOff': 'Apagar',
  'app.quit': 'Salir',
  'app.quitRomMix': 'Salir de Galleon',
  'app.backToSteam': 'Volver a Steam',
  'app.switchToDesktop': 'Cambiar al escritorio',
  'app.gettingReady': 'Preparando',
  'app.gameRunning': 'Juego en marcha',
  'app.emulatorHasFocus': 'El emulador tiene el control. Ciérralo para volver.',
  'app.emulatorRunning': '{name} está en marcha',
  'app.holdToClose': 'Mantén {key} para cerrarlo desde aquí.',
  'app.closeEmulator': 'Cerrar el emulador',
  'app.playingOnSteam': 'Jugando en Steam',
  'app.steamHasFocus': '{name} se está ejecutando en Steam. Ciérralo allí y vuelve.',
  'app.holdToReturn': 'Mantén {key} para volver a Galleon.',
  'app.backToGalleon': 'Volver a Galleon',
  'app.notClosing': 'No se ha cerrado. Forzarlo pierde todo lo que no haya guardado.',
  'app.holdToForce': 'Mantén {key} otra vez para forzarlo.',
  'app.forceClose': 'Forzar el cierre',
  'app.askingEmulatorToQuit': 'Pidiendo al emulador que se cierre…',
  'app.cancelLaunch': 'Cancelar',
  'app.holdToCancel': 'Mantén {key} para cancelar.',
  'app.cancellingLaunch': 'Cancelando. Una partida que se está escribiendo se termina antes…',
  'app.closingEmulatorNow': 'Cerrándolo ahora…',
  'app.couldNotClose': 'Sigue en ejecución. Galleon no tiene otra forma de cerrarlo.',

  // -- avisos del armazón ---------------------------------------------------

  'toast.updateAvailable': 'Galleon {version} está disponible',
  'toast.updateAvailableSettings': 'Galleon {version} está disponible — mira en Ajustes',
  'toast.updateReadyRestart': 'Galleon {version} está listo — reinicia para usarlo',
  'toast.updateReadyQuit': 'Galleon {version} está listo — sal y vuelve a abrirlo',
  'toast.downloadComplete': 'Descarga terminada',
  'toast.downloadPaused': 'Descarga en pausa',
  'toast.downloadWaitingForServer': 'Esperando a que RomM vuelva',
  'toast.downloadResumed': 'Descarga reanudada',
  'toast.downloadRequeued': 'De vuelta en la cola',
  'toast.downloadCancelled': 'Descarga cancelada',
  'toast.adoptedOne': 'Ya estaba en el disco — añadido a tu biblioteca',
  'toast.adoptedMany_one': '{count} juego ya estaba en el disco — añadido a tu biblioteca',
  'toast.adoptedMany_other': '{count} juegos ya estaban en el disco — añadidos a tu biblioteca',

  // -- la demo publicada ----------------------------------------------------

  'demo.notAvailable': 'No disponible en la vista previa web',
  'demo.noEmulator': 'No hay ningún emulador en la vista previa web',
  'demo.noFirmware': 'No existe ese firmware',
  'demo.nothingToReplace': 'Esta es la vista previa web, así que aquí no hay nada que reemplazar.',
  'demo.nothingChecked': 'Esta es la vista previa web: en realidad no se ha comprobado nada.',
  'demo.connectionClosed':
    'El servidor cerró la conexión antes de que el archivo estuviera completo.',
  'demo.variantFaster': 'más rápido, menos fiel',
  'demo.variantDefault': 'la elección de Galleon',
  'demo.title': 'Galleon — demo',
  'demo.description':
    'La interfaz de Galleon, sobre la biblioteca homebrew de la demo pública de RomM. No hay ' +
    'ningún servidor ni emulador de por medio, y no se descarga nada.',

  // -- primera configuración ------------------------------------------------

  'setup.stepOf': 'Paso {step} de {total}',
  'setup.interfaceTitle': '¿Qué aspecto debe tener Galleon?',
  'setup.interfaceSubtitle':
    'Su idioma, sus colores y su tamaño. Todo se puede cambiar luego en los ajustes.',
  'setup.scaleHint': 'Toda la interfaz, no solo el texto.',
  'setup.storageTitle': '¿Dónde deben ir los juegos descargados?',
  'setup.storageSubtitle':
    'Dónde aterriza cada ROM. Más fácil de responder ahora que con juegos ya en el disco.',

  // -- ajustes que el asistente comparte ------------------------------------

  'control.scale': 'Escala',
  'storage.label': 'Dónde van los juegos descargados',
  'storage.hintShared':
    'Una sola carpeta para todo. Hay que apuntar cada emulador a ella una vez. Cambiar de ' +
    'emulador no mueve nada, y un juego se puede descargar antes de que esté instalado algo ' +
    'que lo ejecute.',
  'storage.hintPerEmulator':
    'La carpeta de ROM propia de cada emulador, para que los juegos aparezcan en su lista cuando ' +
    'lo abras tú. Cambiar de emulador para una plataforma obliga a descargar sus juegos otra vez.',
  'storage.toEmulatorTitle': '¿Guardar los juegos en la carpeta de cada emulador?',
  'storage.toEmulatorBody':
    'Las descargas irán a la carpeta de ROM del emulador que ejecute su plataforma. Eso es lo que ' +
    'las pone en su propia lista de juegos cuando lo abres tú, y lo que las ata a él:',
  'storage.toEmulatorChange':
    'Cambiar de emulador para una plataforma deja sus juegos en la carpeta del anterior. Galleon ' +
    'deja de contarlos como descargados y vuelve a ofrecerlos.',
  'storage.toEmulatorMissing':
    'Un juego no se puede descargar para una plataforma que aún no tiene ningún emulador ' +
    'instalado.',
  'storage.toEmulatorExisting':
    'Los juegos que ya están en la carpeta de Galleon se quedan ahí y se vuelven a ofrecer; vuelve ' +
    'atrás y reaparecen.',
  'storage.toEmulatorKeep': 'Mantener una sola carpeta',
  'storage.toEmulatorConfirm': 'Usar la carpeta de cada emulador',
  'storage.toSharedTitle': '¿Guardar todos los juegos en una sola carpeta?',
  'storage.toSharedBody':
    'Las descargas irán a la carpeta de ROM propia de Galleon, que no es una carpeta que ningún ' +
    'emulador lea hasta que se le indique:',
  'storage.toSharedSetup':
    'Añade esa carpeta a los directorios de juegos de cada emulador, o no listarán lo que Galleon ' +
    'haya descargado. La comprobación previa dice cuál es la carpeta.',
  'storage.toSharedFree':
    'Cambiar de emulador para una plataforma ya no moverá nada ni obligará a descargar nada otra ' +
    'vez, y un juego se puede descargar antes de que esté instalado lo que lo ejecuta.',
  'storage.toSharedExisting':
    'Los juegos que ya están en la carpeta de un emulador se quedan ahí y se vuelven a ofrecer; ' +
    'vuelve atrás y reaparecen.',
  'storage.toSharedKeep': 'Mantener la carpeta de cada emulador',
  'storage.toSharedConfirm': 'Usar una sola carpeta',
  'storage.optionEmulator': 'La carpeta de cada emulador',
  'storage.optionRomMix': 'Carpeta de Galleon',

  // -- conexión -------------------------------------------------------------

  'connect.rommixTitle': 'Usar el inicio de sesión de RomM de RomMix',
  'connect.rommixSubtitle':
    'En este dispositivo, RomMix ya ha iniciado sesión en {address}. Galleon puede usar esa misma sesión, sin emparejar nada.',
  'connect.rommixUse': 'Usar esta sesión',
  'connect.rommixDecline': 'Iniciar sesión de otra forma',
  'connect.title': 'Conectar con RomM',
  'connect.subtitle': 'Apunta Galleon a tu servidor RomM.',
  'connect.serverAddress': 'Dirección del servidor',
  'connect.serverAddressHint': 'La misma dirección que usas para la interfaz web de RomM.',
  'connect.howSignIn': '¿Cómo quieres iniciar sesión?',
  'connect.modeDevice': 'Emparejar este dispositivo',
  'connect.modeToken': 'Token de API',
  'connect.modePassword': 'Usuario y contraseña',
  'connect.deviceExplainer':
    'Galleon muestra un código corto que apruebas desde RomM en cualquier navegador. Ninguna ' +
    'contraseña escrita en la tele.',
  'connect.tokenHint': 'Crea uno en RomM, en Administration → Client tokens.',
  'connect.username': 'Usuario',
  'connect.password': 'Contraseña',
  'connect.contacting': 'Contactando con el servidor…',
  'connect.startPairing': 'Empezar el emparejamiento',
  'connect.connecting': 'Conectando…',
  'connect.connect': 'Conectar',
  'connect.connectedAs': 'Conectado a RomM como {user}',
  'connect.connectedOverHttp': 'Conectado por http (sin cifrar)',
  'connect.someone': 'usuario',
  'connect.pairTitle': 'Aprobar este dispositivo',
  'connect.pairExplainer':
    'Abre la dirección de abajo en un navegador donde ya hayas iniciado sesión en RomM, o escanea el código con un teléfono que lo esté, y aprueba el código que se muestra aquí.',
  'connect.pairOpen': 'Abrir en un navegador',
  'connect.pairExpiresIn': 'El código caduca en',
  'connect.pairTimeLeft': '{minutes} min {seconds} s',
  'connect.pairDenied':
    'El emparejamiento se rechazó en RomM. Vuelve a empezar para obtener un código nuevo.',
  'connect.pairExpired': 'El código de emparejamiento ha caducado. Inténtalo de nuevo.',
  'connect.pairNewCode': 'Obtener un código nuevo',

  // -- inicio ---------------------------------------------------------------

  'home.continuePlaying': 'Seguir jugando',
  'home.readyToPlay': 'Listos para jugar',
  'home.savesUploaded': 'Todas las partidas están subidas',
  'home.savesWaiting': 'Partidas pendientes de subir',

  'decky.notRunning': 'Galleon no se está ejecutando.',
  'decky.unreachable': 'Galleon se está ejecutando, pero no ha respondido.',
  'decky.playing': 'Jugando',
  'decky.nothingPlaying': 'Ningún juego en curso',
  'decky.downloads_one': '{count} descarga, {percent} %',
  'decky.downloads_other': '{count} descargas, {percent} %',
  'decky.savesOff': 'La subida de partidas guardadas está desactivada',
  'decky.offline': 'No se puede conectar con RomM',
  'decky.quitGame': 'Salir del juego',
  'decky.quitting': 'Cerrando el juego…',
  'decky.nothingToQuit': 'No había ningún juego en curso.',
  'decky.setup': 'Instalación',
  'decky.install': 'Instalar o actualizar Galleon',
  'decky.installNightly': 'Instalar la versión nightly',
  'decky.installing': 'Instalando Galleon… Puede tardar unos minutos.',
  'decky.installed': 'Galleon está instalado.',
  'decky.installFailed': 'La instalación no terminó: {reason}',
  'decky.addToSteam': 'Añadir Galleon a Steam',
  'decky.steamAdded': 'Galleon está en tu biblioteca de Steam.',
  'decky.steamRepaired': 'El acceso directo de Galleon en Steam está al día.',
  'decky.steamFailed': 'Steam no aceptó el acceso directo.',
  'decky.notInstalled': 'Instala Galleon primero.',

  'home.favourites': 'Favoritos',
  'home.recentlyAdded': 'Añadidos hace poco',
  'home.empty':
    'Tu biblioteca de RomM parece vacía. Añade algunas ROM en el servidor y lanza un análisis.',
  'home.emptyOffline': 'Todavía no hay nada descargado en este dispositivo.',
  'home.pressToOpen': 'Pulsa {key} para abrir',

  // -- biblioteca -----------------------------------------------------------

  'library.title': 'Biblioteca',
  'library.browseAll': 'Todo lo que hay en tu servidor RomM.',
  'library.count_one': '{count} juego',
  'library.count_other': '{count} juegos',
  'library.countOnPlatform_one': '{count} juego de {platform}',
  'library.countOnPlatform_other': '{count} juegos de {platform}',
  'library.searchPlaceholder': 'Título del juego…',
  'library.searchHint': 'Pulsa {key} para venir aquí, Esc para salir del campo.',
  'library.allPlatforms': 'Todas las plataformas',
  'library.scopeLabel': 'Mostrar:',
  'library.searchLabel': 'Buscar:',
  'library.platformLabel': 'Plataforma:',
  'library.scopeAll': 'Todos los juegos',
  'library.scopeDownloaded': 'Solo descargados',
  'library.noneDownloaded': 'Todavía no hay juegos descargados.',
  'library.platformChip': '{name} ({count})',
  'library.steamPlatform': 'Steam',
  'library.noMatches': 'Ningún juego coincide con esa búsqueda.',
  'library.thatIsAll_one': 'Es el único.',
  'library.thatIsAll_other': 'Eso es todo: {count} en total.',
  'library.downloadedMark': 'Descargado',
  'library.versions_one': '{count} versión',
  'library.versions_other': '{count} versiones',
  'versions.current': 'Versión actual',

  // -- las estanterías del usuario en RomM -----------------------------------

  'collections.mine': 'Colecciones',
  'collections.derived': 'Colecciones virtuales',
  'collections.count_one': '{count} colección',
  'collections.count_other': '{count} colecciones',
  'collections.openExpand': 'Abrir · Desplegar',
  'collections.subtitle': 'Las colecciones que has hecho en RomM, y las que RomM construye solo.',
  'collections.empty': 'Aún no hay colecciones en tu servidor RomM.',
  'collections.emptyShelf': 'No hay nada en esta colección.',
  'status.button': 'Progreso',
  'status.dialogTitle': '¿Por dónde vas?',
  'status.none': 'Sin indicar',
  'status.incomplete': 'Jugando',
  'status.finished': 'Terminado',
  'status.completed_100': 'Completado al 100 %',
  'status.retired': 'Abandonado',
  'status.never_playing': 'No es para mí',
  'status.set': 'Marcado como {status}',
  'status.cleared': 'Progreso borrado',
  'collections.button': 'Colecciones',
  'collections.dialogTitle': '¿En qué colecciones?',
  'collections.none': 'Aún no tienes colecciones en RomM. Crea una allí y aparecerá aquí.',
  'collections.on': 'Dentro',
  'collections.off': 'Añadir',
  'collections.add': 'Añadir a esta colección',
  'collections.remove': 'Quitar de esta colección',

  // -- descargas ------------------------------------------------------------

  'downloads.onDisk_one': '{count} juego en el disco · {size}',
  'downloads.onDisk_other': '{count} juegos en el disco · {size}',
  'downloads.now': 'Descargar ahora',
  'downloads.next': 'Descargar a continuación',
  'downloads.notResumable': 'no se puede reanudar',
  'downloads.waitingForServer': 'esperando al servidor',
  'downloads.stalled': 'detenida',
  'downloads.leftSeconds': 'quedan {seconds} s',
  'downloads.leftMinutes': 'quedan {minutes} min {seconds} s',
  'downloads.leftHours': 'quedan {hours} h {minutes} min',
  'downloads.state.paused': 'En pausa',
  'downloads.state.stalled': 'Esperando a RomM',
  'downloads.state.queued': 'En espera',
  'downloads.state.downloading': 'Descargando',
  'downloads.state.checking': 'Comprobando',
  'downloads.state.extracting': 'Extrayendo',
  'downloads.state.installing': 'Instalando',
  'downloads.state.done': 'Instalado',
  'downloads.state.error': 'Fallido',
  'downloads.state.cancelled': 'Cancelado',
  'downloads.sort.recent': 'Añadidos hace poco',
  'downloads.sort.largest': 'Los más grandes primero',
  'downloads.sort.name': 'Nombre',
  'downloads.tabActivity': 'Actividad',
  'downloads.tabDevice': 'En este dispositivo',
  'downloads.checkingTitle': 'Comprobando tu biblioteca',
  'downloads.checkedOf': '{checked} de {total} juegos comprobados',
  'downloads.askingRomM': 'Preguntando a RomM qué tienes…',
  'downloads.checkExplainer':
    'Cada juego del servidor se compara con la carpeta en la que se instalaría.',
  'downloads.nothingTransferring': 'No hay transferencias. Elige un juego y pulsa Descargar.',
  'downloads.recent': 'Recientes',
  'downloads.clearFinished': 'Limpiar las terminadas',
  'downloads.cleared_one': '{count} transferencia terminada eliminada',
  'downloads.cleared_other': '{count} transferencias terminadas eliminadas',
  'downloads.driveFree': '{free} libres',
  'downloads.driveOf': 'de {total}',
  'downloads.sortBy': 'Orden: {mode}',
  'downloads.groupBySystem': 'Agrupar por sistema: {value}',
  'downloads.syncWithDisk': 'Contrastar con el disco',
  'downloads.nothingDownloaded': 'Aún no hay nada descargado. Elige un juego y pulsa Descargar.',
  'downloads.showMore': 'Mostrar {count} más de {total}',
  'downloads.openExpand': 'Abrir · Desplegar',
  'downloads.groupMeta_one': '{count} juego · {size}',
  'downloads.groupMeta_other': '{count} juegos · {size}',
  'downloads.fileCount_one': '{count} archivo',
  'downloads.fileCount_other': '{count} archivos',
  'downloads.syncFound_one': '{count} encontrado en el disco',
  'downloads.syncFound_other': '{count} encontrados en el disco',
  'downloads.syncRemoved_one': '{count} que ya no está',
  'downloads.syncRemoved_other': '{count} que ya no están',
  'downloads.syncUnchanged_one': '{count} juego comprobado — nada ha cambiado',
  'downloads.syncUnchanged_other': '{count} juegos comprobados — nada ha cambiado',
  'downloads.uninstalled': 'Desinstalado',

  'uninstall.title': '¿Desinstalar este juego?',
  'uninstall.body': 'El juego se borrará de {folder}. Tus partidas guardadas en RomM se conservan.',
  'uninstall.freeing': 'Desinstalar y liberar {size}',

  // -- BIOS -----------------------------------------------------------------

  'bios.allInPlace': 'Todos los archivos BIOS que Galleon conoce están en su sitio.',
  'bios.missingSummary_one': 'Falta {count} archivo, {fetchable} de ellos en tu servidor RomM',
  'bios.missingSummary_other': 'Faltan {count} archivos, {fetchable} de ellos en tu servidor RomM',
  'bios.explainer':
    'Los archivos BIOS vienen de tu servidor RomM. Súbelos allí bajo una plataforma y Galleon ' +
    'los copia al emulador que la ejecuta. No viene nada de ningún otro sitio.',
  'bios.nothingToInstall': 'Nada que instalar',
  'bios.recheck': 'Volver a comprobar',
  'bios.noPlatforms': 'Aún no hay plataformas en tu servidor RomM.',
  'bios.installingTitle': 'Instalando archivos BIOS',
  'bios.workingOut': 'Averiguando qué falta…',
  'bios.checkedAllInPlace': 'Comprobado — todos los archivos BIOS están en su sitio',
  'bios.checkedMissing_one': 'Comprobado — sigue faltando {count} archivo',
  'bios.checkedMissing_other': 'Comprobado — siguen faltando {count} archivos',
  'bios.fileInstalled': '{file} instalado',
  'bios.syncInstalled_one': '{count} instalado',
  'bios.syncInstalled_other': '{count} instalados',
  'bios.syncFailed_one': '{count} fallido',
  'bios.syncFailed_other': '{count} fallidos',
  'bios.syncUnavailable_one': '{count} que no está en el servidor',
  'bios.syncUnavailable_other': '{count} que no están en el servidor',
  'bios.syncUnverified_one': '{count} sin verificar, para que lo instales tú',
  'bios.syncUnverified_other': '{count} sin verificar, para que los instales tú',
  'bios.groupMeta_one': '{installed} de {count} archivo en su sitio',
  'bios.groupMeta_other': '{installed} de {count} archivos en su sitio',
  'bios.statusUnknown': 'Desconocido',
  'bios.statusMissing_one': 'Falta {count}',
  'bios.statusMissing_other': 'Faltan {count}',
  'bios.statusReady': 'Listo',
  'bios.itemInstalled': 'Instalado',
  'bios.itemRequired': 'Obligatorio',
  'bios.itemOptional': 'Opcional',
  'bios.itemVerified': 'Verificado',
  'bios.unverifiedTitle': '¿Instalar una BIOS sin verificar?',
  'bios.unverifiedBody':
    'RomM no pudo relacionar {file} con un volcado correcto conocido. Un volcado erróneo o dañado puede impedir que los juegos arranquen. Instálalo solo si confías en su origen.',
  'bios.unverifiedInstall': 'Instalar de todos modos',
  'bios.uploadedForPlatform': 'Subido a RomM para esta plataforma',
  'bios.notOnServer': 'No está en tu servidor',

  // Qué es cada archivo BIOS, en la línea bajo su nombre.

  'bios.note.scph5500': 'BIOS de PlayStation — Japón',
  'bios.note.scph5501': 'BIOS de PlayStation — Norteamérica',
  'bios.note.scph5502': 'BIOS de PlayStation — Europa',
  'bios.note.saturnBios': 'BIOS de Saturn, con el nombre que leen la mayoría de los núcleos',
  'bios.note.sega101': 'BIOS de Saturn — Japón',
  'bios.note.mpr17933': 'BIOS de Saturn — Norteamérica y Europa',
  'bios.note.segaCdU': 'BIOS de Sega CD — Norteamérica',
  'bios.note.segaCdE': 'BIOS de Mega-CD — Europa',
  'bios.note.segaCdJ': 'BIOS de Mega-CD — Japón',
  'bios.note.dcBoot': 'ROM de arranque de Dreamcast',
  'bios.note.dcFlash': 'Flash de Dreamcast, guarda el reloj y la región',
  'bios.note.syscard3': 'PC Engine CD System Card 3',
  'bios.note.neogeo': 'Conjunto de BIOS de Neo Geo',
  'bios.note.neocd': 'BIOS de Neo Geo CD — modelo CDZ',
  'bios.note.disksys': 'BIOS del Famicom Disk System',
  'bios.note.gbaBios': 'BIOS de Game Boy Advance — mejora la precisión',
  'bios.note.ndsBios7': 'BIOS ARM7 de Nintendo DS',
  'bios.note.ndsBios9': 'BIOS ARM9 de Nintendo DS',
  'bios.note.ndsFirmware': 'Firmware de Nintendo DS',
  'bios.note.prodKeys': 'Claves maestras de la consola — sin ellas no se descifra nada',
  'bios.note.titleKeys': 'Claves por título, para juegos instalados, actualizaciones y DLC',
  'bios.note.panafz10': 'BIOS de 3DO — Panasonic FZ-10',
  'bios.note.cdimono1': 'ROM de arranque del CD-i, en un solo archivo',
  'bios.note.lynxboot': 'ROM de arranque de Atari Lynx',
  'bios.note.atari5200': 'BIOS de Atari 5200',
  'bios.note.atari7800': 'BIOS de Atari 7800 — Norteamérica',
  'bios.note.tos': 'Imagen TOS de Atari ST',
  'bios.note.jaguarCd': 'ROM de arranque de Jaguar CD — sustituye a la del núcleo',
  'bios.note.colecovision': 'BIOS de ColecoVision',
  'bios.note.pcfx': 'BIOS de PC-FX',
  'bios.note.n88': 'BIOS de PC-8801',
  'bios.note.n88Ext': 'BIOS de extensión de PC-8801',
  'bios.note.n88Disk': 'BIOS de disco de PC-8801 — sin él no carga ninguna imagen de disco',
  'bios.note.n88Kanji': 'Fuente kanji de PC-8801',
  'bios.note.np2Bios': 'BIOS de PC-9801 — sin él, el núcleo recurre al suyo',
  'bios.note.np2Font': 'Fuente de PC-9801, para mostrar el texto',
  'bios.note.np2Sound': 'ROM de la tarjeta de sonido de PC-9801',
  'bios.note.x1Ipl': 'ROM IPL de Sharp X1',
  'bios.note.x68000Ipl': 'ROM IPL de X68000',
  'bios.note.x68000Cgrom': 'ROM del generador de caracteres de X68000',
  'bios.note.kickstart13': 'Kickstart 1.3 — Amiga 500',
  'bios.note.kickstart31A1200': 'Kickstart 3.1 — Amiga 1200',
  'bios.note.kickstart31Cd32': 'Kickstart 3.1 — CD32',
  'bios.note.kickstart31Cd32Ext': 'ROM extendida de CD32',
  'bios.note.macIIRom': 'ROM de Macintosh II',
  'bios.note.vircon32Bios': 'BIOS de Vircon32 — sustituye a la que trae el núcleo',

  // Sistemas cuyo BIOS es más que un archivo que copiar.

  'bios.setup.ps2':
    'La PlayStation 2 necesita un BIOS extraído de una consola real. El nombre del archivo varía ' +
    'según el modelo, así que todo lo que se suba a RomM para esta plataforma se instala tal cual.',
  'bios.setup.ps3': 'La PlayStation 3 necesita su firmware, instalado por el propio RPCS3.',
  'bios.setup.psvita': 'La PlayStation Vita necesita un volcado de firmware instalado por Vita3K.',
  'bios.setup.n3ds':
    'La 3DS necesita sus fuentes compartidas y sus claves AES extraídas de una consola.',
  'bios.setup.switch':
    'La Switch necesita prod.keys y un volcado de firmware sacados de una consola.',
  'bios.setup.wiiu': 'La Wii U necesita claves y un volcado OTP sacados de una consola.',
  'bios.setup.saturn': 'Los núcleos de Saturn no coinciden en cómo se llama el archivo de BIOS.',
  'bios.setup.colecovision':
    'La ColecoVision usa un núcleo que lee una carpeta de máquina entera, no un solo archivo.',
  'bios.setup.x1':
    'El núcleo de X1 lee su ROM IPL de una carpeta xmil dentro de la carpeta de BIOS.',
  'bios.setup.x68000':
    'El núcleo de X68000 lee sus ROM de una carpeta keropi dentro de la carpeta de BIOS.',
  'bios.setup.n64dd':
    'El 64DD necesita su ROM IPL, que cada núcleo que lo ejecuta espera con un nombre distinto.',
  'bios.setup.pc98':
    'El núcleo de PC-98 lee su BIOS de una carpeta np2kai dentro de la carpeta de BIOS.',
  'bios.setup.cdimono1':
    'El núcleo de CD-i lee sus ROM de arranque de una carpeta same_cdi/bios dentro de la carpeta ' +
    'de BIOS.',

  // Por qué el BIOS de una plataforma no puede colocarse en absoluto.

  'bios.blockedNoMapping':
    'Galleon no tiene ninguna correspondencia de carpeta para {platform}, así que no sabe qué ' +
    'emulador la ejecuta. Añade una a systemOverrides en settings.json.',
  'bios.blockedNoEmulator': 'Ningún emulador instalado ejecuta {system}.',
  'bios.blockedNoFolder': 'Galleon no sabe dónde guarda {name} sus archivos BIOS.',

  // -- un juego -------------------------------------------------------------

  'game.fallbackTitle': 'Juego',
  'game.play': 'Jugar',
  'game.running': 'En marcha…',
  'game.resumeDownload': 'Reanudar la descarga ({percent} %)',
  'game.pauseDownload': 'Pausar la descarga ({percent} %)',
  'game.cancelDownload': 'Cancelar la descarga ({percent} %)',
  'game.addFavourite': 'Añadir a favoritos',
  'game.removeFavourite': 'Quitar de favoritos',
  'game.runWith': 'Ejecutar con',
  'game.pullSaves': 'Traer las partidas',
  'game.pushSaves': 'Enviar las partidas',
  'game.openBios': 'Abrir BIOS',
  'game.noEmulatorTitle': 'Sin emulador para {platform}',
  'game.noEmulatorBody':
    'Nada de lo instalado aquí ejecuta juegos de {platform}. Instala un emulador ahora, o descarga ' +
    'el juego e instala uno más tarde.',
  'game.noEmulatorNone':
    'Galleon no tiene ningún emulador para {platform}, así que no puede iniciar este juego. La ' +
    'descarga sigue funcionando.',
  'game.installEmulator': 'Instalar un emulador',
  'game.downloadAnyway': 'Descargar de todos modos',
  'setup.dontShowAgain': 'No mostrar esto otra vez',
  'game.readMore': 'Leer más',
  'game.showLess': 'Mostrar menos',
  'game.tabDetails': 'Detalles',
  'game.tabSaves': 'Partidas',
  'game.tabFiles': 'Archivos',
  'game.tabScreenshots': 'Capturas',
  'game.tabManual': 'Manual',
  'game.tabAchievements': 'Logros',
  'game.tabVersions': 'Versiones',
  'game.revision': 'Rev. {revision}',
  'game.ratingOutOf': '/ 100',
  'game.runningAsk':
    'El juego está en marcha. Galleon preguntará qué enviar a RomM cuando cierres el emulador.',
  'game.runningAuto':
    'El juego está en marcha. Galleon devolverá tus partidas a RomM cuando cierres el emulador.',
  'game.biosMissing_one':
    '{platform} necesita {files} para arrancar la mayoría de los juegos, y no está instalado.',
  'game.biosMissing_other':
    '{platform} necesita {files} para arrancar la mayoría de los juegos, y no están instalados.',
  'game.biosSetup': '{platform} necesita su BIOS en su sitio antes de que los juegos arranquen.',
  'setup.hidden': 'Pasos de configuración ocultos para {emulator}',
  'game.alreadyDownloaded': 'Ya estaba descargado',
  'game.cardNotInserted': 'Tarjeta no insertada',
  'game.downloadStarted': 'Descarga iniciada',
  'game.downloadQueued': 'Añadido a la cola',
  'game.couldNotStart': 'El juego no ha podido arrancar',
  'game.sessionEnded': 'Sesión terminada',
  'game.sessionPending_one': 'Sesión terminada — {count} archivo por enviar',
  'game.sessionPending_other': 'Sesión terminada — {count} archivos por enviar',
  'game.sessionSent_one': 'Sesión terminada — {count} partida enviada a RomM',
  'game.sessionSent_other': 'Sesión terminada — {count} partidas enviadas a RomM',
  'game.favouriteAdded': 'Añadido a favoritos en RomM',
  'game.favouriteRemoved': 'Quitado de favoritos',

  // Las cuatro preguntas antes de algo que no tiene vuelta atrás.

  'game.variantTitle': '¿Cómo deben ejecutarse los juegos de {system}?',
  'game.variantBody':
    '{emulator} ofrece varios. Recordado para {system} — cámbialo luego con Ejecutar con',
  'game.deleteSaveTitle': '¿Borrar esta partida?',
  'game.deleteStateTitle': '¿Borrar este estado?',
  'game.deleteAssetBody': '{file} — {location}',
  'game.deleteOnlyCopy': 'Es la única copia.',
  'game.deleteAt': 'Borrar {where}',
  'game.pushTitle_one': '¿Enviar {count} archivo a RomM?',
  'game.pushTitle_other': '¿Enviar {count} archivos a RomM?',
  'game.pushUploadedAs': 'Subido como {device}.',
  'game.pushSend': 'Enviar a RomM',
  'game.pushSendNoAsk': 'Enviar y no volver a preguntar',

  // -- lo que un envío está a punto de mandar -------------------------------

  'push.folderAsZip': 'carpeta, enviada como un único zip',
  'push.replaces': '{local} → RomM {remote}',
  'push.replacesFrom': '{local} → RomM {remote} · desde {device}',
  'push.sendsNew': '{local} → nuevo en RomM',
  'push.thisDevice': 'este dispositivo',
  'push.anotherDevice': 'otro dispositivo',
  'push.andMore_one': 'y {count} archivo más.',
  'push.andMore_other': 'y {count} archivos más.',

  // -- partidas guardadas ---------------------------------------------------

  'asset.save': 'Partida',
  'asset.state': 'Estado',

  'saves.synced': 'Sincronizada',
  'saves.syncedHint': 'Este dispositivo y RomM tienen el mismo archivo.',
  'saves.localNewer': 'Más reciente aquí',
  'saves.localNewerHint': 'Jugado desde la última subida. Enviar las partidas la mandará.',
  'saves.localOnly': 'No está en RomM',
  'saves.localOnlyHint': 'Solo en este dispositivo. Enviar las partidas la mandará.',
  'saves.unchecked': 'En este dispositivo',
  'saves.uncheckedHint':
    'En este dispositivo. No se ha podido preguntar a RomM, así que nada dice aquí si tiene este archivo.',
  'saves.waitingConflict':
    'Algunas partidas guardadas no se enviaron a RomM porque hay conflictos con las que ya están allí.',
  'saves.waitingConfirm':
    'Algunas partidas guardadas no se enviaron a RomM porque «Preguntar antes de enviar partidas a RomM» está activado.',
  'saves.settle': 'Resolver conflictos',
  'conflict.title': '¿Qué partida guardada conservar? {position} de {total}',
  'conflict.thisDevice': 'Este dispositivo',
  'conflict.romm': 'RomM',
  'conflict.body':
    'Conservar la de este dispositivo reemplaza la copia de RomM. Conservar la de RomM aparta antes la copia de este dispositivo. Omitir no cambia nada.',
  'conflict.keepDevice': 'Conservar la de este dispositivo',
  'conflict.keepRomm': 'Conservar la de RomM',
  'conflict.skip': 'Omitir',
  'conflict.keptDevice': '{file} de este dispositivo es ahora la de RomM',
  'conflict.keptRomm': '{file} de RomM es ahora la de este dispositivo',
  'conflict.notKept': 'No se pudo resolver {file}. Las dos copias siguen como estaban.',
  'conflict.none': 'No quedan conflictos para este juego.',
  'saves.sentAutomatically_one': 'Partidas guardadas de {count} juego subidas a RomM',
  'saves.sentAutomatically_other': 'Partidas guardadas de {count} juegos subidas a RomM',
  'saves.sentAutomaticallyOne': 'Partidas guardadas subidas a RomM',
  'saves.remoteNewer': 'Más reciente en RomM',
  'saves.remoteNewerHint': 'RomM tiene una copia más reciente. Traer las partidas la bajará.',
  'saves.remoteOnly': 'No está en este dispositivo',
  'saves.remoteOnlyHint': 'Solo en RomM. Traer las partidas la bajará.',
  'saves.otherEmulator': 'Incompatible',
  'saves.otherEmulatorHint': 'Escrita por otro emulador. Traer las partidas no la bajará.',
  'saves.stateNotSynced': 'Sin sincronizar',
  'saves.stateNotSyncedHint':
    'Los estados de este emulador solo cargan en el mismo núcleo, así que se quedan en el dispositivo que los creó.',
  'saves.fromDevice': 'desde {device}',
  'saves.scopeLocal': 'de este dispositivo',
  'saves.scopeRemote': 'de RomM',
  'saves.empty': 'No hay partidas de este juego, ni aquí ni en RomM.',
  'saves.emptyPlayable':
    'No hay partidas guardadas de este juego, ni aquí ni en RomM. Juégalo una vez y su partida aparecerá aquí.',
  'saves.nothingNewer': 'No hay nada más reciente en RomM',
  'saves.pulling': 'Obteniendo partidas',
  'saves.pushing': 'Enviando partidas',
  'saves.noLocalSaves': 'No hay partidas locales que enviar',
  'saves.allInSync': 'RomM ya tiene todas las partidas de este dispositivo',
  'saves.pulled_one': '{count} archivo descargado',
  'saves.pulled_other': '{count} archivos descargados',
  'saves.pushed_one': '{count} archivo enviado a RomM',
  'saves.pushed_other': '{count} archivos enviados a RomM',
  'saves.nothingSent': 'No se ha enviado nada',
  'saves.noAskAgain': 'Las partidas se enviarán sin preguntar',
  'saves.deleted': '{file} borrado {where}',
  // -- lo que un emulador concreto no puede sincronizar, y lo que le falta ----
  'saves.retrodeckPcsx2':
    'RetroDECK da a PCSX2 una sola tarjeta de memoria compartida por todos los juegos de PS2, así que no hay ninguna partida guardada que pertenezca a este. Los estados guardados sí se sincronizan.',
  'saves.retrodeckDuckstation':
    'RetroDECK da a DuckStation una sola tarjeta de memoria compartida por todos los juegos de PS1, así que no hay ninguna partida guardada que pertenezca a este. Los estados guardados sí se sincronizan.',
  'saves.pcsx2':
    'PCSX2 mantiene una sola tarjeta de memoria compartida por todos los juegos de PS2, así que no hay ninguna partida guardada que pertenezca a este. Los estados guardados sí se sincronizan.',
  'saves.armsx2':
    'ARMSX2 mantiene una sola tarjeta de memoria compartida por todos los juegos de PS2 y nombra los estados guardados según el disco y no según la ROM, así que no hay ninguna partida guardada de este juego que sincronizar.',
  'saves.dolphinStandalone':
    'Dolphin mantiene una tarjeta de memoria de GameCube por región y una NAND de Wii para todos los juegos, y nombra los estados guardados según el juego y no según la ROM, así que no hay ninguna partida guardada de este juego que sincronizar.',
  'saves.dolphin':
    'Dolphin mantiene una tarjeta de memoria de GameCube por región y una sola NAND de Wii para todos los juegos, así que no hay ninguna partida guardada que pertenezca a este. Los estados guardados sí se sincronizan.',
  'saves.primehack':
    'PrimeHack mantiene una sola tarjeta de memoria para todos los juegos, así que no hay ninguna partida guardada que pertenezca a este. Los estados guardados sí se sincronizan.',
  'saves.ppsspp':
    'PPSSPP archiva las partidas bajo el identificador de juego impreso dentro de la imagen de disco en lugar del nombre de la ROM, y Galleon no puede leerlo desde fuera del emulador.',
  'saves.rpcs3':
    'RPCS3 archiva las partidas bajo el identificador de título de PS3 en lugar del nombre de la ROM, que Galleon no puede asociar a este juego.',
  'saves.cemu':
    'Cemu archiva las partidas bajo el identificador de título de Wii U en lugar del nombre de la ROM, que Galleon no puede asociar a este juego.',
  'saves.vita3k':
    'Vita3K archiva las partidas bajo el identificador de título de Vita en lugar del nombre de la ROM, que Galleon no puede asociar a este juego.',
  'saves.xenia':
    'Xenia archiva las partidas bajo el identificador de título de Xbox 360 en lugar del nombre de la ROM, que Galleon no puede asociar a este juego.',
  'saves.flycastStandalone':
    'Flycast mantiene dos tarjetas de memoria VMU compartidas por todos los juegos de Dreamcast, así que no hay ninguna partida guardada de este juego que sincronizar. Los estados guardados se quedan en este dispositivo.',
  'saves.flycast':
    'Flycast mantiene dos tarjetas de memoria VMU compartidas por todos los juegos de Dreamcast, así que no hay ninguna partida guardada que pertenezca a este. Los estados guardados sí se sincronizan.',
  'saves.xemu':
    'xemu mantiene un solo disco duro de Xbox emulado para todos los juegos, así que no hay ninguna partida guardada que pertenezca a este.',
  'saves.xroar': 'XRoar no escribe partidas en batería; solo se sincronizan sus estados.',
  'saves.azahar':
    'Azahar guarda las partidas dentro de un árbol de tarjeta SD emulada indexado por identificador de título, que Galleon no puede asociar a este juego.',
  'saves.azaharStates':
    'Azahar guarda las partidas dentro de un árbol de tarjeta SD emulada indexado por identificador de título, que Galleon no puede asociar a este juego. Los estados guardados sí se sincronizan.',
  'saves.shadps4NoData': 'Galleon no ha encontrado dónde guarda shadPS4 sus datos de partida.',
  'saves.shadps4NoSerial':
    'Este juego no indica ningún número de serie de PS4, así que Galleon no puede saber cuál de las carpetas de guardado de shadPS4 es la suya.',
  'setup.edenRoms': 'Añade la carpeta de ROM de Galleon a Eden: File → Game Directories.',
  'setup.edenFirmware':
    'Instala el firmware en Eden: Tools → Install Firmware. Las claves se copian por ti.',
  'setup.edenControls': 'Configura tu mando en Eden: Emulation → Configure → Controls.',
  'setup.edenExitConfirm':
    'Desactiva la confirmación de salida de Eden: Emulation → Configure → General → Confirm ' +
    'exit while emulation is running.',
  'setup.edenStaging':
    'Instala el firmware en Eden: Tools → Install Firmware, apuntando al archivo de abajo.',
  'setup.shadps4Roms':
    'Añade la carpeta de ROM de Galleon a shadPS4, para que su lista de juegos encuentre lo que descargas.',

  'saves.switchNoTitleId':
    'Galleon no ha podido leer un identificador de título para este juego, que es con lo que ' +
    '{emulator} nombra su carpeta de partidas. Una ROM que lleve su identificador de título en el ' +
    'nombre del archivo, o un NSP o XCI sin modificar, se resuelve sola.',
  'saves.switchNoProfile':
    '{emulator} aún no tiene ningún perfil de usuario, así que una partida no tiene adónde ir. ' +
    'Ábrelo una vez y crea un perfil.',

  // -- los detalles de un juego ---------------------------------------------

  'details.company': 'Empresa',
  'details.series': 'Saga',
  'details.genres': 'Género',
  'details.released': 'Lanzamiento',
  'details.players': 'Jugadores',
  'details.modes': 'Modos',
  'details.regions': 'Región',
  'details.revision': 'Revisión',
  'details.languages': 'Idiomas',
  'details.tags': 'Etiquetas',
  'details.lastPlayed': 'Última partida',
  'details.played': 'Tiempo jugado',
  'details.toBeat': 'Tiempo para terminar',
  'details.installedTo': 'Instalado en',
  'details.systemFolder': 'Carpeta del sistema',
  'details.downloadedFor': 'Descargado para',
  'details.onDisk': 'En el disco',
  'details.appliedByLauncher': 'Aplicado por el lanzador',
  'details.appliedSetting': '{setting}: {value}',
  'details.downloaded': 'Descargado',
  'details.romMixFolder': 'La carpeta propia de Galleon',
  'details.empty': 'RomM no sabe nada más sobre este juego.',

  'files.tagBoth': 'Ambos',
  'files.tagServer': 'RomM',
  'files.tagDevice': 'Dispositivo',
  'files.hintBoth': 'En el servidor y en este dispositivo.',
  'files.hintServer': 'Solo en el servidor. Descarga el juego para tenerlo.',
  'files.hintDevice': 'Solo en este dispositivo. RomM no lo lista.',
  'files.empty':
    'RomM no lista ningún archivo de este juego, y en este dispositivo no hay ninguno.',
  'shots.empty': 'RomM no tiene capturas de este juego.',
  'shots.view': 'Ver',
  'shots.previous': 'Captura anterior',
  'shots.next': 'Captura siguiente',
  'shots.position': '{index} de {total}',
  'manual.previous': 'Página anterior',
  'manual.next': 'Página siguiente',
  'manual.read': 'Leer',
  'manual.missing': 'RomM no tiene manual para este juego.',
  'manual.offline': 'El manual está en tu servidor. Vuelve en cuanto Galleon pueda conectarse.',
  'achievements.progress': '{earned} de {total} conseguidos · {points} de {totalPoints} puntos',
  'achievements.notLinked':
    'Añade tu nombre de RetroAchievements a tu cuenta de RomM para ver tus logros.',
  'achievements.earnedIn':
    'Los logros se consiguen en {emulator}, que debe haber iniciado sesión en RetroAchievements.',
  'achievements.earnedInEmulator':
    'Los logros se consiguen en el emulador, que debe haber iniciado sesión en RetroAchievements.',
  'achievements.empty': 'RetroAchievements no tiene nada para este juego.',
  'achievements.points_one': '{count} punto',
  'achievements.points_other': '{count} puntos',
  'achievements.earned': 'Conseguido',
  'achievements.locked': 'Pendiente',

  // -- ajustes --------------------------------------------------------------

  'settings.tabGeneral': 'General',
  'settings.tabGames': 'Juegos',
  'settings.tabSystem': 'Sistema',

  'settings.server': 'Servidor',
  'settings.address': 'Dirección',
  'settings.signedInAs': 'Sesión iniciada como',
  'settings.rommVersion': 'Versión de RomM',
  'settings.tokenKept': 'Sesión guardada',
  'settings.tokenKeptValue': 'En un archivo que solo tu usuario puede leer (sin cifrar)',
  'settings.tokenRevoke':
    'Si pierdes este dispositivo, revoca su token en RomM en Administration → Client tokens.',
  'settings.missingScopes':
    'A esta sesión le faltan permisos que Galleon necesita: {scopes}. Vuelve a iniciar sesión para concederlos.',
  'settings.disconnect': 'Desconectar',
  'settings.disconnected': 'Desconectado de RomM',
  'settings.interface': 'Interfaz',
  'settings.sounds': 'Sonidos de navegación',
  'settings.soundsHint':
    'Un clic discreto cuando se mueve la selección, al elegir y al volver atrás.',
  'system.startup': 'Inicio',
  'system.startOnBoot': 'Abrir al arrancar',
  'system.startOnBootHint': 'El modo Juego abre Galleon por sí solo en cuanto Steam ha arrancado.',
  'system.startOnBootRecovery':
    'Si el modo Juego deja de arrancar, mantén Select durante la pantalla de arranque para iniciar en modo Escritorio y desactívalo desde allí.',
  'system.performance': 'Rendimiento',
  'system.reportTitle': 'Informar de un problema',
  'system.reportExplainer':
    'Guarda los registros, la comprobación previa y las versiones en uso en un único archivo zip, en la carpeta reports de la carpeta de Galleon. Antes se quitan las direcciones de servidor, contraseñas y tokens. No hay que enviar nada: el informe se recoge automáticamente la próxima vez que este dispositivo ejecute sus pruebas de dispositivo.',
  'system.reportProblem': 'Informar de un problema',
  'system.reportWriting': 'Escribiendo el informe…',
  'system.reportWritten':
    'Informe del problema guardado en {path}. Se recoge automáticamente la próxima vez que este dispositivo ejecute sus pruebas de dispositivo.',
  'settings.perfOverlay': 'Indicador de rendimiento',
  'settings.perfOverlayHint':
    'Tiempos de fotograma y frecuencias en una esquina. Mantén L3 y R3 a la vez para mostrarlo u ocultarlo en cualquier lugar.',
  'perf.screen': 'Pantalla: {screen}',
  'perf.frameTimes': 'Tiempo de fotograma p50 {p50} · p90 {p90} · p99 {p99} ms',
  'perf.janky': 'Fotogramas a tirones {pct} % a {hz} Hz',
  'perf.measuring': 'Midiendo…',
  'perf.cpu': 'CPU {governor} {cur}/{max} MHz',
  'perf.gpu': 'GPU {governor} {cur}/{max} MHz',
  'perf.profile': 'Perfil de Armada: {profile} (arranca en {start})',
  'perf.armadaPerf': 'Perf de Armada: {state}',
  'perf.unknown': 'desconocido',
  'settings.scaleHint': 'Auto sigue a la pantalla: el doble de grande en un televisor 4K.',
  'settings.language': 'Idioma',
  'settings.languageHint': 'Auto sigue el idioma configurado en esta máquina.',
  'settings.dateFormat': 'Formato de fecha',
  'settings.dateFormatHint':
    'Cómo se escribe cada fecha — {example}. La hora siempre es de 24 horas.',
  'settings.date.dmy': 'Día primero',
  'settings.date.mdy': 'Mes primero',
  'settings.date.iso': 'ISO 8601',
  'settings.date.language': 'Seguir el idioma',
  'settings.theme': 'Tema',
  'settings.themeHint': 'Los colores con los que se dibuja todo.',
  'settings.themeBody': 'La pantalla de detrás se dibuja con el tema resaltado.',
  'settings.themeCurrent': 'En uso',
  'settings.theme.midnight': 'Medianoche',
  'settings.theme.daylight': 'Luz de día',
  'settings.theme.lamplight': 'Luz de lámpara',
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
  'settings.theme.crt': 'Tubo catódico',
  'settings.theme.arcade': 'Recreativa',
  'settings.theme.paper': 'Papel',
  'settings.theme.contrast': 'Alto contraste',
  'power.hintTitle': 'Armada is on {profile}', // TODO(i18n)
  'power.hintBody':
    'For smoother browsing, set Performance for this app: Quick Access → Armada Control.', // TODO(i18n)
  'power.hintOk': 'OK', // TODO(i18n)
  'power.hintNever': "Don't show again", // TODO(i18n)
  'themes.noticeTitle': 'Galleon ya tiene temas',
  'themes.noticeBody':
    'La interfaz puede dibujarse con otros colores: un tema claro o uno tomado de una consola. Cada uno se muestra en pantalla antes de conservarlo.',
  'themes.noticeChoose': 'Elegir un tema',
  'themes.noticeLater': 'Ahora no',
  'settings.support': 'Apoyar a RomMix',
  'settings.supportBody':
    'Galleon se basa en RomMix, que Benjamin Leclerc escribió y regala. Puedes invitarle a un café.',
  'settings.buyCoffee': 'Invitarme a un café',
  'settings.scanOrOpen': 'Escanea esto con el móvil, o ábrelo en un navegador de esta máquina.',
  'settings.application': 'Aplicación',
  'settings.toggleFullscreen': 'Alternar pantalla completa',

  'settings.gamesOnDisk': 'Juegos en el disco',
  'settings.storageToRomMix':
    'Las descargas nuevas van a la carpeta de Galleon — indícasela a cada emulador',
  'settings.storageToEmulator': 'Las descargas nuevas van a la carpeta propia de cada emulador',
  'settings.sharedFolderNote':
    'Los juegos se escriben en {path}/<sistema>. Los juegos ya descargados en la carpeta ' +
    'propia de un emulador se quedan ahí y se vuelven a ofrecer para descarga; vuelve atrás y ' +
    'reaparecen.',
  'settings.libraryFolder': 'Carpeta de la biblioteca',
  'settings.libraryFolderHint':
    'Dónde se guardan los juegos. Al elegir otra carpeta verás qué se movería, y su tamaño, antes de que se mueva nada.',
  'settings.libraryInternal': 'Este dispositivo',
  'settings.libraryCard': 'Tarjeta SD {label}',
  'settings.libraryFree': '{size} libres',
  'settings.libraryInUse': 'En uso',
  'settings.libraryMoveHere': 'Mover aquí',
  'libraryMove.title': '¿Mover la biblioteca?',
  'libraryMove.planning': 'Midiendo los juegos…',
  'libraryMove.body_one': '{count} juego, {size}, pasa de {from} a {to}.',
  'libraryMove.body_other': '{count} juegos, {size}, pasan de {from} a {to}.',
  'libraryMove.sameDrive':
    'Las dos carpetas están en la misma unidad, así que cada juego se renombra en vez de copiarse.',
  'libraryMove.otherDrive':
    'Cada juego se copia y se comprueba, y la copia antigua solo se borra cuando la nueva está completa.',
  'libraryMove.free': 'Allí quedan {size} libres.',
  'libraryMove.taken_one': '{count} juego se queda donde está: ya hay algo en su sitio allí.',
  'libraryMove.taken_other': '{count} juegos se quedan donde están: ya hay algo en su sitio allí.',
  'libraryMove.missing_one':
    '{count} juego no tiene archivos en el disco, así que no hay nada que mover.',
  'libraryMove.missing_other':
    '{count} juegos no tienen archivos en el disco, así que no hay nada que mover.',
  'libraryMove.settingOnly': 'No hay juegos que mover: solo cambia la carpeta de la biblioteca.',
  'libraryMove.noRoom':
    'No hay espacio suficiente: los juegos necesitan {size} y allí quedan {free} libres.',
  'libraryMove.more_one': 'y {count} juego más',
  'libraryMove.more_other': 'y {count} juegos más',
  'libraryMove.stays': 'Se queda',
  'libraryMove.keep': 'Dejarla donde está',
  'libraryMove.confirm': 'Mover los juegos',
  'libraryMove.confirmSetting': 'Usar esta carpeta',
  'libraryMove.moving_one': 'Moviendo {count} juego. Deja Galleon abierto hasta que termine.',
  'libraryMove.moving_other': 'Moviendo {count} juegos. Deja Galleon abierto hasta que termine.',
  'libraryMove.done_one': '{count} juego movido a {path}',
  'libraryMove.done_other': '{count} juegos movidos a {path}',
  'libraryMove.doneSetting': 'La biblioteca está ahora en {path}',
  'libraryMove.leftovers_one':
    '{count} copia antigua no se pudo borrar y sigue ocupando espacio: {paths}',
  'libraryMove.leftovers_other':
    '{count} copias antiguas no se pudieron borrar y siguen ocupando espacio: {paths}',
  'libraryMove.stoppedTitle': 'El traslado se detuvo',
  'libraryMove.stopped':
    'Se detuvo en {name}: {reason}. La biblioteca sigue en {path}, y los juegos ya movidos están en la carpeta nueva. Vuelve a elegir la carpeta para continuar.',
  'stockLibrary.title': 'Juegos de RomMix',
  'stockLibrary.unknown_one': '{count} juego que RomMix descargó antes de Galleon',
  'stockLibrary.unknown_other': '{count} juegos que RomMix descargó antes de Galleon',
  'stockLibrary.known_one': '{count} juego sigue en la carpeta de RomMix',
  'stockLibrary.known_other': '{count} juegos siguen en la carpeta de RomMix',
  'stockLibrary.size': '{size} por mover',
  'stockLibrary.adopt': 'Usarlos donde están',
  'stockLibrary.move': 'Mover a la biblioteca',
  'stockLibrary.adopted_one': 'Galleon tiene ahora {count} juego de RomMix',
  'stockLibrary.adopted_other': 'Galleon tiene ahora {count} juegos de RomMix',
  'stockLibrary.moveTitle': '¿Mover los juegos de RomMix?',
  'stockLibrary.nothingToCarry': 'No hay juegos que mover.',
  'stockLibrary.stopped':
    'Se detuvo en {name}: {reason}. Los juegos aún no movidos siguen en {path} y se pueden jugar allí. Vuelve a elegir Mover para continuar.',
  'settings.saveSync': 'Sincronización de partidas',
  'settings.syncDown': 'Descargar las partidas más recientes antes de jugar',
  'settings.syncDownHint':
    'Solo cuando sean estrictamente más recientes. Las últimas copias locales se conservan en ' +
    'la carpeta Galleon.',
  'settings.syncUp': 'Subir las partidas después de jugar',
  'settings.syncUpHint': 'Solo se envía lo que la sesión haya escrito.',
  'settings.confirmPush': 'Preguntar antes de enviar partidas a RomM',
  'settings.confirmPushHint': 'Muestra lo que se va a enviar antes de enviarlo.',
  'settings.confirmUninstall': 'Preguntar antes de borrar un juego descargado',
  'settings.confirmUninstallHint': 'Sin esto, una pulsación borra la descarga.',

  'emulators.explainer':
    'Lo que Galleon encontró aquí, por orden de preferencia. Una plataforma en Predeterminado ' +
    'va al primer emulador instalado que la cubra.',
  'emulators.platforms': 'Plataformas',
  'emulators.platformsExplainer':
    'Qué emulador ejecuta cada plataforma de tu biblioteca. Cambia uno y Galleon usa tu ' +
    'elección solo para esa plataforma — y lo dice si falta, en vez de sustituirlo.',

  // -- un emulador ----------------------------------------------------------

  'emulator.notChecked': 'Sin comprobar',
  'emulator.installed': 'Instalado',
  'emulator.needsSetup': 'Falta configurarlo',
  'emulator.notInstalled': 'No instalado',
  'emulator.kindFlatpak': 'Flatpak',
  'emulator.kindBinary': 'Programa',
  'emulator.kindAppImage': 'AppImage',
  'emulator.kindScripts': 'Lanzadores',
  'emulator.groupGeneral': 'General',
  'emulator.groupFolders': 'Carpetas',
  'emulator.platforms_one': '{count} plataforma',
  'emulator.platforms_other': '{count} plataformas',
  'emulator.homepage': 'Web',
  'emulator.home': 'Raíz',
  'emulator.roms': 'Roms',
  'emulator.saves': 'Partidas',
  'emulator.bios': 'Bios',
  'emulator.notFound': 'no encontrada',
  'emulator.setByYou': '(fijada por ti)',
  'emulator.homeFolder': 'Carpeta raíz',
  'emulator.homeFolderHint':
    'Las roms, partidas, estados y BIOS se leen dentro de esta carpeta. Déjala vacía para volver ' +
    'a buscarla automáticamente.',
  'emulator.useThisFolder': 'Usar esta carpeta',
  'emulator.changeVersion': 'Cambiar de versión',
  'emulator.run': 'Ejecutar',
  'emulator.movedUp': '{name} ha subido',
  'emulator.movedDown': '{name} ha bajado',
  'emulator.rootSet': '{name} se leerá desde {path}',
  'emulator.rootCleared': 'La carpeta de {name} vuelve a encontrarse automáticamente',
  'emulator.installedTitle': '{name} está instalado',
  'emulator.setupTitle': 'Configurar {name}',
  'emulator.setupSteps': 'Pasos de configuración',
  'emulator.setupIntro':
    'Lo que queda pasa dentro del propio {name} — Galleon no puede hacerlo desde fuera ni ' +
    'comprobar que se ha hecho:',
  'emulator.contactingFlathub': 'Contactando con Flathub…',
  'emulator.installTitle': 'Instalar {name}',
  'emulator.fromFlathub': '{appId}, desde Flathub',
  'emulator.buildIntoRomMix': 'la compilación que elijas, en la carpeta propia de Galleon',
  'emulator.manualInstall': '{name} hay que instalarlo a mano.',
  'emulator.manualInstallFrom': '{name} hay que instalarlo a mano, desde {homepage}.',
  'emulator.reasonNotInstalled': '{name} no está instalado.',
  'emulator.reasonNotRun': '{name} no se ha ejecutado nunca, así que sus carpetas no existen.',

  'platforms.connectFirst': 'Conéctate a RomM para ver las plataformas de tu biblioteca.',
  'platforms.noneCovers': 'Ningún emulador la cubre',
  'platforms.noneInstalled': 'Ninguno instalado',
  'platforms.meta_one': '{system} · {count} juego',
  'platforms.meta_other': '{system} · {count} juegos',
  'platforms.defaultNamed': '{name} (predeterminado)',
  'platforms.dialogTitle': '¿Qué ejecuta {platform}?',
  'platforms.useDefault': 'Predeterminado',
  'platforms.inUse': 'En uso',

  // -- elegir una compilación que instalar ----------------------------------

  'host.flatpakExited': 'La instalación de Flatpak se detuvo sin decir por qué (código {code}).',
  'install.installing': 'Instalando {name}',
  'install.title': 'Instalar {name}',
  'install.flow': 'Instalación de un emulador',
  'install.whichEmulator': '¿Qué emulador?',
  'install.whichEmulatorFor': 'Los juegos de {platform} funcionan en cualquiera de estos.',
  'install.chooseEmulator': 'Elegir este emulador',
  'install.whichMethod': '¿Cómo se instala?',
  'install.chooseMethod': 'Instalar de esta forma',
  'install.failedTitle': 'No se pudo instalar {name}',
  'install.nothingElse': 'Nada más que configurar: {name} está listo.',
  'install.noBuilds': 'No se ha publicado ninguna compilación para esta máquina.',
  'install.whichVersion': '¿Qué versión?',
  'install.publishedAt': 'Publicado en {url}.',
  'install.latest': 'La más reciente',
  'install.prerelease': 'Versión previa',
  'install.noDate': 'sin fecha de publicación',
  'install.builds_one': '{count} compilación para esta máquina',
  'install.builds_other': '{count} compilaciones para esta máquina',
  'install.chooseVersion': 'Elegir esta versión',
  'install.chooseBuild': 'Instalar esta compilación',
  'install.whichBuild':
    'Elige la compilación que corresponda a tu hardware. En caso de duda, el nombre más ' +
    'sencillo es el de uso general.',

  // -- las actualizaciones del propio RomMix --------------------------------

  'update.label': 'Nuevas versiones de Galleon',
  'update.policyAuto': 'Automático',
  'update.policyNotify': 'Avísame',
  'update.policyOff': 'Desactivado',
  'update.hintAuto':
    'Las nuevas versiones se descargan en segundo plano y se usan la próxima vez que Galleon ' +
    'arranque.',
  'update.hintNotify':
    'Galleon avisa cuando se publica una versión nueva y espera a que tú la descargues.',
  'update.hintOff': 'Galleon nunca mira por su cuenta. El botón de abajo sí.',
  'update.prereleases': 'Versiones candidatas',
  'update.prereleasesHint':
    'Versiones de prueba, etiquetadas como 1.0.0-rc.1. Llegan antes que una versión terminada ' +
    'y se han usado menos.',
  'update.installed': 'Instalada',
  'update.installedBuild': '{version} · {commit}',
  'update.channel': 'Canal',
  'update.channel.releases': 'versiones',
  'update.channel.candidates': 'versiones candidatas',
  'update.channel.canary': 'canary',
  'update.newestPublished': 'Última publicada',
  'update.checking': 'comprobando…',
  'update.notCheckedYet': 'aún sin comprobar',
  'update.lastChecked': 'Última comprobación',
  'update.available': 'Galleon {version} está disponible.',
  'update.availableAutoLine': '{version} Se está descargando ahora.',
  'update.availableManualLine':
    '{version} Descárgala cuando quieras: no se descarga nada hasta entonces.',
  'update.availableBlockedLine': '{version} Descárgala desde la página de versiones.',
  'update.readyLine':
    '{version} Se ejecutará la próxima vez que inicies Galleon, o ahora si reinicias.',
  'update.downloadingLine': 'Descargando Galleon {version}: {size}',
  'update.ready': 'Galleon {version} está listo.',
  'update.upToDate': 'Galleon está al día.',
  'update.checkNow': 'Comprobar ahora',
  'update.downloadVersion': 'Descargar {version}',
  'update.downloadAction': 'Descargar la nueva versión',
  'update.restartNow': 'Reiniciar ahora',
  'update.releasesPage': 'Página de versiones',
  'update.newest': 'Galleon {version} es la versión más reciente',
  'update.steamBlocked':
    'Steam ha iniciado Galleon, y no deja que un programa se reinicie a sí mismo. Sal de Galleon y ' +
    'vuelve a pulsar Jugar — la nueva versión ya está en su sitio.',
  'update.noBuildForMachine':
    'La versión {version} no tiene ninguna compilación para esta máquina ({arch}).',
  'update.noVersionTag': 'La versión más reciente no tiene etiqueta de versión',
  'update.noBuildCommit':
    'Esta compilación no lleva ningún commit, así que Galleon no puede distinguirla de la canary.',
  'update.noCanaryCommit': 'La etiqueta canary no designa ningún commit.',
  'update.nothingToDownload': 'No hay ninguna versión nueva que descargar',
  'update.nothingToRestartInto': 'No hay ninguna versión descargada a la que reiniciar',
  'rollback.title': '¿Volver a la versión anterior?',
  'rollback.body':
    'Esta versión de Galleon se ha cerrado sola poco después de iniciarse, varias veces seguidas. La versión que tenías antes de la última actualización sigue aquí y puedes volver a ella.',
  'rollback.running': 'En uso ahora:',
  'rollback.previous': 'Versión anterior:',
  'rollback.build': 'compilada el {date}, commit {commit}',
  'rollback.steamQuits':
    'Volver cierra Galleon. Pulsa Jugar de nuevo en Steam para iniciar la versión anterior.',
  'rollback.keep': 'Conservar esta versión',
  'rollback.goBack': 'Volver',
  'update.nothingToGoBackTo': 'No hay ninguna versión anterior a la que volver.',
  'update.devBuild': 'Esto es una compilación de desarrollo, Galleon no la reemplazará.',
  'update.notAppImage':
    'Galleon no se ha iniciado desde una AppImage, así que no puede reemplazarse a sí mismo. ' +
    'Descarga la nueva versión desde la página de versiones.',
  'update.cannotWrite':
    'Galleon no puede escribir en {dir}, así que no puede reemplazarse allí. Mueve la AppImage a ' +
    'un sitio que sea tuyo, o descarga la nueva versión desde la página de versiones.',
  'update.noRoom': 'No queda sitio suficiente en {dir} para la nueva versión.',
  'update.githubResponded': 'GitHub respondió {status}',
  'update.downloadFailed': 'Descarga fallida: {url} respondió {status}',

  // -- la instalación en sí -------------------------------------------------

  'system.updates': 'Actualizaciones',
  'system.romMixFolder': 'Carpeta de Galleon',
  'system.folderExplainer':
    'Los ajustes, las credenciales, el índice de descargas y cualquier emulador que Galleon haya ' +
    'instalado. Mueve esta carpeta para mover toda la instalación.',
  'system.folder': 'Carpeta',
  'system.folderHintEnv': 'Fijada por GALLEON_HOME, que manda sobre cualquier cosa elegida aquí.',
  'system.folderHint':
    'Los ajustes, las partidas y la biblioteca sin conexión se copian. Los juegos y los ' +
    'emuladores instalados no se mueven.',
  'system.moveAndRestart': 'Mover y reiniciar',
  'system.folderMoved': 'Carpeta de Galleon movida — reiniciando',
  'system.preflight': 'Comprobación previa',
  'system.flatpakAvailable': 'Flatpak disponible',
  'system.flathubSetUp': 'Flathub configurado',
  'system.flathubOnFirstInstall': 'no — se añade en la primera instalación',
  'system.emulatorsInstalled': 'Emuladores instalados',
  'system.countOf': '{count} de {total}',
  'system.romsWritable': 'Carpetas de ROM con permiso de escritura',
  'system.freeSpace': 'Espacio libre',
  'system.freeOf': '{free} libres de {total} en {path}',
  'system.onLabelledVolume': 'En {label} ({mount}), {fsType}',
  'system.onVolume': 'En {mount}, {fsType}',
  'system.foundBy': 'Found by', // TODO(i18n)
  'system.foundByBundled': "{name}: ES-DE's {rule} rule, {entry}", // TODO(i18n)
  'system.foundByCustom': '{name}: custom_systems {rule} rule, {entry}', // TODO(i18n)
  'system.foundByRoute': '{name}: {path}', // TODO(i18n)
  'system.power': 'Power', // TODO(i18n)
  'system.controller': 'Mando',
  'system.noController': 'ninguno detectado — pulsa uno de sus botones',
  'system.logFile': 'Archivo de registro',
  'system.allReady': 'Todo parece listo para jugar.',
  'system.rerunCheck': 'Repetir la comprobación',
  'system.checkedReady': 'Comprobado — todo parece listo para jugar',
  'system.checkedProblems_one': 'Comprobado — {count} cosa por resolver',
  'system.checkedProblems_other': 'Comprobado — {count} cosas por resolver',

  'change.title': '¿Cambiar el emulador que ejecuta esto?',
  'change.body': 'Cada emulador guarda sus propios archivos, y al cambiar no se mueve ninguno:',
  'change.bios': 'Los archivos BIOS habrá que instalarlos otra vez para el nuevo emulador.',
  'change.gamesShared':
    'Los juegos se quedan donde están — están en la carpeta propia de Galleon, la que le indicas a ' +
    'cada emulador.',
  'change.gamesPerEmulator':
    'Los juegos descargados se quedan en la carpeta del emulador antiguo y habrá que descargarlos ' +
    'otra vez.',
  'change.saves':
    'Las partidas viven en el árbol del emulador antiguo. Tráelas desde RomM después del cambio.',
  'change.confirm': 'Cambiarlo',
  'change.confirmNoAsk': 'Cambiarlo y no volver a preguntar',

  // -- lo que informa la comprobación previa --------------------------------

  'diagnostics.noFlatpak':
    'flatpak no está instalado, así que Galleon no puede encontrar ni instalar los emuladores que ' +
    'se distribuyen así. Instálalo desde tu distribución y repite esta comprobación.',
  'diagnostics.noFlathub':
    'Flathub no está configurado para tu usuario, así que todavía no hay de dónde instalar los ' +
    'emuladores flatpak. Galleon lo añade la primera vez que instalas uno, o puedes añadirlo tú ' +
    'con: flatpak remote-add --user --if-not-exists flathub ' +
    'https://dl.flathub.org/repo/flathub.flatpakrepo',
  'diagnostics.noEmulatorSuggest':
    'No se encontró ningún emulador. Instala {name}, que cubre la mayoría de los sistemas, ' +
    'desde la pantalla Emuladores.',
  'diagnostics.noEmulator':
    'No se encontró ningún emulador. Instala uno desde la pantalla Emuladores.',
  'diagnostics.romsNotWritable':
    'La carpeta de ROM de {name}, {path}, no admite escritura. Comprueba sus permisos, o que la ' +
    'unidad en la que está esté montada.',
  'diagnostics.sharedFolder':
    'Los juegos se descargan en {path}. Añade esa carpeta a los directorios de juegos de cada ' +
    'emulador, o no listarán lo que Galleon haya descargado.',

  // -- los fallos que informa el proceso principal --------------------------

  'error.serverAddressEmpty': 'La dirección del servidor está vacía',
  'error.noServerConfigured': 'No hay ningún servidor RomM configurado',
  'error.cannotReach': 'No se puede llegar a {url}: {reason}',
  'error.httpNotHttps':
    '{url} no respondió, pero {http} es un servidor RomM sin cifrado. Escriba la dirección con ' +
    'http:// para usarlo.',
  'error.nothingAnswered': 'Nada respondió en {url}: {reason}',
  'error.nothingAnsweredEither': 'Nada respondió en {https} ni en {http}: {reason}',
  'error.notRomm': '{url} respondió, pero no es un servidor RomM',
  'error.certificate':
    '{url} respondió, pero se rechazó su certificado: {reason}. Galleon no cambia a http por ' +
    'ello; escriba http:// delante de la dirección solo si confía en esta red.',
  'error.neitherScheme': 'Se probó {https} ({first}) y {http} ({second}).',
  'error.attemptNothing': 'nada respondió: {reason}',
  'error.attemptNotRomm': 'respondió, pero no como un servidor RomM',
  'error.notTestServer':
    'La autoprueba solo envía a su propio servidor de pruebas, así que no envió esta petición {method}.',
  'error.readOnly': 'La autoprueba solo lee del servidor, así que no envió esta petición {method}.',
  'error.savesNotFetched_one': '{count} partida guardada no se ha podido obtener de RomM.',
  'error.savesNotFetched_other': '{count} partidas guardadas no se han podido obtener de RomM.',
  'error.savesNotSent_one': '{count} partida guardada no se ha podido enviar a RomM.',
  'error.savesNotSent_other': '{count} partidas guardadas no se han podido enviar a RomM.',
  'error.serverTimedOut': 'El servidor RomM en {url} no ha respondido a tiempo.',
  'error.serverTooOld':
    'Este servidor RomM es la versión {version}. Galleon necesita la {minimum} o posterior — actualízalo, por favor.',
  'error.notAuthorised': 'No autorizado — inicia sesión otra vez',
  'error.permissionDenied': 'Permiso denegado: {detail}',
  'error.rommReturned': 'RomM respondió {status}: {detail}',
  'error.wrongCredentials': 'Usuario o contraseña incorrectos',
  'error.sessionExpired': 'Sesión caducada — inicia sesión otra vez',
  'error.downloadInterrupted':
    'La transferencia desde RomM se interrumpió una y otra vez tras {received} de {total}.',
  'error.power': 'La máquina lo rechazó: {reason}',
  'error.powerUnavailable': 'No se puede pedir eso a esta máquina.',
  'error.noRoom': 'No hay espacio suficiente: {needed} necesarios, {free} libres en {path}.',
  'error.unsafeName': '{name} no es un nombre que Galleon vaya a escribir en el disco.',
  'error.downloadNotPublished':
    '{name} no es el archivo que se publicó. Se ha eliminado en lugar de instalarlo.',
  'error.downloadCorrupt':
    'Lo que ha llegado no es el archivo que RomM tiene, así que se ha descartado',
  'error.emptyResponseBody': 'RomM ha devuelto un cuerpo de respuesta vacío',
  'error.transferEndedEarly':
    'La descarga terminó antes de que llegara el archivo completo. Se reanudará donde se quedó.',
  'error.saveEndedEarly': 'Solo llegó parte de {name} desde RomM, así que no se tocó el archivo.',
  'error.saveBadTime':
    'No se pudo leer la hora de una partida guardada ({value}), así que no se comparó.',
  'error.saveNotBackedUp':
    'No se pudo hacer antes una copia de {name}, así que se dejó como estaba.',
  'error.saveIsFolder':
    '{name} es una carpeta en este dispositivo, así que no se escribió ningún archivo encima.',
  'error.saveTreeTooLarge':
    'Esta carpeta de partidas es demasiado grande para enviarse como un solo archivo.',
  'error.emptyAssetBody': 'Cuerpo de archivo vacío',
  'error.credentialsRequired': 'El usuario y la contraseña son obligatorios',
  'error.tokenRequired': 'Hace falta un token de API',
  'error.noRommixSignin':
    'No hay ningún inicio de sesión de RomMix que usar aquí. Empareja este dispositivo.',
  'error.couldNotSignIn': 'No se ha podido iniciar sesión',

  'error.notDownloadedForEmulator':
    'Esa ROM no está descargada para el emulador que usa esta plataforma',
  'error.notDownloadedYet': 'Esa ROM todavía no está descargada',
  'error.cardNotInserted': 'Ese juego está en una tarjeta que no está insertada',
  'error.downloadWaitsForCard': 'Esperando la tarjeta: insértala y reanuda esta descarga',
  'error.libraryMoveBusy':
    'La biblioteca no se puede mover mientras se descarga un juego: deja que terminen las descargas o ponlas en pausa',
  'error.libraryMoveInside': 'Esa carpeta está dentro de la biblioteca: elige una fuera de ella',
  'error.libraryMoveNoRoom': 'No hay espacio suficiente en {path} para los juegos',
  'error.libraryFolderNotWritable': 'Galleon no puede escribir en {path}',
  'error.libraryMoveIncomplete':
    'La copia de {name} quedó incompleta, así que el juego sigue donde estaba',
  'error.downloadedForOther':
    'Esta copia se descargó para otro emulador. Descárgala otra vez para el que usa ahora esta ' +
    'plataforma.',
  'error.noEmulatorForSystem': 'Ningún emulador instalado puede ejecutar «{system}».',
  'error.noEmulatorInstallOne':
    'Ningún emulador instalado puede ejecutar «{system}». Instala {name} y vuelve a intentarlo.',
  'error.noFolderMapping':
    'Galleon no sabe a qué carpeta corresponde «{platform}». Añade «{slug}» a systemOverrides ' +
    'en settings.json.',
  'error.noRomFolder': 'Galleon no sabe dónde guarda {name} sus juegos',

  'error.unknownEmulator': 'Galleon no conoce ningún emulador llamado {id}',
  'error.emulatorNotInstalled': '{name} no está instalado',
  'error.cannotInstall': 'Galleon no puede instalar {name} por ti',
  'error.assetNotRunnable': '{asset} no es algo que Galleon pueda ejecutar',
  'error.assetWrongArch': '{asset} no está compilado para esta máquina ({arch})',
  'error.notAFlatpak': '{name} no se distribuye como flatpak',

  'error.rootMustBeAbsolute': 'La carpeta de Galleon debe ser una ruta absoluta',
  'error.romMixHomeSet':
    'GALLEON_HOME está definida, y manda sobre la carpeta elegida aquí. Quítala y reinicia Galleon ' +
    'para mover la carpeta desde Ajustes.',
  'error.startOnBootNotFromSteam':
    'Abrir al arrancar solo está disponible si Galleon se inició desde Steam',
  'error.startOnBootFailed': 'No se puede cambiar Abrir al arrancar: {reason}',
  'error.onlyWebAddresses': 'Galleon solo abre direcciones web',

  'error.biosListFailed': 'No se pueden leer los archivos BIOS del servidor: {reason}',
  'error.biosGone': 'Ese archivo BIOS ya no está en el servidor',
  'error.biosUnverified': 'RomM no ha verificado {name}, así que no se ha instalado',
  'error.biosNowhere': 'Galleon no tiene dónde poner ese archivo BIOS',

  'error.assetGone': '{file} ya no está ahí para borrarlo',
  'error.assetNotLocal': '{file} no está en este dispositivo para borrarlo',
  'error.assetNotRemote': '{file} no está en RomM para borrarlo',

  'error.emptyArchive': '{name} ha llegado como un archivo comprimido vacío.',
  'error.cannotOpenArchive': 'No se puede abrir el archivo comprimido',
  'error.badZipEntry': 'Entrada de zip incorrecta',
  'error.releasesResponded': '{api} respondió {status}',
  'error.assetDownloadFailed': 'Descarga fallida: {url} respondió {status}',
  'error.noAppImageInArchive': '{archive} no contiene ninguna AppImage',

  // -- arrancar un juego ----------------------------------------------------

  'launch.installingCore': 'Instalando el núcleo {core}…',
  'launch.installingCorePercent': 'Instalando el núcleo {core}… {percent} %',
  'launch.alreadyRunning': 'Ya hay un juego en marcha',
  'launch.cannotRunSystem':
    '{emulator} no puede ejecutar «{system}». Elige otro emulador para esta plataforma en la ' +
    'pantalla Emuladores, o instala uno que la cubra.',
  'launch.launcherMissing':
    '{emulator} no tiene ningún lanzador instalado para «{system}». Añade uno desde ' +
    '{emulator}, o elige otro emulador para esta plataforma en la pantalla Emuladores.',
  'launch.stoppedBeforeStart': 'Detenido antes de que el juego arrancara',
  'launch.checkingSave': 'Comprobando la partida guardada…',
  'launch.downloadingSave': 'Descargando la partida guardada…',
  'launch.launching': 'Iniciando…',
  'steam.notInstalled': 'Ese juego de Steam ya no está instalado.',
  'steam.addSteamRunning':
    'Steam está abierto y reescribe su lista de accesos directos al salir. Cierra Steam (Steam > Salir) y vuelve a ejecutar esto. No se ha cambiado nada.',
  'steam.addNoSteamUser':
    'No se encontró ningún usuario de Steam. Abre Steam una vez e inicia sesión, y vuelve a ejecutar esto. No se ha cambiado nada.',
  'steam.addDone_one': 'Galleon está en Steam para {count} usuario de Steam.',
  'steam.addDone_other': 'Galleon está en Steam para {count} usuarios de Steam.',
  'steam.addUnreadable_one':
    '{count} lista de accesos directos de Steam no se pudo leer con exactitud y se dejó como estaba.',
  'steam.addUnreadable_other':
    '{count} listas de accesos directos de Steam no se pudieron leer con exactitud y se dejaron como estaban.',
  'steam.addNext': 'Abre Steam: Galleon está en tu biblioteca.',
  'steam.addBackups':
    'Las listas cambiadas se copiaron antes a su lado, como shortcuts.vdf.galleon-backup-*.',
  'steam.addFailed':
    'Se detuvo la adición de Galleon a Steam: {reason}. Cada lista ya cambiada tiene una copia de seguridad al lado.',
  'launch.badLaunchFile':
    "The emulator's launch file {name} cannot be written: it is not a plain file name", // TODO(i18n)
  'launch.badSettingsFile':
    "The emulator's settings file {name} cannot be changed: it is outside the emulator's config folder", // TODO(i18n)
  'launch.syncWarning': 'Aviso de sincronización de partidas: {details}',
  'launch.hardcoreHeldBack':
    'El modo hardcore de RetroAchievements está activado, así que se omitieron para este juego los ajustes que no permite.',
  'launch.shaderMissing':
    'No se encontró un shader configurado para este juego, así que se jugó sin él.',
  'launch.shaderFailed':
    'No se pudo cargar un shader configurado para este juego, así que se jugó sin él.',
  'launch.couldNotStartEmulator': 'No se ha podido arrancar el emulador: {reason}',
  'launch.couldNotStartNamed': 'No se ha podido arrancar {name}: {reason}',
  'launch.emulatorCrashed': 'El emulador se ha cerrado a media partida ({signal}).',
  'launch.emulatorReported': 'El emulador ha informado: {detail}',
  'launch.quitImmediatelyDetail': 'El emulador se cerró de inmediato: {detail}',
  'launch.quitImmediately': 'El emulador se cerró de inmediato.',
  'launch.quitImmediatelySignal': 'El emulador se ha cerrado de inmediato ({signal}).',
  'launch.quitImmediatelyCode': 'El emulador se cerró de inmediato (código {code}).',
  'launch.emulatorQuitDetail': '{name} se cerró de inmediato: {detail}',
  'launch.emulatorQuitCode': '{name} se cerró de inmediato (código {code}).',

  'core.noneForMachine':
    'No hay ningún núcleo {core} publicado para esta máquina. Instálalo desde el Online Updater ' +
    'del propio emulador.',
  'core.downloadFailed': 'No se ha podido descargar el núcleo {core}: {url} respondió {status}',
  'core.missingFile': 'La descarga de {core} no contenía {file}',

  'host.addingFlathub': 'Añadiendo el repositorio de Flathub…',
  'host.flathubFailed':
    'No se pudo añadir el remoto de Flathub. Añádelo a mano con: flatpak remote-add --user ' +
    '--if-not-exists {remote} {repo}',
  'host.suspiciousAppId': 'Instalación rechazada por un identificador de app sospechoso: {appId}',
  'host.flatpakFailed': 'No se ha podido ejecutar flatpak: {reason}'
}
