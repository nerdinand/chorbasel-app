import { Controller } from "@hotwired/stimulus"
import Papa from 'papaparse'

// Verovio WASM toolkit, loaded on demand when a score is rendered.
const loadVerovio = async () => {
  const [{ VerovioToolkit }, { default: createVerovioModule }] = await Promise.all([
    import('verovio/esm'),
    import('verovio/wasm'),
  ])
  return { VerovioToolkit, module: await createVerovioModule() }
}

// The trackswitch lib does not register its custom element on import.
const loadTrackswitch = () => {
  if (customElements.get('trackswitch-player')) return Promise.resolve()
  return import('trackswitch').then(m => m.defineTrackswitchDefaultElement())
}

// iOS suspends WebAudio (and therefore trackswitch playback) when the screen
// locks, and it only grants lock-screen controls to media it considers
// audible - a silent, quiet-volume <audio> element does not qualify. The fix
// is to make an audio element the real output path: trackswitch's master gain
// is rerouted through a MediaStreamAudioDestinationNode into a hidden audio
// element (see setupKeepaliveAudio), so the element carries the actual audio,
// keeps the media session open, and provides working lock-screen controls.
const isIOS = () => {
  const ua = navigator.userAgent
  return /iPhone|iPod|iPad/.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua))
}

class Measure { // This represents a measure in the expanded score, meaning only number and repetition combined are unique
  constructor(number, expandedNumber, domId, repetition, startSeconds) {
    this.number = number
    this.expandedNumber = expandedNumber
    this.domId = domId
    this.repetition = repetition
    this.startSeconds = startSeconds
    this.endSeconds = undefined
  }

  isTimeInRange(seconds) {
    if (this.endSeconds === undefined) {
      return this.startSeconds <= seconds
    }
    return this.startSeconds <= seconds && seconds < this.endSeconds
  }

  setEndSeconds(seconds) {
    this.endSeconds = seconds
  }
}

class ScoreSection {
  constructor(fromMeasureNumber, toMeasureNumber, fromSecond, toSecond) {
    this.fromMeasureNumber = fromMeasureNumber
    this.toMeasureNumber = toMeasureNumber
    this.fromSecond = fromSecond
    this.toSecond = toSecond
  }

  calculateStartSeconds(measureNumber) {
    return this.fromSecond + ((measureNumber - this.fromMeasureNumber) * this.#getSecondsDuration()) / this.#getMeasureCount()
  }

  #getMeasureCount() {
    return this.toMeasureNumber - this.fromMeasureNumber
  }

  #getSecondsDuration() {
    return this.toSecond - this.fromSecond
  }
}

class ScoreMeasureList {
  constructor(expandedMeasures, domIdList) {
    this.expandedMeasures = expandedMeasures;
    this.domIdList = domIdList
  }

  static build(measureMarkers) {
    const domIdList = this.#buildDomIdList()    
    const scoreSectionsList = this.#buildScoreSectionList(measureMarkers)    
    const expandedMeasures = this.#expandMeasures(scoreSectionsList, domIdList)

    return new ScoreMeasureList(expandedMeasures, domIdList)
  }

  static #expandMeasures(scoreSectionsList, domIdList) {
    let measures = []
    let expandedNumber = 0
    let lastMeasureNumber = -1

    let scoreMeasureCount = domIdList.length

    let repetitionCount = Array(scoreMeasureCount).fill(0)

    for (let scoreSection of scoreSectionsList) {
      for (let measureNumber = scoreSection.fromMeasureNumber; measureNumber <= scoreSection.toMeasureNumber && measureNumber <= scoreMeasureCount; measureNumber++) {
        if (measureNumber == lastMeasureNumber) {
          continue
        }

        const rCount = repetitionCount[measureNumber - 1] += 1
        expandedNumber += 1
        let startSeconds = scoreSection.calculateStartSeconds(measureNumber)

        if (measures.length > 0) {
          measures.slice(-1)[0].setEndSeconds(startSeconds)
        }

        let measure = new Measure(measureNumber, expandedNumber, domIdList[measureNumber - 1], rCount, startSeconds)
        measures.push(measure)
        lastMeasureNumber = measureNumber
      }
    }

