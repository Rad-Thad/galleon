import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gameModeMarks, inGameMode } from './gamemode.ts'

/** What a Game Mode launch carries on the devices (docs/DEVICE-FACTS.md). */
const GAME_MODE = {
  SteamAppId: '3141592653',
  SteamGameId: '13497234567891234567',
  XDG_SESSION_DESKTOP: 'gamescope',
  GAMESCOPE_WAYLAND_DISPLAY: 'gamescope-0'
}

test('a Steam launch inside gamescope is Game Mode', () => {
  assert.equal(inGameMode(GAME_MODE), true)
})

test('either of Steam’s ids is enough to say Steam started it', () => {
  assert.equal(inGameMode({ ...GAME_MODE, SteamAppId: undefined }), true)
  assert.equal(inGameMode({ ...GAME_MODE, SteamGameId: undefined }), true)
})

test('any one of gamescope’s marks is enough to say it is gamescope', () => {
  const steam = { SteamGameId: GAME_MODE.SteamGameId }
  assert.equal(inGameMode({ ...steam, GAMESCOPE_WAYLAND_DISPLAY: 'gamescope-0' }), true)
  assert.equal(inGameMode({ ...steam, XDG_SESSION_DESKTOP: 'gamescope' }), true)
  assert.equal(inGameMode({ ...steam, XDG_CURRENT_DESKTOP: 'KDE:gamescope' }), true)
  assert.equal(inGameMode({ ...steam, XDG_CURRENT_DESKTOP: 'Gamescope' }), true)
})

test('Steam in Desktop Mode is not Game Mode', () => {
  // Steam started it, but the session is Plasma: the machine's own power
  // actions are the player's to ask for there.
  assert.equal(
    inGameMode({
      SteamAppId: GAME_MODE.SteamAppId,
      SteamGameId: GAME_MODE.SteamGameId,
      XDG_SESSION_DESKTOP: 'KDE',
      XDG_CURRENT_DESKTOP: 'KDE'
    }),
    false
  )
})

test('gamescope with no Steam in it is not Game Mode', () => {
  // A whole-screen session of Galleon's own: nothing behind it to go back to.
  assert.equal(
    inGameMode({ XDG_SESSION_DESKTOP: 'gamescope', GAMESCOPE_WAYLAND_DISPLAY: 'gamescope-0' }),
    false
  )
})

test('blank values count as unset', () => {
  assert.equal(inGameMode({ ...GAME_MODE, SteamAppId: ' ', SteamGameId: '' }), false)
  assert.equal(
    inGameMode({
      SteamGameId: GAME_MODE.SteamGameId,
      GAMESCOPE_WAYLAND_DISPLAY: ' ',
      XDG_SESSION_DESKTOP: '',
      XDG_CURRENT_DESKTOP: 'gamescopes'
    }),
    false
  )
})

test('an empty environment is not Game Mode', () => {
  assert.equal(inGameMode({}), false)
})

test('each mark is reported on its own, as present or not', () => {
  assert.deepEqual(gameModeMarks(GAME_MODE), {
    steamId: true,
    gamescopeDisplay: true,
    sessionDesktop: true
  })
  assert.deepEqual(gameModeMarks({ SteamAppId: '1', XDG_CURRENT_DESKTOP: 'KDE' }), {
    steamId: true,
    gamescopeDisplay: false,
    sessionDesktop: false
  })
})
