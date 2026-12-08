import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Where Linux lists its input devices, each with its name and USB ids. */
export const INPUT_CLASS = '/sys/class/input'

/** A device's USB vendor and product. */
export interface InputIds {
  vendor: number
  product: number
}

function read(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').trim()
  } catch {
    return null
  }
}

/**
 * The vendor and product of each input device, by the device's name, for an
 * emulator's pad that SDL's mappings know by GUID rather than by name (ADR
 * 0027). A name two devices with different ids share says nothing about
 * either, so it is left out; one that cannot be read is simply absent.
 */
export function inputIdsByName(root: string = INPUT_CLASS): Map<string, InputIds> {
  let entries: string[]
  try {
    entries = readdirSync(root)
  } catch {
    return new Map()
  }
  const found = new Map<string, InputIds>()
  const clashing = new Set<string>()
  for (const entry of entries.toSorted()) {
    // Only the devices themselves: their event and js nodes repeat them.
    if (!/^input\d+$/.test(entry)) continue
    const dir = join(root, entry)
    const name = read(join(dir, 'name'))
    const vendor = Number.parseInt(read(join(dir, 'id', 'vendor')) ?? '', 16)
    const product = Number.parseInt(read(join(dir, 'id', 'product')) ?? '', 16)
    if (!name || !Number.isFinite(vendor) || !Number.isFinite(product)) continue
    const known = found.get(name)
    if (known && (known.vendor !== vendor || known.product !== product)) clashing.add(name)
    found.set(name, { vendor, product })
  }
  for (const name of clashing) found.delete(name)
  return found
}