    return measures
  }

  static #buildScoreSectionList(measureMarkers) {
    let list = []

    for (let i = 1; i < measureMarkers.length; i++) {
      const from = measureMarkers[i - 1]
      const to = measureMarkers[i]

      if (to.measure.toString().startsWith('->')) { // to is a jump
        continue
      }

      let fromMeasureNumber
      if (from.measure.toString().startsWith('->')) { // from is a jump
        fromMeasureNumber = parseInt(from.measure.slice(2))
      } else {
        fromMeasureNumber = from.measure
      }
      let toMeasureNumber = to.measure
      
      let fromSecond = from.time
      let toSecond = to.time

      list.push(new ScoreSection(fromMeasureNumber, toMeasureNumber, fromSecond, toSecond))
    }

    return list
  }

  static #buildDomIdList() {
    let measures = []
    
    for (let measure of document.querySelectorAll('.measure')) {
      measures.push(measure.id)
    }

    return measures
  }

  getMeasureForTime(time) {
    for (let measure of this.expandedMeasures) {
      if (measure.isTimeInRange(time)) {
        return measure
      }
    }

    return undefined
  }

  getMeasureByDomId(domId) {
    for (let measure of this.expandedMeasures) {
      if (measure.domId === domId) {
        return measure
      }
    }

    return undefined
  }
}

export default class extends Controller {
  static targets = [ "trackswitchPlayer", "score" ]
  static values = {
    url: String,
    delayInMilliseconds: Number,
    measureMarkers: String,
    measureNumberToSecondsList: Array,
  }

  async initializeVerovio() {
    this.currentMeasure = null;

    // Check if WebAssembly is supported
    if (typeof WebAssembly === 'undefined') {
      return;
    }

    // If the toolkit already exists, we're already initialized
    if (document.toolkit) {
      this.setupToolkit(document.toolkit);
      return;
    }

    try {
      const { VerovioToolkit, module } = await loadVerovio();
      this.setupToolkit(new VerovioToolkit(module));
    } catch (error) {
      console.log(error);
    }
  }

