// Shared helpers for the Pitch Please games: verovio rendering, note handling and pitch ranges.
// German note naming: the natural B is called H (B is reserved for B flat).
export const LETTERS = ['c', 'd', 'e', 'f', 'g', 'a', 'h']

const SEMITONES = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, h: 11 }

export const CLEFS = {
  treble: { shape: 'G', line: 2 },
  bass: { shape: 'F', line: 4 },
}

// Verovio WASM toolkit, loaded on demand and reused across Turbo navigations.
let verovioPromise

export const loadVerovioToolkit = () => {
  if (!verovioPromise) {
    verovioPromise = (async () => {
      const [{ VerovioToolkit }, { default: createVerovioModule }] = await Promise.all([
        import('verovio/esm'),
        import('verovio/wasm'),
      ])
      const module = await createVerovioModule()
      const toolkit = new VerovioToolkit(module)
      toolkit.setOptions({
        pageWidth: 500,
        pageHeight: 500,
        scale: 70,
        adjustPageHeight: true,
        header: 'none',
        footer: 'none',
        svgViewBox: true,
      })
      return toolkit
    })()
  }
  return verovioPromise
}

export class Note {
  constructor(letter, octave) {
    this.letter = letter
    this.octave = octave
  }

  static parse(value) {
    return new Note(value[0].toLowerCase(), parseInt(value.slice(1), 10))
  }

  // Position on the staff, counted in diatonic steps.
  get index() {
    return this.octave * LETTERS.length + LETTERS.indexOf(this.letter)
  }

  // Helmholtz notation: c′ = C4 (middle C), c = C3, C = C2, C, = C1.
  get label() {
    const PRIME = '′'
    if (this.octave >= 3) {
      return this.letter + PRIME.repeat(this.octave - 3)
    }
    return this.letter.toUpperCase() + ','.repeat(2 - this.octave)
  }

  // Concert pitch in Hz, with A4 at 440 Hz.
  get frequency() {
    const midi = (this.octave + 1) * 12 + SEMITONES[this.letter]
    return 440 * 2 ** ((midi - 69) / 12)
  }

  distanceFrom(other) {
    return Math.abs(this.index - other.index)
  }

  // Verovio uses the international name for H (a B natural).
  toMeiPname() {
    return this.letter === 'h' ? 'b' : this.letter
  }
}

// All diatonic notes from low to high, e.g. buildDiatonicRange('C4', 'A5').
export const buildDiatonicRange = (lowValue, highValue) => {
  const low = Note.parse(lowValue)
  const high = Note.parse(highValue)
  if (low.index > high.index) return []

  const range = []
  for (let index = low.index; index <= high.index; index++) {
    range.push(new Note(LETTERS[index % LETTERS.length], Math.floor(index / LETTERS.length)))
  }
  return range
}

export const meiForNote = (note, clefName) => {
  const clef = CLEFS[clefName]
  return `<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei" meiversion="5.0">
  <meiHead>
    <fileDesc>
      <titleStmt><title>Pitch Please</title></titleStmt>
      <pubStmt/>
    </fileDesc>
  </meiHead>
  <music>
    <body>
      <mdiv>
        <score>
          <scoreDef>
            <staffGrp>
              <staffDef n="1" lines="5" clef.shape="${clef.shape}" clef.line="${clef.line}"/>
            </staffGrp>
          </scoreDef>
          <section>
            <measure n="1">
              <staff n="1">
                <layer n="1">
                  <note dur="1" pname="${note.toMeiPname()}" oct="${note.octave}"/>
                </layer>
              </staff>
            </measure>
          </section>
        </score>
      </mdiv>
    </body>
  </music>
</mei>`
}

export const randomInt = (max) => Math.floor(Math.random() * max)

export const shuffled = (list) => {
  const copy = [...list]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}
