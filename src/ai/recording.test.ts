import { describe, expect, it } from 'vitest'
import { askAgain, fileEar, Levels, levelsOf, openRecording, splitLevels, splitPhrases, stretches, TooLongError, type Sound } from './recording'
import { type Framed } from './soundFile'

const RATE = 16_000

/** A made-up recording: quiet hiss, with speech-like buzz for each [start, end] (seconds). */
function recording(seconds: number, speech: [number, number][], loud = 0.3): Float32Array {
  const out = new Float32Array(seconds * RATE)
  let seed = 7
  const noise = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647 - 0.5
  }
  for (let k = 0; k < out.length; k++) out[k] = noise() * 0.004
  for (const [a, b] of speech)
    for (let k = Math.round(a * RATE); k < Math.round(b * RATE); k++) {
      const t = k / RATE
      out[k] += loud * Math.sin(2 * Math.PI * 160 * t) * (0.7 + 0.3 * Math.sin(2 * Math.PI * 4 * t))
    }
  return out
}

const secs = (spans: { start: number; end: number }[]) => spans.map((s) => [Math.round((s.start / RATE) * 10) / 10, Math.round((s.end / RATE) * 10) / 10])

describe('cutting a recording into phrases', () => {
  it('finds each stretch of speech, with a little either side', () => {
    const spans = splitPhrases(recording(12, [[1, 3], [5, 6.5], [9, 11]]))
    expect(spans).toHaveLength(3)
    // To within a frame or two (it looks at the sound 30 ms at a time).
    const want = [
      [0.75, 3.25],
      [4.75, 6.75],
      [8.75, 11.25],
    ]
    secs(spans).forEach(([a, b], k) => {
      expect(Math.abs(a - want[k][0])).toBeLessThan(0.1)
      expect(Math.abs(b - want[k][1])).toBeLessThan(0.1)
    })
  })

  it('keeps a short breath inside a phrase, and drops a click', () => {
    const spans = splitPhrases(recording(8, [[1, 2], [2.2, 3.5], [6, 6.05]]))
    expect(spans).toHaveLength(1)
  })

  it('keeps a pause for thought mid-sentence inside the phrase, so it keeps its sense', () => {
    expect(splitPhrases(recording(8, [[1, 2.5], [3.1, 4.5]]))).toHaveLength(1)
    expect(splitPhrases(recording(8, [[1, 2.5], [4, 5.5]]))).toHaveLength(2)
  })

  it('cuts a long run of talk at its quietest moment', () => {
    // Forty seconds without a pause, with a dip at 20 s.
    const talk = recording(44, [[1, 19.95], [20.05, 41]])
    const spans = splitPhrases(talk, RATE, { pause: 0.45, longest: 25 })
    expect(spans.length).toBeGreaterThanOrEqual(2)
    for (const s of spans) expect((s.end - s.start) / RATE).toBeLessThanOrEqual(25.5)
  })

  it('finds nothing in silence', () => {
    expect(splitPhrases(recording(5, []))).toEqual([])
    expect(splitPhrases(new Float32Array(0))).toEqual([])
  })

  it('hears a quiet speaker on a quiet recording', () => {
    expect(splitPhrases(recording(10, [[2, 4], [6, 8]], 0.03))).toHaveLength(2)
  })
})

describe('asking again when an answer doesn’t come', () => {
  it('asks up to three times, waiting a little longer each time, and gives the answer when it comes', async () => {
    const waits: number[] = []
    const sleep = async (ms: number) => void waits.push(ms)
    let asked = 0
    const twiceDropped = async () => {
      if (++asked < 3) throw new Error('fetch failed')
      return 'heard'
    }
    expect(await askAgain(twiceDropped, { sleep })).toBe('heard')
    expect(asked).toBe(3)
    expect(waits).toEqual([1500, 3000])
    // One that comes the first time is asked once, with no waiting.
    waits.length = 0
    expect(await askAgain(async () => 'at once', { sleep })).toBe('at once')
    expect(waits).toEqual([])
  })

  it('gives up after the third, with the last thing that went wrong', async () => {
    let asked = 0
    await expect(
      askAgain(
        async () => {
          throw new Error(`failed ${++asked}`)
        },
        { sleep: async () => {} },
      ),
    ).rejects.toThrow('failed 3')
    expect(asked).toBe(3)
  })

  it('doesn’t ask again once nobody is waiting', async () => {
    let asked = 0
    let stopped = false
    const fail = async () => {
      asked++
      throw new Error('fetch failed')
    }
    // Stopped while it waited to ask again.
    await expect(askAgain(fail, { sleep: async () => void (stopped = true), stopped: () => stopped })).rejects.toThrow('fetch failed')
    expect(asked).toBe(1)
    // Stopped already: nothing is waited for either.
    asked = 0
    const waits: number[] = []
    await expect(askAgain(fail, { sleep: async (ms) => void waits.push(ms), stopped: () => true })).rejects.toThrow('fetch failed')
    expect(asked).toBe(1)
    expect(waits).toEqual([])
  })
})

