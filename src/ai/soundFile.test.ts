import { describe, expect, it } from 'vitest'
import { AAC_RATES, aacConfig, adtsHeader, framed, mp3Frame } from './soundFile'

const bytes = (...parts: (number[] | Uint8Array | string)[]) => {
  const all = parts.map((p) => (typeof p === 'string' ? Uint8Array.from(p, (c) => c.charCodeAt(0)) : Uint8Array.from(p)))
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of all) {
    out.set(p, at)
    at += p.length
  }
  return out
}
const filled = (n: number, with_: number) => Array.from({ length: n }, () => with_)
const u16 = (n: number) => [(n >> 8) & 255, n & 255]
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const u64 = (n: number) => [...u32(Math.floor(n / 2 ** 32)), ...u32(n % 2 ** 32)]
const le16 = (n: number) => [n & 255, (n >> 8) & 255]
const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]
const box = (type: string, ...body: (number[] | Uint8Array | string)[]) => {
  const inside = bytes(...body)
  return bytes(u32(inside.length + 8), type, inside)
}
const got = async (b: Promise<ArrayBuffer>) => [...new Uint8Array(await b)]

// --- m4a ---

/** Low-complexity AAC at 44.1 kHz in stereo, as a track describes it to its decoder. */
const LC = [0x12, 0x10]

interface Track {
  /** Each frame's bytes. */
  frames: number[][]
  /** How many frames in each run (the last number carries on to the end). */
  runs?: number[]
  config?: number[]
  format?: string
  handler?: string
  /** Ticks a frame lasts, and the last one when it's cut short. */
  ticks?: number
  lastTicks?: number
  wide?: boolean
}

/** A sound track's index, given where each of its runs of frames sits in the file. */
function trak(t: Track, places: number[]) {
  const runs = t.runs ?? [t.frames.length]
  const esds = box('esds', u32(0), [3, 23], u16(1), [0], [4, 15, 0x40, 0x15], [0, 0, 0], u32(0), u32(0), [5, (t.config ?? LC).length], t.config ?? LC, [6, 1, 2])
  const entry = box(t.format ?? 'mp4a', [0, 0, 0, 0, 0, 0], u16(1), u32(0), u32(0), u16(2), u16(16), u32(0), u32(44100 * 65536), esds)
  const n = t.frames.length
  const time = t.lastTicks === undefined ? [u32(1), u32(n), u32(t.ticks ?? 1024)] : [u32(2), u32(n - 1), u32(t.ticks ?? 1024), u32(1), u32(t.lastTicks)]
  return box(
    'trak',
    box('tkhd', u32(0)),
    box(
      'mdia',
      box('mdhd', u32(0), u32(0), u32(0), u32(44100), u32(n * 1024)),
      box('hdlr', u32(0), u32(0), t.handler ?? 'soun', u32(0), u32(0), u32(0), [0]),
      box(
        'minf',
        box(
          'stbl',
          box('stsd', u32(0), u32(1), entry),
          box('stts', u32(0), ...time),
          box('stsc', u32(0), u32(runs.length), ...runs.flatMap((count, k) => [u32(k + 1), u32(count), u32(1)])),
          box('stsz', u32(0), u32(0), u32(n), ...t.frames.map((f) => u32(f.length))),
          t.wide ? box('co64', u32(0), u32(places.length), ...places.map(u64)) : box('stco', u32(0), u32(places.length), ...places.map(u32)),
        ),
      ),
    ),
  )
}

/** A file of one sound track (and what else is asked for), its index before or after its sound. */
function m4a(t: Track, o: { indexFirst?: boolean; picture?: number[][]; gap?: number } = {}) {
  const runs = t.runs ?? [t.frames.length]
  // Its runs of frames, each followed by a gap (where a picture's would be).
  const chunks: number[][] = []
  for (let f = 0, r = 0; f < t.frames.length; r++) {
    const count = runs[Math.min(r, runs.length - 1)]
    chunks.push(t.frames.slice(f, f + count).flat())
    f += count
  }
  const gap = filled(o.gap ?? 0, 0xee)
  const ftyp = box('ftyp', 'M4A ', u32(0), 'isom')
  const build = (start: number) => {
    const places: number[] = []
    let at = start + 8
    for (const c of chunks) {
      places.push(at)
      at += c.length + gap.length
    }
    const picture = o.picture ? [trak({ frames: o.picture, handler: 'vide', format: 'avc1' }, [0])] : []
    return { moov: box('moov', box('mvhd', u32(0)), ...picture, trak(t, places)), mdat: box('mdat', ...chunks.flatMap((c) => [c, gap])) }
  }
  if (!o.indexFirst) {
    const { moov, mdat } = build(ftyp.length)
    return new Blob([ftyp, mdat, moov])
  }
  // The index's length doesn't depend on where the sound is, so it's built twice.
  const { moov, mdat } = build(ftyp.length + build(0).moov.length)
  return new Blob([ftyp, moov, mdat])
}

