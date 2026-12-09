import { Controller } from "@hotwired/stimulus"
import { buildDiatonicRange, loadVerovioToolkit, meiForNote, randomInt, shuffled } from '../pitch_please/music'

export default class extends Controller {
  static targets = ["score", "options", "feedback", "scoreDisplay", "clefOption"]

  static values = {
    trebleLow: String,
    trebleHigh: String,
    bassLow: String,
    bassHigh: String,
    optionCount: { type: Number, default: 4 },
    correctTemplate: String,
    wrongTemplate: String,
    scoreTemplate: String,
    errorTemplate: String,
  }

  connect() {
    this.answered = false
    this.correctCount = 0
    this.totalCount = 0
    this.nextRoundTimeout = null
    // The browser may restore a radio selection on reload, so read the actual state.
    this.clef = this.clefOptionTargets.find((radio) => radio.checked)?.value ?? 'treble'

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
    clearTimeout(this.nextRoundTimeout)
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
    this.answered = false
    this.range = this.buildRange()

    this.answer = this.range[randomInt(this.range.length)]
    this.renderNote(this.answer)
    this.renderOptions(this.buildOptions(this.answer))
    this.feedbackTarget.textContent = ''
  }

  buildOptions(answer) {
    const others = this.range.filter((note) => note.index !== answer.index)
    const nearby = shuffled(others.filter((note) => note.distanceFrom(answer) <= 4))
    const far = shuffled(others.filter((note) => note.distanceFrom(answer) > 4))

    const distractors = nearby.slice(0, this.optionCountValue - 1)
    if (distractors.length < this.optionCountValue - 1) {
      distractors.push(...far.slice(0, this.optionCountValue - 1 - distractors.length))
    }

    return shuffled([answer, ...distractors])
  }

  renderNote(note) {
    this.scoreTarget.innerHTML = this.toolkit.renderData(meiForNote(note, this.clef), {})
  }

  renderOptions(options) {
    this.optionsTarget.innerHTML = ''
    for (const option of options) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = option.label
      button.classList.add('btn', 'btn-secondary')
      button.dataset.noteLabel = option.label
      button.addEventListener('click', () => this.guess(option.label))
      this.optionsTarget.appendChild(button)
    }
  }

  guess(noteLabel) {
    if (this.answered) return
    this.answered = true
    this.totalCount += 1

    const isCorrect = noteLabel === this.answer.label
    if (isCorrect) this.correctCount += 1

    this.markAnswer(noteLabel, isCorrect)
    this.feedbackTarget.textContent = isCorrect
      ? this.correctTemplateValue
      : this.wrongTemplateValue.replace('%{note}', this.answer.label)
    this.updateScoreDisplay()
    this.disableButtons()

    this.nextRoundTimeout = setTimeout(() => this.newRound(), isCorrect ? 1000 : 2500)
  }

  markAnswer(chosenLabel, isCorrect) {
    for (const button of this.optionsTarget.querySelectorAll('button')) {
      if (button.dataset.noteLabel === this.answer.label) {
        button.classList.add('correct-answer')
      } else if (button.dataset.noteLabel === chosenLabel) {
        button.classList.add('wrong-answer')
      }
    }

    const noteElement = this.scoreTarget.querySelector('.note')
    if (noteElement) {
      noteElement.classList.add(isCorrect ? 'correct-answer' : 'wrong-answer')
    }
  }

  disableButtons() {
    for (const button of this.optionsTarget.querySelectorAll('button')) {
      button.disabled = true
    }
  }

  updateScoreDisplay() {
    this.scoreDisplayTarget.textContent = this.scoreTemplateValue
      .replace('%{correct}', this.correctCount)
      .replace('%{total}', this.totalCount)
  }
}
