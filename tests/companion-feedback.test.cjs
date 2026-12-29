const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

// Load the compiled entrypoint without starting Companion IPC or connecting to a room.
function fixture(interval = 500) {
  let Instance, feedbacks, tick, actions
  const values = {}
  const base = {
    InstanceBase: class {
      setVariableValues(update) { Object.assign(values, update) }
      setFeedbackDefinitions(definitions) { feedbacks = definitions }
      setActionDefinitions(definitions) { actions = definitions }
      checkFeedbacks() {}
      log() {}
    },
    runEntrypoint: cls => { Instance = cls },
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/index.js'), 'utf8'), {
    exports: {},
    require: name => name === '@companion-module/base' ? base :
      name === './state' ? require('../dist/state') : {},
    setInterval(callback, ms) {
      assert.equal(ms, interval)
      assert.equal(tick, undefined)
      tick = callback
      return 1
    },
    clearInterval() { tick = undefined },
  })
  const instance = new Instance()
  instance.initFeedbacks()
  return {
    instance, values, getActions: () => actions,
    update(alerts, next = null) {
      instance.applyRoomState({
        session: null, cue: { current: { type_slug: 'speaker' }, next },
        qa: { status: 'closed' }, live_alerts: alerts,
      })
    },
    blinking: () => feedbacks.fault_blink.callback(),
    timer: () => tick,
  }
}

test('next cue type is independent of the current type and clears at the end', () => {
  const f = fixture()
  f.update([], { type_slug: 'video' })
  assert.equal(f.values.current_cue_type, 'speaker')
  assert.equal(f.values.next_cue_type, 'video')
  f.update([])
  assert.equal(f.values.next_cue_type, '')
})

test('fault blink follows all live faults, independently of the most recent notice', async () => {
  const f = fixture()
  const notice = { id: 1, text: 'Solo - Example' }
  f.update([notice])
  assert.equal(f.timer(), undefined)
  for (const text of ['Storing Audio - Zaal', 'Storing Livestream - Audio', 'Storing Video', 'Storing Licht']) {
    f.update([{ id: 2, text }, notice])
    assert.equal(f.blinking(), true)
    f.timer()()
    assert.equal(f.blinking(), false)
    f.timer()()
    assert.equal(f.blinking(), true)
    f.update([notice])
    assert.equal(f.timer(), undefined)
    assert.equal(f.blinking(), false)
  }
  const light = { id: 3, text: 'Storing Licht' }
  f.update([light, { id: 4, text: 'Storing Video' }])
  f.update([light])
  assert.equal(f.blinking(), true)
  await f.instance.destroy()
  assert.equal(f.timer(), undefined)
})

test('notice pulse follows individual IDs, fades smoothly and stops when cleared', () => {
  const f = fixture(80)
  f.instance.noticeChoices = [{ id: 1, label: 'Solo A' }, { id: 2, label: 'Solo B' }]
  const color = id => {
    let feedback
    f.instance.setFeedbackDefinitions = definitions => { feedback = definitions.notice_pulse }
    f.instance.initFeedbacks()
    return feedback.callback({ options: { notice_id: id } }).bgcolor
  }
  const a = { id: 1, text: 'Solo A' }, b = { id: 2, text: 'Solo B' }
  f.update([a])
  assert.equal(color(2), undefined)
  const cycle = Array.from({ length: 31 }, () => {
    const value = color(1)
    f.timer()()
    return value
  })
  assert.equal(cycle[0], cycle[30])
  assert.ok(cycle.slice(1, 16).every((v, i) => v > cycle[i]))
  assert.ok(cycle.slice(16).every((v, i) => v < cycle[i + 15]))
  f.update([a, b])
  assert.equal(color(1), color(2))
  f.update([b])
  assert.equal(color(1), undefined)
  assert.ok(color(2))
  f.update([])
  assert.equal(f.timer(), undefined)
  assert.equal(color(2), undefined)
})

test('four countdown actions send exact deltas with the active playback identity', async () => {
  const f = fixture()
  const calls = []
  f.instance.savedConfig.roomId = 7
  f.instance.api = {
    getShows: async () => [], getAlerts: async () => [],
    adjustCueTime: async (room, delta, expected) => calls.push({ room, delta, expected: {...expected} }),
  }
  await f.instance.initActions()
  const a = f.getActions()
  const controls = ['cue_time_minus_10','cue_time_minus_60','cue_time_plus_10','cue_time_plus_60']
  await a[controls[0]].callback()
  assert.equal(calls.length, 0)
  f.instance.applyRoomState({session: {session_id: 8, active_cue_id: 12, timer_started_at: 1000,
    timer_paused_at: 11000, timer_pause_offset_ms: 0, cue_time_adjustment_ms: 60000, is_running: false},
    cue: {current: {id: 12, duration_ms: 120000, timer_mode: 'duration'}, next: null}, qa: {status: 'closed'}})
  assert.equal(f.values.cue_time_remaining, '02:50')
  for(const id of controls) await a[id].callback()
  assert.deepEqual(calls.map(c=>c.delta), [-10000,-60000,10000,60000])
  for(const call of calls) {
    assert.equal(call.room,7)
    assert.equal(call.expected.sessionId,8)
    assert.equal(call.expected.activeCueId,12)
    assert.equal(call.expected.timerStartedAt,1000)
  }
})
