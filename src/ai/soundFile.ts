/**
 * A long recording's sound, found in its file a frame at a time. A browser decodes a sound file
 * whole, into memory: a few hours of it is more than a tab is given, and the file "can't be read".
 * Its frames, though, decode on their own. This finds them in the kinds of file meetings are kept
 * in (m4a and mp4 with AAC sound, mp3, wav) and hands back any stretch of them as a small file of
 * its own for the browser to decode. Nothing here decodes: it's bytes in and bytes out, so it's
 * tested without a browser.
 */

/** A recording as frames, any run of which the browser decodes on its own. */
export interface Framed {
  /** How many frames. */
  frames: number
  /** Seconds a frame lasts. */
  frame: number
  /** Frames a stretch needs before it, for its first ones to come out right. */
  lead: number
  /** The frames from `a` to `b`, as a file of their own. */
  bytes(a: number, b: number): Promise<ArrayBuffer>
}

const text = (b: Uint8Array, at: number, n = 4) => String.fromCharCode(...b.subarray(at, at + n))
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const read = async (file: Blob, a: number, b: number) => new Uint8Array(await file.slice(a, Math.min(b, file.size)).arrayBuffer())

/** The recording as frames, or null when it isn't a kind of file that's read this way. */
export async function framed(file: Blob): Promise<Framed | null> {
  const head = await read(file, 0, 12)
  if (head.length < 12) return null
  if (text(head, 4) === 'ftyp') return mp4(file)
  if (text(head, 0) === 'RIFF' && text(head, 8) === 'WAVE') return wave(file)
  if (text(head, 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return mp3(file)
  return null
}

// --- m4a, mp4, mov: AAC sound, each frame given the short header it has in a file of its own ---

interface Box {
  type: string
  start: number
  end: number
}

/** The boxes between `start` and `end`. */
function boxes(b: Uint8Array, start: number, end: number): Box[] {
  const d = view(b)
  const out: Box[] = []
  for (let at = start; at + 8 <= end; ) {
    let size = d.getUint32(at)
    let header = 8
    if (size === 1 && at + 16 <= end) {
      size = d.getUint32(at + 8) * 2 ** 32 + d.getUint32(at + 12)
      header = 16
    } else if (size === 0) size = end - at
    if (size < header || at + size > end) break
    out.push({ type: text(b, at + 4), start: at + header, end: at + size })
    at += size
  }
  return out
}

const child = (b: Uint8Array, within: Box, type: string) => boxes(b, within.start, within.end).find((x) => x.type === type)

/** The file's index (its `moov` box), wherever in the file it is. */
async function index(file: Blob): Promise<Uint8Array | null> {
  for (let at = 0; at + 8 <= file.size; ) {
    const head = await read(file, at, at + 16)
    if (head.length < 8) return null
    const d = view(head)
    let size = d.getUint32(0)
    let header = 8
    if (size === 1 && head.length >= 16) {
      size = d.getUint32(8) * 2 ** 32 + d.getUint32(12)
      header = 16
    } else if (size === 0) size = file.size - at
    if (size < header) return null
    // An index past this size isn't one: a file that says so is broken.
    if (text(head, 4) === 'moov') return size > 512 * 2 ** 20 ? null : read(file, at + header, at + size)
    at += size
  }
  return null
}

export const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]

/** What kind of AAC a track is, as the header of each frame says it. */
export interface Aac {
  /** The object type less one (1 is the usual low-complexity kind). */
  profile: number
  /** Which of AAC_RATES. */
  rate: number
  channels: number
}

/** Reads AAC's own description of itself (the bytes a track keeps for its decoder). */
export function aacConfig(b: Uint8Array): Aac | null {
  let at = 0
  const bits = (n: number) => {
    let v = 0
    for (let k = 0; k < n; k++, at++) v = v * 2 + (((b[at >> 3] ?? 0) >> (7 - (at & 7))) & 1)
    return v
  }
  const type = () => {
    const t = bits(5)
    return t === 31 ? 32 + bits(6) : t
  }
  let object = type()
  const rate = bits(4)
  const channels = bits(4)
  // The kinds that double the rate when played say first what they're built on: that's what a frame is.
  if (object === 5 || object === 29) {
    if (bits(4) === 15) bits(24)
    object = type()
  }
  // A frame's header can only say one of the usual kinds, at one of the usual rates (not a rate
  // of the track's own), with its channels laid out one of the usual ways.
  if (object < 1 || object > 4 || rate >= AAC_RATES.length || channels < 1 || channels > 7) return null
  return { profile: object - 1, rate, channels }
}

/** Where a track says what its sound is: the decoder's bytes inside the `esds` box. */
function decoderBytes(b: Uint8Array, start: number, end: number): Uint8Array | null {
  // Descriptors nest: each is a tag, a length (seven bits a byte) and a body.
  let at = start + 4
  const open = (): { tag: number; end: number } | null => {
    if (at >= end) return null
    const tag = b[at++]
    let size = 0
    for (let k = 0; k < 4 && at < end; k++) {
      const c = b[at++]
      size = (size << 7) | (c & 0x7f)
      if (!(c & 0x80)) break
    }
    return { tag, end: Math.min(end, at + size) }
  }
  let d = open()
  if (d?.tag === 3) {
    const flags = b[at + 2]
    at += 3
    if (flags & 0x80) at += 2
    if (flags & 0x40) at += 1 + b[at]
    if (flags & 0x20) at += 2
    d = open()
  }
  if (d?.tag !== 4) return null
  // 0x40 is MPEG-4 sound; 0x66 to 0x68 are the older AAC, written the same way.
  const kind = b[at]
  if (kind !== 0x40 && (kind < 0x66 || kind > 0x68)) return null
  at += 13
  d = open()
  return d?.tag === 5 ? b.subarray(at, d.end) : null
}

/** A frame's header in a file of bare AAC frames (ADTS): seven bytes, saying its kind and its size. */
export function adtsHeader(aac: Aac, size: number): Uint8Array {
  const n = size + 7
  return Uint8Array.of(0xff, 0xf1, (aac.profile << 6) | (aac.rate << 2) | (aac.channels >> 2), ((aac.channels & 3) << 6) | (n >> 11), (n >> 3) & 0xff, ((n & 7) << 5) | 0x1f, 0xfc)
}

async function mp4(file: Blob): Promise<Framed | null> {
  const b = await index(file)
  if (!b) return null
  const d = view(b)
  for (const trak of boxes(b, 0, b.length).filter((x) => x.type === 'trak')) {
    const mdia = child(b, trak, 'mdia')
    const hdlr = mdia && child(b, mdia, 'hdlr')
    if (!mdia || !hdlr || text(b, hdlr.start + 8) !== 'soun') continue
    const mdhd = child(b, mdia, 'mdhd')
    const minf = child(b, mdia, 'minf')
    const stbl = minf && child(b, minf, 'stbl')
    if (!mdhd || !stbl) return null
    const part = (type: string) => child(b, stbl, type)
    const [stsd, stts, stsc, stsz, stco, co64] = ['stsd', 'stts', 'stsc', 'stsz', 'stco', 'co64'].map(part)
    const where = stco ?? co64
    if (!stsd || !stsc || !stsz || !where) return null
    // What the sound is: only AAC is read this way.
    if (text(b, stsd.start + 12) !== 'mp4a') return null
    let esds = -1
    for (let at = stsd.start + 16; at + 4 <= stsd.end; at++)
      if (b[at] === 0x65 && text(b, at) === 'esds') {
        esds = at
        break
      }
    if (esds < 0) return null
    const config = decoderBytes(b, esds + 4, Math.min(stsd.end, esds - 4 + d.getUint32(esds - 4)))
    const aac = config && aacConfig(config)
    if (!aac) return null

    // How big each frame is, and where: frames sit in runs (chunks), each run at a place of its own.
    const same = d.getUint32(stsz.start + 4)
    let frames = d.getUint32(stsz.start + 8)
    if (!frames || stsz.start + 12 + (same ? 0 : frames * 4) > stsz.end) return null
    const sizes = new Uint32Array(frames)
    for (let k = 0; k < frames; k++) sizes[k] = same || d.getUint32(stsz.start + 12 + k * 4)
    const chunks = d.getUint32(where.start + 4)
    const chunkAt = (c: number) => (stco ? d.getUint32(where.start + 8 + c * 4) : d.getUint32(where.start + 8 + c * 8) * 2 ** 32 + d.getUint32(where.start + 12 + c * 8))
    const runs = d.getUint32(stsc.start + 4)
    const offsets = new Float64Array(frames)
    let f = 0
    for (let c = 0, run = 0; c < chunks && f < frames; c++) {
      while (run + 1 < runs && d.getUint32(stsc.start + 8 + (run + 1) * 12) <= c + 1) run++
      let at = chunkAt(c)
      for (let k = d.getUint32(stsc.start + 12 + run * 12); k > 0 && f < frames; k--) {
        offsets[f] = at
        at += sizes[f++]
      }
    }
    // A file cut short has fewer frames than it says.
    while (f > 0 && offsets[f - 1] + sizes[f - 1] > file.size) f--
    frames = f
    if (!frames) return null

    // How long a frame lasts, by the track's own count of time: what most of its frames say (the
    // last is often cut short, to end the track where the sound does).
    const scale = d.getUint32(mdhd.start + (b[mdhd.start] === 1 ? 20 : 12))
    let ticks = 0
    if (stts)
      for (let k = 0, n = d.getUint32(stts.start + 4), most = 0; k < n && stts.start + 16 + k * 8 <= stts.end; k++) {
        const count = d.getUint32(stts.start + 8 + k * 8)
        if (count > most) {
          most = count
          ticks = d.getUint32(stts.start + 12 + k * 8)
        }
      }
    const frame = scale && ticks ? ticks / scale : 1024 / AAC_RATES[aac.rate]

    return {
      frames,
      frame,
      // A frame is built on the one before it: the first of a stretch comes out wrong without it.
      lead: 3,
      async bytes(a, z) {
        let total = 0
        for (let k = a; k < z; k++) total += sizes[k] + 7
        const out = new Uint8Array(total)
        // Frames that follow one another in the file are read together (sound alone is one run;
        // beside a picture it's many short ones).
        const reads: Promise<void>[] = []
        let to = 0
        for (let k = a; k < z; ) {
          let end = k + 1
          while (end < z && offsets[end] === offsets[end - 1] + sizes[end - 1]) end++
          const [from, until, into] = [k, end, to]
          reads.push(
            read(file, offsets[from], offsets[until - 1] + sizes[until - 1]).then((got) => {
              for (let i = from, src = 0, dst = into; i < until; i++) {
                if (sizes[i] > 8184) throw new Error('A frame of its sound is bigger than a frame can be')
                out.set(adtsHeader(aac, sizes[i]), dst)
                out.set(got.subarray(src, src + sizes[i]), dst + 7)
                src += sizes[i]
                dst += sizes[i] + 7
              }
            }),
          )
          for (; k < end; k++) to += sizes[k] + 7
          if (reads.length >= 64) await Promise.all(reads.splice(0))
        }
        await Promise.all(reads)
        return out.buffer
      },
    }
  }
  return null
}

// --- wav: plain samples, any run of which is a wav once it has a header ---

async function wave(file: Blob): Promise<Framed | null> {
  let format: { tag: number; channels: number; rate: number; block: number; bits: number } | null = null
  for (let at = 12, k = 0; at + 8 <= file.size && k < 64; k++) {
    const head = await read(file, at, at + 8 + 40)
    if (head.length < 8) return null
    const d = view(head)
    const size = d.getUint32(4, true)
    const id = text(head, 0)
    if (id === 'fmt ' && head.length >= 24) {
      let tag = d.getUint16(8, true)
      // The long form says what it really is further on.
      if (tag === 0xfffe && head.length >= 34) tag = d.getUint16(32, true)
      format = { tag, channels: d.getUint16(10, true), rate: d.getUint32(12, true), block: d.getUint16(20, true), bits: d.getUint16(22, true) }
    } else if (id === 'data') {
      // Whole numbers or fractions, as they are: nothing packed.
      if (!format || (format.tag !== 1 && format.tag !== 3) || !format.block || !format.rate || !format.channels) return null
      const f = format
      const start = at + 8
      // A recorder that was stopped short leaves no size, or a wrong one: it runs to the end.
      const length = !size || size === 0xffffffff || start + size > file.size ? file.size - start : size
      const header = (bytes: number) => {
        const h = new DataView(new ArrayBuffer(44))
        const put = (to: number, s: string) => [...s].forEach((c, i) => h.setUint8(to + i, c.charCodeAt(0)))
        put(0, 'RIFF')
        h.setUint32(4, 36 + bytes, true)
        put(8, 'WAVE')
        put(12, 'fmt ')
        h.setUint32(16, 16, true)
        h.setUint16(20, f.tag, true)
        h.setUint16(22, f.channels, true)
        h.setUint32(24, f.rate, true)
        h.setUint32(28, f.rate * f.block, true)
        h.setUint16(32, f.block, true)
        h.setUint16(34, f.bits, true)
        put(36, 'data')
        h.setUint32(40, bytes, true)
        return h.buffer
      }
      return {
        frames: Math.floor(length / f.block),
        frame: 1 / f.rate,
        // Nothing is built on what came before, but bringing it to another rate is: a moment's run-in.
        lead: Math.round(f.rate * 0.05),
        bytes: (a, z) => new Blob([header((z - a) * f.block), file.slice(start + a * f.block, start + z * f.block)]).arrayBuffer(),
      }
    }
    at += 8 + size + (size & 1)
  }
  return null
}

// --- mp3: frames one after another, each saying how long it is ---

const MP3_KBPS = [
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
]
const MP3_RATES = [
  [11025, 12000, 8000],
  null,
  [22050, 24000, 16000],
  [44100, 48000, 32000],
]

/** What an mp3 frame's first four bytes say of it, or null when they aren't the start of one. */
export function mp3Frame(b0: number, b1: number, b2: number): { version: number; rate: number; samples: number; size: number } | null {
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null
  const version = (b1 >> 3) & 3
  const rates = MP3_RATES[version]
  // Layer III only (the "3" of mp3).
  if (!rates || ((b1 >> 1) & 3) !== 1) return null
  const kbps = MP3_KBPS[version === 3 ? 0 : 1][b2 >> 4]
  const rate = rates[(b2 >> 2) & 3]
  if (!kbps || !rate) return null
  const samples = version === 3 ? 1152 : 576
  return { version, rate, samples, size: Math.floor(((samples / 8) * kbps * 1000) / rate) + ((b2 >> 1) & 1) }
}

async function mp3(file: Blob): Promise<Framed | null> {
  const head = await read(file, 0, 10)
  // Its tags come first, and say how long they are.
  let at = text(head, 0, 3) === 'ID3' ? 10 + ((head[6] & 0x7f) << 21) + ((head[7] & 0x7f) << 14) + ((head[8] & 0x7f) << 7) + (head[9] & 0x7f) + (head[5] & 0x10 ? 10 : 0) : 0
  const offsets: number[] = []
  let first: NonNullable<ReturnType<typeof mp3Frame>> | null = null
  let lost = 0
  let win = new Uint8Array(0)
  let winAt = 0
  const WINDOW = 4 * 2 ** 20
  while (at + 4 <= file.size) {
    if (at < winAt || at + 4 > winAt + win.length) {
      win = await read(file, at, at + WINDOW)
      winAt = at
      if (win.length < 4) break
    }
    const k = at - winAt
    const f = mp3Frame(win[k], win[k + 1], win[k + 2])
    // Every frame of a file is of one kind: anything else is a tag, or chance.
    if (!f || (first && (f.version !== first.version || f.rate !== first.rate))) {
      // A file that's mostly not frames isn't an mp3.
      if (++lost > 2 ** 20 && offsets.length < 100) return null
      at++
      continue
    }
    if (!first) {
      // The first is believed only when another follows where it says one does.
      const next = await read(file, at + f.size, at + f.size + 3)
      const then = next.length === 3 ? mp3Frame(next[0], next[1], next[2]) : null
      if (!then || then.version !== f.version || then.rate !== f.rate) {
        at++
        continue
      }
      first = f
      // A first frame that only describes the file (its length, how it was made) has no sound.
      const side = f.version === 3 ? ((win[k + 3] >> 6) === 3 ? 17 : 32) : (win[k + 3] >> 6) === 3 ? 9 : 17
      const tag = k + 4 + side + 4 <= win.length ? text(win, k + 4 + side) : ''
      if (tag === 'Xing' || tag === 'Info') {
        at += f.size
        continue
      }
    }
    if (at + f.size > file.size) break
    offsets.push(at)
    at += f.size
  }
  if (!first || offsets.length < 2) return null
  const end = at > file.size ? file.size : at
  offsets.push(end)
  return {
    frames: offsets.length - 1,
    frame: first.samples / first.rate,
    // A frame may keep part of itself in the ones before it, a good way back.
    lead: 10,
    bytes: (a, z) => file.slice(offsets[a], offsets[z]).arrayBuffer(),
  }
}
