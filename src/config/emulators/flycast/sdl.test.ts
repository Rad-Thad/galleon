import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  flycastDefaultMapping,
  flycastSessionDefaultMapping,
  parseSdlControllerConfig,
  sdlGuidIds,
  sdlMappingForPad,
  sdlSticks,
  type SdlControllerMapping
} from './sdl.ts'

// Steam Input's virtual pad (28de:11ff) in the Xbox 360 layout SDL's own
// database gives it: sticks and triggers on axes, the d-pad on a hat.
const STEAM_PAD =
  '03000000de280000ff11000001000000,Steam Virtual Gamepad,a:b0,b:b1,back:b6,dpdown:h0.4,dpleft:h0.8,dpright:h0.2,dpup:h0.1,guide:b8,leftshoulder:b4,leftstick:b9,lefttrigger:a2,leftx:a0,lefty:a1,rightshoulder:b5,rightstick:b10,righttrigger:a5,rightx:a3,righty:a4,start:b7,x:b2,y:b3,platform:Linux,'

function only(config: string): SdlControllerMapping {
  const [mapping] = parseSdlControllerConfig(config)
  assert.ok(mapping)
  return mapping
}

/** The binds of `section` in a mapping file, in order. */
function binds(text: string, section: string): string[] {
  const lines = text.split('\n')
  const start = lines.indexOf(`[${section}]`)
  if (start === -1) return []
  const out: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (line === '' || line.startsWith('[')) break
    if (line.startsWith('bind')) out.push(line.slice(line.indexOf('=') + 2))
  }
  return out
}

function value(text: string, key: string): string | undefined {
  return text
    .split('\n')
    .find((line) => line.startsWith(`${key} = `))
    ?.slice(key.length + 3)
}

test("SDL's mappings are read one per line, a later one for a GUID winning, whatever its platform", () => {
  const config = [
    '# a comment',
    '',
    STEAM_PAD,
    '030000005e0400008e02000010010000,Xbox 360,a:b0,platform:Windows,',
    'not-a-guid,Broken,a:b0,',
    '03000000de280000ff11000001000000,Steam Virtual Gamepad,a:b1,b:b0,a:b5,'
  ].join('\n')
  const mappings = parseSdlControllerConfig(config)
  assert.deepEqual(
    mappings.map((mapping) => mapping.name),
    ['Xbox 360', 'Steam Virtual Gamepad']
  )
  assert.equal(mappings[1].fields.get('a'), 'b1')
  assert.deepEqual(parseSdlControllerConfig(''), [])
})

test("an SDL GUID's vendor and product are read, and a GUID made from a name has none", () => {
  assert.deepEqual(sdlGuidIds('03000000de280000ff11000001000000'), {
    vendor: 0x28de,
    product: 0x11ff
  })
  assert.equal(sdlGuidIds('0500000047616d6550616420436f6e00'), null)
  assert.equal(sdlGuidIds('short'), null)
})

test("a pad's mapping is found by its name, else by its vendor and product, and never when two fit", () => {
  const mappings = parseSdlControllerConfig(
    [
      STEAM_PAD,
      '03000000de280000ff11000002000000,Steam Deck,a:b0,',
      '030000005e0400008e02000010010000,Xbox 360 Controller,a:b0,',
      '030000005e040000a102000000010000,Xbox 360 Controller,a:b1,'
    ].join('\n')
  )
  assert.equal(sdlMappingForPad(mappings, 'Steam Deck')?.guid, '03000000de280000ff11000002000000')
  assert.equal(sdlMappingForPad(mappings, 'Xbox 360 Controller'), null)
  assert.equal(sdlMappingForPad(mappings, 'Microsoft X-Box 360 pad 0'), null)
  assert.equal(
    sdlMappingForPad(mappings, 'Microsoft X-Box 360 pad 0', { vendor: 0x045e, product: 0x028e })
      ?.name,
    'Xbox 360 Controller'
  )
  // Two of Steam's mappings carry 28de:11ff, so its ids alone choose neither.
  assert.equal(
    sdlMappingForPad(mappings, 'Microsoft X-Box 360 pad 0', { vendor: 0x28de, product: 0x11ff }),
    null
  )
})

