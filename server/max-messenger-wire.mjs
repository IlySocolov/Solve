import { decode, encode, ExtensionCodec } from '@msgpack/msgpack';

export const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const HEADER_BYTES = 10;
const MAX_DEPTH = 100;
const extensionCodec = new ExtensionCodec();

extensionCodec.register({
  type: 1,
  encode(value) {
    if (typeof value !== 'bigint') return null;
    if (value < -(1n << 63n) || value > (1n << 64n) - 1n) throw new RangeError('MAX integer out of range');
    return encode(value, { useBigInt64: true });
  },
  decode(bytes) {
    const value = decode(bytes, { useBigInt64: true });
    if (typeof value !== 'number' && typeof value !== 'bigint') throw new TypeError('Invalid MAX integer');
    return value;
  },
});

function exactValues(value, depth = 0) {
  if (depth > MAX_DEPTH) throw new RangeError('MAX nesting limit');
  if (typeof value === 'bigint') {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : value.toString();
  }
  if (Array.isArray(value)) return value.map((entry) => exactValues(entry, depth + 1));
  if (value && typeof value === 'object' && !(value instanceof Uint8Array)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, exactValues(entry, depth + 1)]));
  }
  return value;
}

function unpackLz4(input, capacity) {
  if (capacity > MAX_FRAME_BYTES) throw new RangeError('MAX decoded size limit');
  const output = Buffer.alloc(capacity);
  let from = 0;
  let to = 0;

  function byte() {
    if (from >= input.length) throw new RangeError('Truncated MAX LZ4 block');
    return input[from++];
  }

  function length(initial) {
    let size = initial;
    if (initial === 15) {
      let next;
      do {
        next = byte();
        size += next;
      } while (next === 255);
    }
    return size;
  }

  while (from < input.length) {
    const token = byte();
    const literals = length(token >>> 4);
    if (from + literals > input.length || to + literals > capacity) throw new RangeError('Invalid MAX LZ4 literals');
    input.copy(output, to, from, from + literals);
    from += literals;
    to += literals;
    if (from === input.length) break;

    const offset = byte() | (byte() << 8);
    const matches = length(token & 15) + 4;
    if (!offset || offset > to || to + matches > capacity) throw new RangeError('Invalid MAX LZ4 match');
    for (let index = 0; index < matches; index++) {
      output.writeUInt8(output.readUInt8(to - offset), to);
      to++;
    }
  }

  return output.subarray(0, to);
}

export function encodeMaxFrame({ cmd, seq, opcode, payload }) {
  if (!Number.isInteger(seq) || seq < 0 || seq > 32767) throw new RangeError('MAX sequence out of range');
  const body = payload == null ? Buffer.alloc(0) : Buffer.from(encode(payload, {
    extensionCodec,
    ignoreUndefined: true,
    maxDepth: MAX_DEPTH,
  }));
  if (body.length > MAX_FRAME_BYTES) throw new RangeError('MAX encoded size limit');
  const raw = Buffer.alloc(HEADER_BYTES + body.length);
  raw[0] = HEADER_BYTES;
  raw[1] = cmd;
  raw.writeInt16BE(seq, 2);
  raw.writeInt16BE(opcode, 4);
  raw.writeUIntBE(body.length, 7, 3);
  body.copy(raw, HEADER_BYTES);
  return raw;
}

export function decodeMaxFrame(raw, binary = true) {
  if (raw.length > MAX_FRAME_BYTES + HEADER_BYTES) throw new RangeError('MAX frame too large');
  if (!binary) {
    return JSON.parse(String(raw), (_key, value, context) => {
      if (typeof value !== 'number' || Number.isSafeInteger(value) || !/^-?\d+$/.test(context.source)) return value;
      return context.source;
    });
  }

  if (raw.length < HEADER_BYTES || raw[0] !== HEADER_BYTES) throw new RangeError('Invalid MAX frame');
  const size = raw.readUIntBE(7, 3);
  if (size > MAX_FRAME_BYTES || raw.length !== size + HEADER_BYTES) throw new RangeError('Invalid MAX frame length');
  const encoded = raw.subarray(HEADER_BYTES);
  const body = raw[6] ? unpackLz4(encoded, size * raw[6]) : encoded;
  const payload = size ? decode(body, {
    extensionCodec,
    useBigInt64: true,
    maxStrLength: MAX_FRAME_BYTES,
    maxBinLength: MAX_FRAME_BYTES,
    maxArrayLength: 100000,
    maxMapLength: 100000,
    maxExtLength: MAX_FRAME_BYTES,
    mapKeyConverter(key) {
      if (typeof key === 'string' || typeof key === 'number' || typeof key === 'bigint') return String(key);
      throw new TypeError('Invalid MAX map key');
    },
  }) : {};
  return { cmd: raw[1], seq: raw.readInt16BE(2), opcode: raw.readInt16BE(4), payload: exactValues(payload) };
}