const frame = (k: number, size: number) => filled(size, k + 1)
const adts = (size: number) => [...adtsHeader({ profile: 1, rate: 4, channels: 2 }, size)]

describe('how AAC describes itself', () => {
  it('reads the usual kind', () => {
    expect(aacConfig(Uint8Array.from(LC))).toEqual({ profile: 1, rate: 4, channels: 2 })
    expect(AAC_RATES[4]).toBe(44100)
  })

  it('reads the kinds that double the rate as what they’re built on', () => {
    // Says "doubled", at 22.05 kHz in stereo, to 44.1 kHz, built on the usual kind.
    expect(aacConfig(Uint8Array.from([0x2b, 0x92, 0x08]))).toEqual({ profile: 1, rate: 7, channels: 2 })
  })

  it('turns down what a frame’s header can’t say', () => {
    // A rate of its own.
    expect(aacConfig(Uint8Array.from([0x17, 0x90, 0x5d, 0xc0, 0x10]))).toBeNull()
    // No channels given.
    expect(aacConfig(Uint8Array.from([0x12, 0x00]))).toBeNull()
    // A kind that isn't written frame by frame.
    expect(aacConfig(Uint8Array.from([0xf9, 0x46, 0x40]))).toBeNull()
  })

  it('writes a frame’s header', () => {
    expect([...adtsHeader({ profile: 1, rate: 4, channels: 2 }, 100)]).toEqual([0xff, 0xf1, 0x50, 0x80, 0x0d, 0x7f, 0xfc])
    // The size is the frame and its header: thirteen bits of it.
    const h = adtsHeader({ profile: 1, rate: 3, channels: 1 }, 2000)
    expect(((h[3] & 3) << 11) | (h[4] << 3) | (h[5] >> 5)).toBe(2007)
  })
})

describe('an m4a’s sound, a frame at a time', () => {
  const frames = [frame(0, 5), frame(1, 9), frame(2, 4), frame(3, 7), frame(4, 6)]

  it('finds the frames and how long each lasts', async () => {
    const f = await framed(m4a({ frames }))
    expect(f?.frames).toBe(5)
    expect(f?.frame).toBeCloseTo(1024 / 44100, 9)
    expect(f?.lead).toBeGreaterThan(0)
  })

  it('hands back a run of frames, each with its header', async () => {
    const f = (await framed(m4a({ frames })))!
    expect(await got(f.bytes(1, 3))).toEqual([...adts(9), ...frames[1], ...adts(4), ...frames[2]])
    expect(await got(f.bytes(0, 5))).toEqual(frames.flatMap((x) => [...adts(x.length), ...x]))
    expect(await got(f.bytes(2, 2))).toEqual([])
  })

  it('reads the index wherever it is', async () => {
    const f = (await framed(m4a({ frames }, { indexFirst: true })))!
    expect(await got(f.bytes(3, 5))).toEqual([...adts(7), ...frames[3], ...adts(6), ...frames[4]])
  })

  it('reads frames kept in runs, with a picture’s between them', async () => {
    const f = (await framed(m4a({ frames, runs: [2, 1] }, { gap: 11, picture: [frame(9, 30)] })))!
    expect(f.frames).toBe(5)
    expect(await got(f.bytes(1, 4))).toEqual([...adts(9), ...frames[1], ...adts(4), ...frames[2], ...adts(7), ...frames[3]])
  })

  it('reads frames that follow one another in one go', async () => {
    const counting = (file: Blob) => {
      const seen = { reads: 0 }
      return { seen, file: { size: file.size, slice: (a?: number, z?: number) => (seen.reads++, file.slice(a, z)) } as unknown as Blob }
    }
    // Sound alone: one run of frames.
    const alone = counting(m4a({ frames }))
    const f = (await framed(alone.file))!
    alone.seen.reads = 0
    await f.bytes(0, 5)
    expect(alone.seen.reads).toBe(1)
    // Beside a picture: a read for each run (two frames, then one at a time).
    const beside = counting(m4a({ frames, runs: [2, 1] }, { gap: 11 }))
    const g = (await framed(beside.file))!
    beside.seen.reads = 0
    await g.bytes(0, 5)
    expect(beside.seen.reads).toBe(4)
  })

  it('reads the places of a file past four gigabytes', async () => {
    const f = (await framed(m4a({ frames, wide: true })))!
    expect(await got(f.bytes(4, 5))).toEqual([...adts(6), ...frames[4]])
  })

  it('takes a frame’s length from what most frames say, not from the last one cut short', async () => {
    const f = await framed(m4a({ frames, lastTicks: 300 }))
    expect(f?.frame).toBeCloseTo(1024 / 44100, 9)
  })

  it('stops at the last whole frame of a file cut short', async () => {
    const whole = m4a({ frames }, { indexFirst: true })
    const f = await framed(whole.slice(0, whole.size - 8))
    expect(f?.frames).toBe(3)
  })

  it('isn’t read this way when its sound isn’t AAC, or it has none', async () => {
    expect(await framed(m4a({ frames, format: 'alac' }))).toBeNull()
    expect(await framed(m4a({ frames, handler: 'vide' }))).toBeNull()
    expect(await framed(m4a({ frames, config: [0x12, 0x00] }))).toBeNull()
    expect(await framed(new Blob([box('ftyp', 'M4A ', u32(0)), box('mdat', [1, 2, 3])]))).toBeNull()
  })
})