describe('how loud a recording is, gathered as it’s read', () => {
  it('comes to the same phrases however it’s handed over', () => {
    const talk = recording(20, [[1, 3], [5, 6.5], [9, 11], [14, 18]])
    const levels = new Levels(talk.length)
    // In pieces of no particular size, some of them less than a moment long.
    for (let at = 0, k = 0; at < talk.length; k++) {
      const n = [7, 480, 1601, 16000, 333][k % 5]
      levels.push(talk.subarray(at, at + n))
      at += n
    }
    expect(splitLevels(levels.done(), talk.length)).toEqual(splitPhrases(talk))
  })

  it('is read a minute at a time, saying how far it’s got', async () => {
    const talk = recording(150, [[10, 20], [70, 80], [130, 140]])
    const asked: [number, number][] = []
    const sound: Sound = {
      length: talk.length,
      read: async (a, z) => {
        asked.push([a / RATE, z / RATE])
        return talk.subarray(a, z)
      },
      close: () => {},
    }
    const said: number[] = []
    const levels = await levelsOf(sound, { reading: (part) => said.push(Math.round(part * 100)) })
    expect(asked).toEqual([[0, 60], [60, 120], [120, 150]])
    expect(said).toEqual([40, 80, 100])
    expect(splitLevels(levels, talk.length)).toEqual(splitPhrases(talk))
  })

  it('stops when nobody wants it any more', async () => {
    const talk = recording(150, [[10, 20]])
    let reads = 0
    const sound: Sound = { length: talk.length, read: async (a, z) => (reads++, talk.subarray(a, z)), close: () => {} }
    await levelsOf(sound, { stopped: () => reads >= 1 })
    expect(reads).toBe(1)
  })
})

describe('a long recording, a stretch at a time', () => {
  /**
   * A made-up recording of frames, and a decoder for it: each sample it decodes says where in the
   * recording it is, so what's read back can be checked sample by sample. `edge`: extra samples a
   * decoder leaves at the end of what it's given.
   */
  function made(o: { frames: number; frame: number; lead: number; edge?: number }) {
    const per = o.frame * RATE
    const decoded: [number, number][] = []
    const f: Framed = { frames: o.frames, frame: o.frame, lead: o.lead, bytes: async (a, z) => Int32Array.of(a, z).buffer }
    const decode = async (bytes: ArrayBuffer) => {
      const [a, z] = new Int32Array(bytes)
      decoded.push([a, z])
      const first = Math.round(a * per)
      return Float32Array.from({ length: Math.round(z * per) - first + (o.edge ?? 0) }, (_, k) => first + k)
    }
    return { f, decode, decoded }
  }
  const counted = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => from + k)

  it('reads any part of it, across stretches', async () => {
    // A hundredth of a second a frame (160 samples), a second a stretch.
    const { f, decode } = made({ frames: 1000, frame: 0.01, lead: 2 })
    const sound = stretches(f, decode, 1)
    expect(sound.length).toBe(160_000)
    expect([...(await sound.read(0, 5))]).toEqual(counted(0, 5))
    expect([...(await sound.read(15_990, 16_010))]).toEqual(counted(15_990, 16_010))
    expect([...(await sound.read(47_000, 81_000))]).toEqual(counted(47_000, 81_000))
    expect([...(await sound.read(159_995, 160_000))]).toEqual(counted(159_995, 160_000))
  })

  it('decodes a few frames before each stretch and drops them', async () => {
    const { f, decode, decoded } = made({ frames: 1000, frame: 0.01, lead: 2 })
    await stretches(f, decode, 1).read(32_000, 32_010)
    // The stretch asked for begins at frame 200: it's decoded from frame 198.
    expect(decoded[0]).toEqual([198, 300])
    expect(decoded.every(([a], k) => a === (k ? 198 + k * 100 : 198))).toBe(true)
  })

  it('reads on a little ahead, and holds only a few stretches', async () => {
    const { f, decode, decoded } = made({ frames: 1000, frame: 0.01, lead: 2 })
    const sound = stretches(f, decode, 1)
    await sound.read(0, 10)
    expect(decoded.map(([, z]) => z)).toEqual([100, 200, 300])
    // Read from start to end, each stretch is decoded once.
    for (let at = 0; at < sound.length; at += 4000) await sound.read(at, at + 4000)
    expect(decoded.map(([, z]) => z)).toEqual([100, 200, 300, 400, 500, 600, 700, 800, 900, 1000])
    // Going back to the start, it's decoded again: it wasn't kept.
    await sound.read(0, 10)
    expect(decoded).toHaveLength(13)
  })

  it('keeps each stretch as long as its frames say, whatever the decoder leaves at its edges', async () => {
    // Frames that aren't a whole number of samples (AAC at 44.1 kHz), and a decoder that leaves extra.
    const { f, decode } = made({ frames: 5000, frame: 1024 / 44100, lead: 3, edge: 9 })
    const sound = stretches(f, decode, 10)
    expect(sound.length).toBe(Math.round((5000 * 1024 * RATE) / 44100))
    const all = await sound.read(0, sound.length)
    // Every sample is where it says it is, to within the rounding of a stretch's edge.
    let worst = 0
    for (let k = 0; k < all.length; k += 97) worst = Math.max(worst, Math.abs(all[k] - k))
    expect(worst).toBeLessThanOrEqual(1)
    const seam = Math.round(431 * (1024 / 44100) * RATE)
    expect(Math.abs((await sound.read(seam - 1, seam + 1))[1] - seam)).toBeLessThanOrEqual(1)
  })

  it('tries a stretch again after it failed', async () => {
    const { f, decode } = made({ frames: 300, frame: 0.01, lead: 2 })
    let fail = true
    const sound = stretches(f, async (bytes) => {
      if (fail) throw new Error('no')
      return decode(bytes)
    }, 1)
    await expect(sound.read(0, 10)).rejects.toThrow('no')
    fail = false
    expect([...(await sound.read(0, 3))]).toEqual([0, 1, 2])
  })
})