  setupToolkit(toolkit) {
    this.toolkit = toolkit
    document.toolkit = this.toolkit

    if (this.urlValue == "") {
      return
    }

    try {
      this.toolkit.setOptions({
        pageWidth: 100000,
        pageHeight: 100,
        scale: 50,
        svgViewBox: true,
        scaleToPageSize: true,
        header: 'none',
        footer: 'none',
        lyricSize: 3,
        lyricWordSpace: 2,
        adjustPageHeight: true,
        adjustPageWidth: true,
        expandNever: true
      });

      fetch(this.urlValue)
        .then((response) => {
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
          }
          return response.text();
        })
        .then((meiXML) => {
          let svg = this.toolkit.renderData(meiXML, {});
          if (!svg) {
            throw new Error('Rendered SVG is empty');
          }
          this.scoreTarget.innerHTML = svg;
        })
        .then(() => { 
          const result = Papa.parse(this.measureMarkersValue, {header: true, dynamicTyping: true, skipEmptyLines: true})
          this.scoreMeasureList = ScoreMeasureList.build(result.data)
        })
        .catch((error) => {
          console.log(error)
        });
    } catch (error) {
      console.log(error)
    }
  }

  scoreTargetConnected() {
    this.initializeVerovio();
  }

  trackswitchPlayerTargetConnected() {
    this.trackswitchPlayerTarget.addEventListener('trackswitch-error', e => {
      console.error('TrackSwitch error:', e.detail);
    });
    // Marker events fire when marker sequences are (re)created, e.g. while
    // editing; remember the id and refresh the cached labels.
    this.trackswitchPlayerTarget.addEventListener('trackswitch-markers', e => {
      this.markerSequenceId = e.detail?.sequenceId
      this.markerSegments = null
    });
    loadTrackswitch()
    this.setupKeepaliveAudio()
  }

  trackswitchPlayerTargetDisconnected() {
    this.teardownKeepaliveAudio()
  }

  // See the comment at isIOS(). The audio element created here becomes the
  // only output path for trackswitch: its master gain is disconnected from
  // the AudioContext destination and connected to a MediaStream destination
  // that feeds this element. Because the element really plays the audio, iOS
  // keeps the media session (and the AudioContext) alive across screen lock
  // and attaches working controls to it. Play/pause/seek on those controls
  // are forwarded to the trackswitch controller; forwarding is safe because
  // controller.play()/pause() are no-ops when the state is already active.
  setupKeepaliveAudio() {
    if (this.keepaliveAudio || !isIOS()) return

    const audio = document.createElement('audio')
    audio.setAttribute('playsinline', 'playsinline')
    audio.setAttribute('webkit-playsinline', 'playsinline')
    this.keepaliveAudio = audio
    document.body.appendChild(audio)

    this.keepalivePlay = () => this.trackswitchPlayerTarget?.controller?.play?.()
    this.keepalivePause = () => this.trackswitchPlayerTarget?.controller?.pause?.()
    audio.addEventListener('play', this.keepalivePlay)
    audio.addEventListener('pause', this.keepalivePause)
    // WebKit only creates its remote-command listener once an element has an
    // active media session, and setActionHandler calls made before that are
    // silently dropped. Re-registering on every playing event is idempotent
    // and ensures the lock screen learns about our handlers.
    audio.addEventListener('playing', this.keepalivePlaying = () => this.registerMediaSessionActions())

    // First play() must happen inside a user gesture to unlock the element;
    // piggyback on any touch of the player (play button, waveform, ...).
    this.keepaliveUnlock = () => {
      if (audio.paused && audio.srcObject) audio.play().catch(() => {})
    }
    this.trackswitchPlayerTarget.addEventListener('pointerdown', this.keepaliveUnlock, { capture: true })

    this.setupMediaSessionControls()

    this.keepaliveTimer = setInterval(() => {
      const snapshot = this.trackswitchPlayerTarget?.controller?.getState?.()
      const playing = !!snapshot?.state?.playing

      if (!this.keepaliveStream && snapshot?.isLoaded) {
        this.attachAudioStream(audio)
      }

      if (playing && audio.paused) {
        audio.play().catch(() => {})
      } else if (!playing && this.keepaliveReachedEnd(snapshot) && !audio.paused) {
        // Only stop the element when playback finished. While the trackswitch
        // player is merely paused, the element keeps the session open so the
        // lock screen controls stay available for resuming.
        audio.pause()
      }

      this.refreshMarkerSegments(snapshot)
      this.updateMediaSession(playing, snapshot)
    }, 500)
  }

  // The lock screen title shows the segment marker covering the current
  // position (e.g. "Song title – Chorus"). The labels come from the
  // trackswitch marker sequences via getMarkersCsv; the app configures the
  // segment sequence under the id "segments" with time/label columns
  // (see ScoreHelper#segments_markers_config).
  refreshMarkerSegments(snapshot) {
    if (this.markerSegments || !snapshot?.isLoaded) return
    const controller = this.trackswitchPlayerTarget?.controller
    if (!controller?.getMarkersCsv) return

    for (const sequenceId of ['segments', this.markerSequenceId]) {
      if (!sequenceId) continue
      try {
        const parsed = Papa.parse(controller.getMarkersCsv(sequenceId), { header: true, dynamicTyping: true, skipEmptyLines: true })
        const segments = parsed.data
          .filter(row => Number.isFinite(row.time) && typeof row.label === 'string' && row.label.trim() !== '')
          .map(row => ({ time: row.time, label: row.label.trim() }))
          .sort((a, b) => a.time - b.time)
        if (segments.length > 0) {
          this.markerSegments = segments
          return
        }
      } catch {
        // Unknown sequence id - try the next candidate.
      }
    }
  }

  currentMarkerLabel(position) {
    if (!this.markerSegments || position == null) return null

    let label = null
    for (const segment of this.markerSegments) {
      if (segment.time <= position) label = segment.label
      else break
    }
    return label
  }

  updateMetadataTitle(position) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return

    const baseTitle = this.mediaSessionBaseTitle ?? document.title
    const label = this.currentMarkerLabel(position)
    const title = label ? `${baseTitle} – ${label}` : baseTitle
    if (title === this.lastMetadataTitle) return

    this.lastMetadataTitle = title
    navigator.mediaSession.metadata = new MediaMetadata({ title })
  }

  attachAudioStream(audio) {
    const engine = this.trackswitchPlayerTarget?.controller?.audioEngine
    const context = engine?.getContext?.()
    const masterGain = engine?.gainNodeVolume
    if (!context || !masterGain) return

    try {
      const streamDestination = context.createMediaStreamDestination()
      masterGain.disconnect(context.destination)
      masterGain.connect(streamDestination)
      audio.srcObject = streamDestination.stream
      this.keepaliveStream = streamDestination
    } catch (error) {
      console.error('Could not route player audio through a media element:', error)
    }
  }

  keepaliveReachedEnd(snapshot) {
    const duration = snapshot?.longestDuration
    return duration > 0 && snapshot.state.position >= duration - 0.05
  }

  updateMediaSession(playing, snapshot) {
    if (!('mediaSession' in navigator)) return

    const duration = snapshot?.longestDuration
    if (duration > 0) {
      const position = Math.min(Math.max(snapshot.state.position ?? 0, 0), duration)
      try {
        navigator.mediaSession.setPositionState({ duration, playbackRate: 1, position })
      } catch {}
    }
    // Set after setPositionState: updating the state can reset the
    // playback state, which makes the lock screen scrubber misbehave.
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'

    this.updateMetadataTitle(snapshot?.state?.position)
  }

  setupMediaSessionControls() {
    if (this.mediaSessionWired || !('mediaSession' in navigator)) return
    this.mediaSessionWired = true

    this.mediaSessionBaseTitle = document.title
    this.updateMetadataTitle()
    this.registerMediaSessionActions()
  }

  registerMediaSessionActions() {
    if (!('mediaSession' in navigator)) return

    const setHandler = (name, handler) => {
      try { navigator.mediaSession.setActionHandler(name, handler) } catch {}
    }
    // Registering a handler disables the OS default action, so each handler
    // drives the audio element itself; the element's play/pause events then
    // forward the state change to the trackswitch controller.
    setHandler('play', () => {
      this.keepaliveAudio?.play().catch(() => {})
    })
    setHandler('pause', () => {
      this.keepaliveAudio?.pause()
    })
    // Map lock screen skip buttons to the trackswitch marker navigation, the
    // same navigation the in-page previous/next marker buttons use (0 and the
    // end of the piece act as boundary markers).
    setHandler('previoustrack', () => {
      this.trackswitchPlayerTarget?.controller?.seekToAdjacentMarker?.('previous')
    })
    setHandler('nexttrack', () => {
      this.trackswitchPlayerTarget?.controller?.seekToAdjacentMarker?.('next')
    })
    setHandler('seekto', (details) => {
      if (details?.seekTime != null) this.trackswitchPlayerTarget?.controller?.seekTo?.(details.seekTime)
    })
    // Explicitly clear the skip handlers: with neither set, the OS keeps its
    // own skip buttons from taking the place of the next/previous buttons.
    setHandler('seekbackward', null)
    setHandler('seekforward', null)
  }

  teardownMediaSessionControls() {
    if (!this.mediaSessionWired || !('mediaSession' in navigator)) return
    this.mediaSessionWired = false

    for (const name of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'seekbackward', 'seekforward']) {
      try { navigator.mediaSession.setActionHandler(name, null) } catch {}
    }
    navigator.mediaSession.metadata = null
    this.lastMetadataTitle = null
    this.markerSegments = null
  }

  teardownKeepaliveAudio() {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer)
      this.keepaliveTimer = null
    }
    if (this.keepaliveUnlock) {
      this.trackswitchPlayerTarget?.removeEventListener('pointerdown', this.keepaliveUnlock, { capture: true })
      this.keepaliveUnlock = null
    }
    if (this.keepaliveAudio) {
      this.keepaliveAudio.removeEventListener('play', this.keepalivePlay)
      this.keepaliveAudio.removeEventListener('pause', this.keepalivePause)
      this.keepaliveAudio.removeEventListener('playing', this.keepalivePlaying)
      this.keepaliveAudio.pause()
      this.keepaliveAudio.srcObject = null
      this.keepaliveAudio.remove()
      this.keepaliveAudio = null
    }
    if (this.keepaliveStream) {
      try { this.keepaliveStream.disconnect() } catch {}
      this.keepaliveStream = null
    }
    this.teardownMediaSessionControls()
  }

  disconnect() {
    this.teardownKeepaliveAudio()
  }

  hidePlayingMeasures() {
    let playingMeasures = this.scoreTarget.querySelectorAll(".playing");
    for (let playingMeasure of playingMeasures) playingMeasure.classList.remove("playing");
  }

  showPlayingMeasure(measure) {
    let playingMeasure = this.getDomMeasure(measure)
    playingMeasure.classList.add("playing")
  }

  getDomMeasure(measure) {
    return document.getElementById(measure.domId)
  }

  scrollToMeasure(measure) {
    const playingMeasure = this.getDomMeasure(measure)
    const container = this.scoreTarget

    const viewPortWidth = window.visualViewport.width
    const measureLeft = playingMeasure.getBoundingClientRect().left
    const measureWidth = playingMeasure.getBoundingClientRect().width
    const scrollToLeft = container.scrollLeft + measureLeft - viewPortWidth/2 + measureWidth/2
    
    container.scrollTo({
      left: scrollToLeft,
      scrollPosition: 'smooth'
    })
  }

  update(event) {
    if (this.urlValue == "") {
      return
    }

    this.hidePlayingMeasures()

    const measure = this.scoreMeasureList.getMeasureForTime(event.detail.position)

    if (measure === undefined) {
      return
    }
    this.showPlayingMeasure(measure)

    if (this.currentMeasure != measure) {
      this.currentMeasure = measure
      this.scrollToMeasure(measure)
    }
  }

  click(event) {
    const x = event.clientX
    const y = event.clientY

    let clickedMeasureDomId = null
    for (const measureDomId of this.scoreMeasureList.domIdList) {
      const measureElement = document.getElementById(measureDomId)
      const rect = measureElement.getBoundingClientRect()
      if (rect.left <= x && x <= rect.right && rect.top <= y && y <= rect.bottom) {
        clickedMeasureDomId = measureDomId
        break
      }
    }

    if (clickedMeasureDomId) {
      const measure = this.scoreMeasureList.getMeasureByDomId(clickedMeasureDomId)
      this.trackswitchPlayerTarget.controller?.seekTo(measure.startSeconds)
    }
  }
}
