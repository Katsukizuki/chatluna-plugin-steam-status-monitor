import { createHash } from 'node:crypto'

// AstrBot uses Python random.Random(sid + '-' + day).choice(abilities).
// Reproduce the version-2 string seed, MT19937 init_by_array and getrandbits
// rejection sampling so the daily result survives a host migration.
export function dailyPower(sid: string, day: string, choices: string[]) {
  if (!choices.length) return ''
  const seed = Buffer.from(sid+'-'+day)
  const bytes = Buffer.concat([seed, createHash('sha512').update(seed).digest()])
  const words: number[] = []
  for (let end = bytes.length; end > 0; end -= 4) words.push(bytes.readUIntBE(Math.max(0, end-4), Math.min(4, end)))
  const state = new Uint32Array(624)
  state[0] = 19650218
  const mix = (n: number, factor: number) => Math.imul(n ^ (n >>> 30), factor)
  for (let i = 1; i < 624; i++) state[i] = mix(state[i-1], 1812433253) + i
  let i = 1
  for (let k = 0; k < 624 + 623; k++) {
    const j = k % words.length
    state[i] = k < 624 ? (state[i] ^ mix(state[i-1], 1664525)) + words[j] + j
      : (state[i] ^ mix(state[i-1], 1566083941)) - i
    if (++i === 624) { state[0] = state[623]; i = 1 }
  }
  state[0] = 0x80000000
  const shift = Math.clz32(choices.length)
  for (let n = 0; ; n = (n+1)%624) {
    const y = (state[n] & 0x80000000) | (state[(n+1)%624] & 0x7fffffff)
    state[n] = state[(n+397)%624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)
    let value = state[n]
    value ^= value >>> 11
    value ^= (value << 7) & 0x9d2c5680
    value ^= (value << 15) & 0xefc60000
    const index = (value ^ (value >>> 18)) >>> shift
    if (index < choices.length) return choices[index]
  }
}