describe('opening a recording', () => {
  /** A wav of one byte a sample at 8 kHz, each byte saying where it is (so 2 samples of sound a byte). */
  function wavOf(seconds: number) {
    const data = Uint8Array.from({ length: seconds * 8000 }, (_, k) => k % 251)
    const head = new DataView(new ArrayBuffer(44))
    const put = (at: number, s: string) => [...s].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)))
    put(0, 'RIFF')
    put(8, 'WAVEfmt ')
    head.setUint32(16, 16, true)
    head.setUint16(20, 1, true)
    head.setUint16(22, 1, true)
    head.setUint32(24, 8000, true)
    head.setUint32(28, 8000, true)
    head.setUint16(32, 1, true)
    head.setUint16(34, 8, true)
    put(36, 'data')
    head.setUint32(40, data.length, true)
    return new Blob([head.buffer, data])
  }
  /** A decoder that reads only that: twice each byte, as going from 8 to 16 kHz would. */
  const decoder = () => {
    const given: number[] = []
    const decode = async (bytes: ArrayBuffer) => {
      given.push(bytes.byteLength)
      const data = new Uint8Array(bytes, 44)
      return Float32Array.from({ length: data.length * 2 }, (_, k) => data[k >> 1])
    }
    return { decode, given }
  }
  const unreadable = async () => {
    throw Object.assign(new Error('Unable to decode audio data'), { name: 'EncodingError' })
  }

  it('reads a short one whole', async () => {
    const { decode, given } = decoder()
    const sound = await openRecording(wavOf(60), decode)
    expect(given).toEqual([44 + 60 * 8000])
    expect(sound.length).toBe(60 * RATE)
    expect([...(await sound.read(1000, 1004))]).toEqual([500 % 251, 500 % 251, 501 % 251, 501 % 251])
    sound.close()
  })

  it('reads a long one a stretch at a time, never much of it at once', async () => {
    const { decode, given } = decoder()
    const sound = await openRecording(wavOf(25 * 60), decode)
    expect(sound.length).toBe(25 * 60 * RATE)
    // Across the join of the first two stretches (five minutes in).
    const join = 5 * 60 * RATE
    expect([...(await sound.read(join - 2, join + 2))]).toEqual([(join / 2 - 1) % 251, (join / 2 - 1) % 251, (join / 2) % 251, (join / 2) % 251])
    const end = sound.length
    expect([...(await sound.read(end - 2, end))]).toEqual([(end / 2 - 1) % 251, (end / 2 - 1) % 251])
    // Five minutes and a moment's run-in is the most the decoder was ever given.
    expect(Math.max(...given)).toBeLessThanOrEqual(44 + (5 * 60 + 0.05) * 8000)
  })

  it('reads a long one whole when its stretches won’t decode', async () => {
    const { decode, given } = decoder()
    const file = wavOf(25 * 60)
    // Only the whole file decodes: no part of it on its own.
    const sound = await openRecording(file, (bytes) => (bytes.byteLength < file.size ? unreadable() : decode(bytes)))
    expect(given).toEqual([file.size])
    expect(sound.length).toBe(25 * 60 * RATE)
  })

  it('says a long one is too long when it can’t be read either way', async () => {
    await expect(openRecording(wavOf(25 * 60), unreadable)).rejects.toBeInstanceOf(TooLongError)
    // Of a kind that isn't read a stretch at a time: judged by its size.
    const big = { size: 300 * 2 ** 20, slice: () => new Blob(['OggS and so on']), arrayBuffer: async () => new ArrayBuffer(8) } as unknown as Blob
    await expect(openRecording(big, unreadable)).rejects.toThrow(/too long for this browser to read in one piece/)
    // Too big to hold at all: it isn't even tried.
    let tried = false
    const huge = { size: 3 * 2 ** 30, slice: () => new Blob(['OggS and so on']), arrayBuffer: async () => ((tried = true), new ArrayBuffer(8)) } as unknown as Blob
    await expect(openRecording(huge, unreadable)).rejects.toBeInstanceOf(TooLongError)
    expect(tried).toBe(false)
  })

  it('says a short one can’t be read, as the browser put it', async () => {
    await expect(openRecording(wavOf(60), unreadable)).rejects.toMatchObject({ name: 'EncodingError' })
  })
})

