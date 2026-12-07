import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { PowerAction } from '@shared/types'
import { inGameMode } from './gamemode.ts'
import { binaryPath } from './host.ts'
import { t } from './i18n.ts'
import { log } from './log.ts'

/**
 * Putting the machine to sleep, restarting it, turning it off.
 *
 * RomMix is often the whole session: started by gamescope on a machine with no
 * desktop behind it, driven from a sofa by somebody holding a pad and nothing
 * else. Quitting there leaves a black screen and a console nobody is sitting in
 * front of, and the only way on is the power button on the case — which is the
 * one way of turning a computer off that risks whatever was still being
 * written.
 *
 * `systemctl`, because logind is what actually performs all three on a desktop
 * Linux, and asking it through the command is asking the same thing every
 * desktop's own menu asks. It is also the permission model: polkit lets the
 * user of the active local session do this and refuses everybody else, so a
 * RomMix on a shared machine or over SSH is told no by the system rather than
 * by a rule RomMix invented.
 *
 * Where there is no `systemctl` — a distribution without systemd, a container
 * — RomMix offers nothing rather than a button that cannot work. See
 * `powerActions`.
 *
 * Under Steam's Game Mode none of the three is offered: Steam's own menu
 * sleeps, restarts and turns off the machine, and it does so knowing what else
 * is running. What is offered there is Switch to Desktop, asked of
 * `steamos-session-select`, the command SteamOS-style sessions provide so
 * that leaving Game Mode ends the session the way it expects to end. Where the
 * session has no such command, nothing is offered.
 */

const execFileAsync = promisify(execFile)

/** What each machine action is called when asking logind for it. */
const VERBS: Record<Exclude<PowerAction, 'desktop'>, string> = {
  suspend: 'suspend',
  reboot: 'reboot',
  poweroff: 'poweroff'
}

/** The command Game Mode's session switches with, and what it is asked for. */
const SESSION_SELECT = 'steamos-session-select'
const DESKTOP_SESSION = 'desktop'

/**
 * The actions this machine can be asked for, which is all of them or none.
 *
 * One probe rather than three: the three verbs come from the same binary and
 * the same service, and polkit's answer to each is not knowable without asking
 * — which for `poweroff` means finding out by turning the machine off.
 */
export async function powerActions(env: NodeJS.ProcessEnv = process.env): Promise<PowerAction[]> {
  if (inGameMode(env)) {
    const select = await binaryPath([SESSION_SELECT])
    if (!select) log.debug('power', 'Game Mode with no session switch, so nothing is offered')
    return select ? ['desktop'] : []
  }
  const systemctl = await binaryPath(['systemctl'])
  if (!systemctl) {
    log.debug('power', 'no systemctl, so nothing is offered')
    return []
  }
  return Object.keys(VERBS) as (keyof typeof VERBS)[]
}

/**
 * Ask logind for one of them.
 *
 * Returns as soon as the request is accepted, which is well before the machine
 * acts on it: a suspend is a few hundred milliseconds of disks being flushed,
 * and a poweroff ends this process on its own. Nothing here waits for that, and
 * nothing here closes RomMix either — a session that comes back from sleep comes
 * back to the library it left. Restarting and turning off are a different matter
 * and are not this function's to settle: `system:power` accounts for the session
 * in progress before asking for either, because both end this process.
 *
 * A refusal is the case worth being loud about: polkit answers "Interactive
 * authentication required" to a user who is not on the active local session,
 * which is a sentence that explains itself once it is on screen and is
 * invisible if it is only in the log.
 */
export async function power(action: PowerAction): Promise<void> {
  const [command, args] =
    action === 'desktop' ? [SESSION_SELECT, [DESKTOP_SESSION]] : ['systemctl', [VERBS[action]]]
  log.info('power', 'asking', { action, command })
  try {
    await execFileAsync(command, args, { timeout: 10000 })
  } catch (cause) {
    const reason = ((cause as { stderr?: string }).stderr || (cause as Error).message).trim()
    log.warn('power', 'refused', { action, reason })
    throw new Error(t('error.power', { reason }), { cause })
  }
}
