const pulseOffsets = [0, 0.38]
const cadenceMs = 2500
const volume = 0.03
let stopActiveRingtone

export function startServiceCallRingtone() {
  if (typeof window === 'undefined') return () => {}
  stopActiveRingtone?.()
  const AudioContext = window.AudioContext ?? window.webkitAudioContext
  if (!AudioContext) return () => {}

  let context
  let gain
  let timer
  let stopped = false
  const oscillators = []

  function ring() {
    const time = context.currentTime + 0.02
    for (const offset of pulseOffsets) {
      const start = time + offset
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(volume, start + 0.03)
      gain.gain.setValueAtTime(volume, start + 0.21)
      gain.gain.linearRampToValueAtTime(0, start + 0.25)
    }
  }

  function stop() {
    if (stopped) return
    stopped = true
    if (stopActiveRingtone === stop) stopActiveRingtone = undefined
    window.clearInterval(timer)
    for (const oscillator of oscillators) {
      oscillator.stop()
      oscillator.disconnect()
    }
    gain?.disconnect()
    context?.close?.().catch(() => {})
  }

  stopActiveRingtone = stop
  try {
    context = new AudioContext()
    gain = context.createGain()
    gain.gain.value = 0
    gain.connect(context.destination)
    for (const frequency of [440, 480]) {
      const oscillator = context.createOscillator()
      oscillator.frequency.value = frequency
      oscillator.connect(gain)
      oscillator.start()
      oscillators.push(oscillator)
    }
    context.resume().then(() => {
      if (stopped) return
      ring()
      timer = window.setInterval(ring, cadenceMs)
    }).catch(stop)
  } catch {
    stop()
  }

  return stop
}