// --- wav ---

function wav(o: { tag?: number; channels?: number; rate?: number; bits?: number; data: number[]; size?: number; before?: Uint8Array; long?: boolean }) {
  const channels = o.channels ?? 1
  const bits = o.bits ?? 16
  const block = (channels * bits) / 8
  const rate = o.rate ?? 8000
  const fmt = [...le16(o.long ? 0xfffe : (o.tag ?? 1)), ...le16(channels), ...le32(rate), ...le32(rate * block), ...le16(block), ...le16(bits)]
  // The long form: what it really is comes at the end.
  const more = o.long ? [...le16(22), ...le16(bits), ...le32(3), ...le16(o.tag ?? 1), ...filled(14, 0)] : []
  return new Blob([bytes('RIFF', le32(0), 'WAVE', o.before ?? [], 'fmt ', le32(16 + more.length), fmt, more, 'data', le32(o.size ?? o.data.length), o.data)])
}

describe('a wav’s sound, a stretch at a time', () => {
  const data = Array.from({ length: 40 }, (_, k) => k)

  it('finds its samples and how fast they go', async () => {
    const f = (await framed(wav({ channels: 2, data })))!
    expect(f.frames).toBe(10)
    expect(f.frame).toBe(1 / 8000)
  })

  it('hands back a run of them as a wav of its own', async () => {
    const f = (await framed(wav({ channels: 2, data })))!
    const out = new Uint8Array(await f.bytes(2, 5))
    expect(String.fromCharCode(...out.subarray(0, 4), ...out.subarray(8, 16))).toBe('RIFFWAVEfmt ')
    const d = new DataView(out.buffer)
    expect([d.getUint16(20, true), d.getUint16(22, true), d.getUint32(24, true), d.getUint16(32, true), d.getUint16(34, true), d.getUint32(40, true)]).toEqual([1, 2, 8000, 4, 16, 12])
    expect([...out.subarray(44)]).toEqual(data.slice(8, 20))
  })

  it('skips what comes before the sound, odd lengths and all', async () => {
    const f = (await framed(wav({ data, before: bytes('LIST', le32(3), [1, 2, 3, 0]) })))!
    expect([...new Uint8Array(await f.bytes(0, 2)).subarray(44)]).toEqual([0, 1, 2, 3])
  })

  it('reads to the end when the recorder never wrote how much there is', async () => {
    expect((await framed(wav({ data, size: 0 })))?.frames).toBe(20)
    expect((await framed(wav({ data, size: 0xffffffff })))?.frames).toBe(20)
    expect((await framed(wav({ data, size: 4000 })))?.frames).toBe(20)
  })

  it('reads the long form of the header, and fractions', async () => {
    const f = (await framed(wav({ tag: 3, bits: 32, data, long: true })))!
    expect(f.frames).toBe(10)
    expect(new DataView(await f.bytes(0, 1)).getUint16(20, true)).toBe(3)
  })

  it('isn’t read this way when its samples are packed', async () => {
    expect(await framed(wav({ tag: 2, data }))).toBeNull()
    expect(await framed(wav({ tag: 7, data, long: true }))).toBeNull()
  })
})

// --- mp3 ---

/** An mp3 frame: 44.1 kHz, of the bitrate asked for (by its place in the table), filled with `fill`. */
function mp3(kbpsIndex: number, fill: number, o: { pad?: boolean; mono?: boolean; tag?: string } = {}) {
  const head = [0xff, 0xfb, (kbpsIndex << 4) | (o.pad ? 2 : 0), o.mono ? 0xc0 : 0x00]
  const size = mp3Frame(head[0], head[1], head[2])!.size
  const out = [...head, ...filled(size - 4, fill)]
  if (o.tag) [...o.tag].forEach((c, k) => (out[4 + (o.mono ? 17 : 32) + k] = c.charCodeAt(0)))
  return out
}

