import { Controller } from "@hotwired/stimulus"
import { buildDiatonicRange, loadVerovioToolkit, meiForNote, randomInt } from '../pitch_please/music'

const REFERENCE_FREQUENCY = 440 // A4
const TONE_DURATION_SECONDS = 3

// Fundamental plus overtones, so low notes stay audible on small speakers
// that cannot reproduce the fundamental at all.
const HARMONIC_GAINS = [1, 0.4, 0.2, 0.1]

export default class extends Controller {
  static targets = ["score", "feedback", "nextNote", "clefOption"]

  static values = {
    trebleLow: String,
    trebleHigh: String,
    bassLow: String,
    bassHigh: String,
    revealedTemplate: String,
    errorTemplate: String,
  }

  connect() {
    // The browser may restore a radio selection on reload, so read the actual state.
    this.clef = this.clefOptionTargets.find((radio) => radio.checked)?.value ?? 'treble'
    this.audioContext = null
    this.oscillators = []

    this.loadVerovioToolkit()
      .then((toolkit) => {
        this.toolkit = toolkit
        this.newRound()
      })
      .catch((error) => {
        console.log(error)
        this.feedbackTarget.textContent = this.errorTemplateValue
      })
  }

  disconnect() {
    this.stopTone()
    this.audioContext?.close()
    this.audioContext = null
  }

  loadVerovioToolkit() {
    // A separate toolkit from the score controller's one, so their options do not interfere.
    // The WASM module underneath is shared via the cached loadVerovioToolkit promise.
    return loadVerovioToolkit()
  }

  clefChanged(event) {
    if (!event.target.checked) return
    this.clef = event.target.value
    if (this.toolkit) this.newRound()
  }

  buildRange() {
    const [lowValue, highValue] = this.clef === 'bass'
      ? [this.bassLowValue, this.bassHighValue]
      : [this.trebleLowValue, this.trebleHighValue]

    return buildDiatonicRange(lowValue, highValue)
  }

  newRound() {
    this.range = this.buildRange()

    this.answer = this.range[randomInt(this.range.length)]
    this.scoreTarget.innerHTML = this.toolkit.renderData(meiForNote(this.answer, this.clef), {})
    this.feedbackTarget.textContent = ''
    this.nextNoteTarget.disabled = true
  }

  playReference() {
    this.playTone(REFERENCE_FREQUENCY)
  }

  playAnswer() {
    this.playTone(this.answer.frequency)
    this.feedbackTarget.textContent = this.revealedTemplateValue.replace('%{note}', this.answer.label)
    this.nextNoteTarget.disabled = false
  }

  nextNote() {
    this.newRound()
  }

  playTone(frequency) {
    this.stopTone()

    // Created lazily here, because browsers only allow audio after a user gesture.
    this.audioContext ||= new AudioContext()

    const now = this.audioContext.currentTime
    const masterGain = this.audioContext.createGain()
    masterGain.gain.setValueAtTime(0.0001, now)
    masterGain.gain.exponentialRampToValueAtTime(0.4, now + 0.05)
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + TONE_DURATION_SECONDS)
    masterGain.connect(this.audioContext.destination)

    this.oscillators = HARMONIC_GAINS.map((harmonicGain, harmonicIndex) => {
      const oscillator = this.audioContext.createOscillator()
      const partialGain = this.audioContext.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency * (harmonicIndex + 1)
      partialGain.gain.value = harmonicGain
      oscillator.connect(partialGain)
      partialGain.connect(masterGain)
      oscillator.start(now)
      oscillator.stop(now + TONE_DURATION_SECONDS)
      return oscillator
    })
  }

  stopTone() {
    for (const oscillator of this.oscillators ?? []) oscillator.stop()
    this.oscillators = []
  }
}