describe('hearing a long recording', () => {
  /** Twenty-five minutes of quiet as a wav (a byte a sample, 8 kHz), with a buzz wherever someone speaks (seconds). */
  function meeting(speech: [number, number][]) {
    const data = new Uint8Array(25 * 60 * 8000).fill(128)
    for (const [a, z] of speech) for (let k = a * 8000; k < z * 8000; k++) data[k] = 128 + (k % 8 < 4 ? 70 : -70)
    const head = new DataView(new ArrayBuffer(44))
    const put = (at: number, s: string) => [...s].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)))
    put(0, 'RIFF')
    put(8, 'WAVEfmt ')
    head.setUint32(16, 16, true)
    head.setUint16(20, 1, true)
    head.setUint16(22, 1, true)
    head.setUint32(24, 8000, true)
    head.setUint32(28, 8000, true)
    head.setUint16(32, 1, true)
    head.setUint16(34, 8, true)
    put(36, 'data')
    head.setUint32(40, data.length, true)
    return new Blob([head.buffer, data])
  }
  const decode = async (bytes: ArrayBuffer) => {
    const data = new Uint8Array(bytes, 44)
    return Float32Array.from({ length: data.length * 2 }, (_, k) => (data[k >> 1] - 128) / 128)
  }
  /** How long a phrase sent to speech to text is (seconds), and how much of it is sound. */
  const heard = async (audio: Blob) => {
    const samples = new Int16Array(await audio.slice(44).arrayBuffer())
    return { seconds: Math.round((samples.length / RATE) * 10) / 10, loud: Math.round((samples.filter((s) => Math.abs(s) > 9000).length / RATE) * 10) / 10 }
  }

  it('hears each phrase whole, wherever in it, and says when it was said', async () => {
    // One early, one across the join of the first two stretches (five minutes in), one near the end.
    const file = meeting([[10, 13], [298, 302], [1490, 1493]])
    const phrases: { seconds: number; loud: number }[] = []
    const said: [string, number | undefined][] = []
    const progress: [number, number][] = []
    const reading: number[] = []
    let ended = false
    await new Promise<void>((done) => {
      void fileEar(
        file,
        {
          decode,
          transcribe: async (audio) => {
            phrases.push(await heard(audio))
            return { text: `phrase ${phrases.length}` }
          },
          progress: (at, length) => progress.push([Math.round(at / 1000), Math.round(length / 1000)]),
          reading: (part) => reading.push(part),
          ended: () => {
            ended = true
            done()
          },
        },
        { final: (text, _voice, at) => said.push([text, at === undefined ? at : Math.round(at / 1000)]), interim: () => {}, error: (m) => done(void said.push([m, -1])) },
      )
    })
    expect(ended).toBe(true)
    // Each is the buzz and the quarter second kept either side of it: none is cut at the join.
    expect(phrases).toEqual([
      { seconds: 3.5, loud: 3 },
      { seconds: 4.5, loud: 4 },
      { seconds: 3.5, loud: 3 },
    ])
    expect(said).toEqual([['phrase 1', 10], ['phrase 2', 298], ['phrase 3', 1490]])
    expect(reading[reading.length - 1]).toBe(1)
    expect(progress[0]).toEqual([0, 1500])
    expect(progress[progress.length - 1]).toEqual([1500, 1500])
  })

  it('begins nothing when it’s stopped while still being looked through', async () => {
    let asked = 0
    let told = 0
    let looked = 0
    const ear = await fileEar(
      meeting([[10, 13]]),
      { decode, transcribe: async () => (asked++, { text: 'x' }), progress: () => told++, reading: () => looked++, stopped: () => looked >= 2 },
      { final: () => told++, interim: () => {}, error: () => told++, state: () => {}, holding: () => told++ },
    )
    await ear.stop()
    expect(looked).toBe(2)
    expect([asked, told]).toEqual([0, 0])
  })
})