describe('an mp3’s sound, a frame at a time', () => {
  it('knows a frame by its first bytes', () => {
    // 128 kbit/s at 44.1 kHz: 417 bytes, or 418 padded.
    expect(mp3Frame(0xff, 0xfb, 0x90)).toEqual({ version: 3, rate: 44100, samples: 1152, size: 417 })
    expect(mp3Frame(0xff, 0xfb, 0x92)?.size).toBe(418)
    // The half-rate kind: 576 samples a frame.
    expect(mp3Frame(0xff, 0xf3, 0x80)).toEqual({ version: 2, rate: 22050, samples: 576, size: 208 })
    // Not a frame: no sync, another layer, no bitrate, no rate.
    expect(mp3Frame(0x49, 0x44, 0x33)).toBeNull()
    expect(mp3Frame(0xff, 0xfd, 0x90)).toBeNull()
    expect(mp3Frame(0xff, 0xfb, 0x00)).toBeNull()
    expect(mp3Frame(0xff, 0xfb, 0xf0)).toBeNull()
    expect(mp3Frame(0xff, 0xfb, 0x9c)).toBeNull()
  })

  const a = mp3(9, 1)
  const b = mp3(5, 2, { pad: true })
  const c = mp3(11, 3)
  const d = mp3(9, 4)

  it('finds frames of any size, one after another', async () => {
    const f = (await framed(new Blob([bytes(a, b, c, d)])))!
    expect(f.frames).toBe(4)
    expect(f.frame).toBeCloseTo(1152 / 44100, 9)
    expect(await got(f.bytes(1, 3))).toEqual([...b, ...c])
    expect(await got(f.bytes(0, 4))).toEqual([...a, ...b, ...c, ...d])
  })

  it('steps over the tags before and after', async () => {
    // A tag at the start says how long it is, seven bits a byte; one at the end is 128 bytes.
    const before = bytes('ID3', [4, 0, 0], [0, 0, 1, 2], filled(130, 0xff))
    const after = bytes('TAG', filled(125, 0x20))
    const f = (await framed(new Blob([bytes(before, a, b, c, after)])))!
    expect(f.frames).toBe(3)
    expect(await got(f.bytes(0, 1))).toEqual(a)
    expect((await got(f.bytes(2, 3))).slice(0, c.length)).toEqual(c)
  })

  it('leaves out a first frame that only describes the file', async () => {
    for (const tag of ['Xing', 'Info']) {
      const f = (await framed(new Blob([bytes(mp3(9, 0, { tag }), a, b, c)])))!
      expect(f.frames).toBe(3)
      expect(await got(f.bytes(0, 2))).toEqual([...a, ...b])
    }
    const f = (await framed(new Blob([bytes(mp3(9, 0, { tag: 'Info', mono: true }), mp3(9, 1, { mono: true }), mp3(9, 2, { mono: true }))])))!
    expect(f.frames).toBe(2)
  })

  it('isn’t fooled by bytes that only look like the start of a frame', async () => {
    // Two bytes of sync with no frame where it says the next one is.
    const f = (await framed(new Blob([bytes([0xff, 0xfb, 0x90, 0x00, 1, 2, 3], a, b, c)])))!
    expect(f.frames).toBe(3)
    expect(await got(f.bytes(0, 1))).toEqual(a)
  })

  it('stops at the last whole frame of a file cut short', async () => {
    const f = (await framed(new Blob([bytes(a, b, c, d.slice(0, 100))])))!
    expect(f.frames).toBe(3)
    expect(await got(f.bytes(2, 3))).toEqual(c)
  })

  it('isn’t read this way with no frames to speak of', async () => {
    expect(await framed(new Blob([bytes('ID3', [4, 0, 0], [0, 0, 0, 4], [1, 2, 3, 4], filled(500, 7))]))).toBeNull()
    expect(await framed(new Blob([bytes(a)]))).toBeNull()
  })
})

describe('other kinds of file', () => {
  it('are left to be read whole', async () => {
    expect(await framed(new Blob([bytes('OggS', filled(40, 0))]))).toBeNull()
    expect(await framed(new Blob([bytes([0x1a, 0x45, 0xdf, 0xa3], filled(40, 0))]))).toBeNull()
    expect(await framed(new Blob([bytes('RIFF', le32(0), 'AVI ', filled(40, 0))]))).toBeNull()
    expect(await framed(new Blob([bytes([1, 2, 3])]))).toBeNull()
  })
})