test("Flycast's default is rebuilt from the SDL mapping as Flycast saves it", () => {
  const text = flycastDefaultMapping(only(STEAM_PAD))
  assert.deepEqual(binds(text, 'digital'), [
    '0:btn_a',
    '1:btn_b',
    '2:btn_x',
    '3:btn_y',
    '4:btn_z',
    '5:btn_c',
    '6:btn_menu',
    '7:btn_start',
    '8:btn_dpad2_up',
    '256:btn_dpad1_up',
    '257:btn_dpad1_down',
    '258:btn_dpad1_left',
    '259:btn_dpad1_right'
  ])
  // The right stick's axes replace the ones Flycast starts from, and the
  // left trigger takes the positive half of the axis the right stick had.
  assert.deepEqual(binds(text, 'analog'), [
    '0-:btn_analog_left',
    '0+:btn_analog_right',
    '1-:btn_analog_up',
    '1+:btn_analog_down',
    '2+:btn_trigger_left',
    '3-:axis2_left',
    '3+:axis2_right',
    '4-:axis2_up',
    '4+:axis2_down',
    '5+:btn_trigger_right'
  ])
  assert.equal(value(text, 'triggers'), '2,5')
  assert.equal(value(text, 'mapping_name'), 'Steam Virtual Gamepad')
  assert.equal(value(text, 'version'), '4')
})

test('triggers that are buttons stay analog binds, and shoulders without triggers become them', () => {
  const buttons = flycastDefaultMapping(
    only(
      '03000000000000000000000000000000,Pad,a:b0,leftshoulder:b4,lefttrigger:b6,rightshoulder:b5,'
    )
  )
  assert.ok(binds(buttons, 'analog').includes('6+:btn_trigger_left'))
  assert.ok(binds(buttons, 'digital').includes('4:btn_z'))
  // No right trigger: the right shoulder is the trigger.
  assert.ok(binds(buttons, 'digital').includes('5:btn_trigger_right'))
  assert.equal(value(buttons, 'triggers'), '')
})

test('a reversed axis turns its directions round, and a reversed trigger is kept as one', () => {
  const text = flycastDefaultMapping(
    only('03000000000000000000000000000000,Pad,lefty:a1~,lefttrigger:a2~,')
  )
  assert.ok(binds(text, 'analog').includes('1+:btn_analog_up'))
  assert.ok(binds(text, 'analog').includes('1-:btn_analog_down'))
  assert.equal(value(text, 'triggers'), '2~')
})

test('half axes are bound by their own fields, and a half-axis trigger is not a trigger', () => {
  const text = flycastDefaultMapping(
    only('03000000000000000000000000000000,Pad,-leftx:-a6,+leftx:+a7,righttrigger:+a5,dpup:-a8,')
  )
  const analog = binds(text, 'analog')
  assert.ok(analog.includes('6-:btn_analog_left'))
  assert.ok(analog.includes('7+:btn_analog_right'))
  assert.ok(analog.includes('5+:btn_trigger_right'))
  assert.equal(value(text, 'triggers'), '')
  // A d-pad direction on an axis is not a button Flycast's default binds.
  assert.ok(!binds(text, 'digital').some((bind) => bind.endsWith(':btn_dpad1_up')))
})

test("the sticks' buttons are read from the SDL mapping, only when both are plain buttons", () => {
  assert.deepEqual(sdlSticks(only(STEAM_PAD)), { l3: 9, r3: 10 })
  assert.equal(sdlSticks(only('03000000000000000000000000000000,Pad,leftstick:b9,')), undefined)
  assert.equal(
    sdlSticks(only('03000000000000000000000000000000,Pad,leftstick:b9,rightstick:h0.1,')),
    undefined
  )
})

test("the session's default has its menu on the sticks pressed in and nothing on Select", () => {
  const text = flycastSessionDefaultMapping(only(STEAM_PAD))
  assert.ok(!binds(text, 'digital').some((bind) => bind.includes('btn_menu')))
  assert.deepEqual(binds(text, 'combo'), ['9,10:btn_menu:0'])
  assert.ok(binds(text, 'digital').includes('7:btn_start'))
  assert.equal(value(text, 'triggers'), '2,5')
})

test("without the sticks' buttons, the session's default leaves the menu off the pad", () => {
  const text = flycastSessionDefaultMapping(
    only('03000000000000000000000000000000,Pad,a:b0,back:b6,start:b7,')
  )
  assert.ok(!text.includes('btn_menu'))
  assert.deepEqual(binds(text, 'combo'), [])
})

test('fields Flycast cannot read as a button, hat or axis bind nothing', () => {
  const text = flycastDefaultMapping(
    only(
      '03000000000000000000000000000000,Pad,a:bx,b:a3,dpup:h0.3,dpdown:hx,leftx:h0.5,lefty:x1,rightx:,righty:b,'
    )
  )
  // Every key keeps what Flycast starts from.
  assert.deepEqual(binds(text, 'digital'), [
    '0:btn_y',
    '1:btn_b',
    '2:btn_a',
    '3:btn_x',
    '9:btn_start'
  ])
  assert.ok(binds(text, 'analog').includes('0-:btn_analog_left'))
  assert.ok(binds(text, 'analog').includes('3+:axis2_down'))
})
