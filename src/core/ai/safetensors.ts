/**
 * Client-side binary .safetensors parser & serializer.
 * Implements the SafeTensors binary specification:
 * - Bytes [0..8): Little-endian uint64 JSON header byte length (N)
 * - Bytes [8..8+N): UTF-8 JSON header mapping tensor names -> { dtype, shape, data_offsets } + optional __metadata__
 * - Bytes [8+N..EOF): Raw little-endian tensor byte buffers
 */

export type SafetensorsDtype = 'F32' | 'F16' | 'BF16' | 'I8' | 'U8' | 'I16' | 'I32' | 'F64';

export interface SafetensorsTensorHeader {
  dtype: SafetensorsDtype;
  shape: number[];
  data_offsets: [number, number];
}

export interface ParsedTensor {
  name: string;
  dtype: SafetensorsDtype;
  shape: number[];
  elementCount: number;
  byteLength: number;
  /** Weights decoded to Float32Array for fast forward-pass execution */
  data: Float32Array;
}

export interface ParsedSafetensorsFile {
  filename: string;
  byteSize: number;
  headerByteLength: number;
  metadata: Record<string, string>;
  tensors: Map<string, ParsedTensor>;
  tensorShapes: Record<string, { dtype: SafetensorsDtype; shape: number[] }>;
  totalParameters: number;
}

export class SafetensorsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SafetensorsError';
  }
}

const DTYPE_BYTE_WIDTH: Record<SafetensorsDtype, number> = {
  F32: 4,
  F16: 2,
  BF16: 2,
  I8: 1,
  U8: 1,
  I16: 2,
  I32: 4,
  F64: 8,
};

const MAX_HEADER_BYTES = 32 * 1024 * 1024; // 32 MB safety ceiling for JSON metadata

/**
 * IEEE 754 binary16 (half-precision) -> float32 exact bit conversion.
 */
export function float16ToFloat32(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exp = (bits >> 10) & 0x1f;
  const frac = bits & 0x03ff;

  if (exp === 0) {
    if (frac === 0) {
      return sign === -1 ? -0 : 0;
    }
    // Subnormal half-float: (-1)^s * 2^-14 * (frac / 1024)
    return sign * Math.pow(2, -14) * (frac / 1024);
  }

  if (exp === 0x1f) {
    return frac === 0 ? sign * Number.POSITIVE_INFINITY : Number.NaN;
  }

  return sign * Math.pow(2, exp - 15) * (1 + frac / 1024);
}

/**
 * Float32 -> IEEE 754 binary16 (half-precision) uint16 bit conversion (for serializer & tests).
 */
const f32ScratchBuf = new ArrayBuffer(4);
const f32ScratchView = new DataView(f32ScratchBuf);

export function float32ToFloat16Bits(value: number): number {
  f32ScratchView.setFloat32(0, value, true);
  const bits = f32ScratchView.getUint32(0, true);
  const sign = (bits >>> 16) & 0x8000;
  const exp = ((bits >>> 23) & 0xff) - 127 + 15;
  const mantissa = bits & 0x007fffff;

  if (exp <= 0) {
    if (exp < -10) return sign;
    const m = (mantissa | 0x00800000) >>> (1 - exp);
    return sign | ((m + 0x00001000) >>> 13);
  }
  if (exp >= 0x1f) {
    if (((bits >>> 23) & 0xff) === 0xff && mantissa !== 0) {
      return sign | 0x7e00; // NaN
    }
    return sign | 0x7c00; // +/- Infinity
  }
  return sign | (exp << 10) | ((mantissa + 0x00001000) >>> 13);
}

/**
 * BF16 (bfloat16) uint16 -> float32 conversion.
 */
function bfloat16ToFloat32(bits: number): number {
  f32ScratchView.setUint32(0, (bits & 0xffff) << 16, true);
  return f32ScratchView.getFloat32(0, true);
}

function computeElementCount(name: string, shape: unknown): number {
  if (!Array.isArray(shape)) {
    throw new SafetensorsError(`Tensor "${name}" has invalid shape (expected integer array).`);
  }
  let count = 1;
  for (let i = 0; i < shape.length; i++) {
    const dim = shape[i];
    if (typeof dim !== 'number' || !Number.isInteger(dim) || dim < 0) {
      throw new SafetensorsError(
        `Tensor "${name}" has invalid dimension ${String(dim)} at axis ${i}.`,
      );
    }
    count *= dim;
  }
  return count;
}

function decodeTensorWeights(
  name: string,
  dtype: SafetensorsDtype,
  rawBytes: Uint8Array,
  elementCount: number,
  metadata: Record<string, string>,
): Float32Array {
  const out = new Float32Array(elementCount);
  const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);

  switch (dtype) {
    case 'F32': {
      for (let i = 0; i < elementCount; i++) {
        out[i] = view.getFloat32(i * 4, true);
      }
      break;
    }

    case 'F16': {
      for (let i = 0; i < elementCount; i++) {
        out[i] = float16ToFloat32(view.getUint16(i * 2, true));
      }
      break;
    }

    case 'BF16': {
      for (let i = 0; i < elementCount; i++) {
        out[i] = bfloat16ToFloat32(view.getUint16(i * 2, true));
      }
      break;
    }

    case 'I8': {
      // Optional quantization scale from __metadata__ (e.g., "<tensorName>.scale" or "quant_scale")
      const rawScale = metadata[`${name}.scale`] ?? metadata[`scale:${name}`] ?? metadata.quant_scale;
      const parsedScale = rawScale !== undefined ? Number(rawScale) : 1.0;
      const scale = Number.isFinite(parsedScale) && parsedScale !== 0 ? parsedScale : 1.0;
      for (let i = 0; i < elementCount; i++) {
        out[i] = view.getInt8(i) * scale;
      }
      break;
    }

    case 'U8': {
      for (let i = 0; i < elementCount; i++) {
        out[i] = view.getUint8(i);
      }
      break;
    }

    case 'I16': {
      for (let i = 0; i < elementCount; i++) {
        out[i] = view.getInt16(i * 2, true);
      }
      break;
    }

    case 'I32': {
      for (let i = 0; i < elementCount; i++) {
        out[i] = view.getInt32(i * 4, true);
      }
      break;
    }

    case 'F64': {
      for (let i = 0; i < elementCount; i++) {
        out[i] = view.getFloat64(i * 8, true);
      }
      break;
    }
  }

  for (let i = 0; i < elementCount; i++) {
    if (!Number.isFinite(out[i])) {
      throw new SafetensorsError(
        `Tensor "${name}" contains non-finite weight (${String(out[i])}) at flat index ${i}.`,
      );
    }
  }

  return out;
}

/**
 * Parse a .safetensors binary buffer completely client-side in TypeScript.
 */
export function parseSafetensors(
  input: ArrayBuffer | Uint8Array,
  filename = 'model.safetensors',
): ParsedSafetensorsFile {
  const bytes =
    input instanceof Uint8Array
      ? input
      : new Uint8Array(input);

  if (bytes.byteLength < 16) {
    throw new SafetensorsError(
      `File "${filename}" is too small (${bytes.byteLength} bytes) to be a valid .safetensors file.`,
    );
  }

  const headerLenView = new DataView(bytes.buffer, bytes.byteOffset, 8);
  const low32 = headerLenView.getUint32(0, true);
  const high32 = headerLenView.getUint32(4, true);
  const headerByteLength = high32 * 4294967296 + low32;

  if (!Number.isSafeInteger(headerByteLength) || headerByteLength <= 0) {
    throw new SafetensorsError(`Invalid .safetensors header byte length (${headerByteLength}).`);
  }
  if (headerByteLength > MAX_HEADER_BYTES) {
    throw new SafetensorsError(
      `Header length (${headerByteLength.toLocaleString()} bytes) exceeds 32 MB limit. Verify "${filename}" is a valid .safetensors file.`,
    );
  }
  const dataStart = 8 + headerByteLength;
  if (dataStart > bytes.byteLength) {
    throw new SafetensorsError(
      `Truncated .safetensors file "${filename}": header claims ${headerByteLength} bytes, but file is only ${bytes.byteLength} bytes.`,
    );
  }

  let headerJsonText: string;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    headerJsonText = decoder.decode(bytes.subarray(8, dataStart));
  } catch {
    throw new SafetensorsError(
      `Invalid UTF-8 in .safetensors JSON header of "${filename}". Make sure you uploaded a .safetensors file (not .pt or .pkl).`,
    );
  }

  let rawHeader: unknown;
  try {
    rawHeader = JSON.parse(headerJsonText);
  } catch {
    throw new SafetensorsError(
      `Malformed JSON header in "${filename}". File is not a valid SafeTensors archive.`,
    );
  }

  if (!rawHeader || typeof rawHeader !== 'object' || Array.isArray(rawHeader)) {
    throw new SafetensorsError(`SafeTensors header in "${filename}" must be a JSON object.`);
  }

  const headerObj = rawHeader as Record<string, unknown>;
  const metadata: Record<string, string> = {};

  if ('__metadata__' in headerObj && headerObj.__metadata__ !== undefined) {
    const rawMeta = headerObj.__metadata__;
    if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
      throw new SafetensorsError(`"__metadata__" in "${filename}" must be a string-to-string object.`);
    }
    for (const [k, v] of Object.entries(rawMeta as Record<string, unknown>)) {
      metadata[k] = String(v);
    }
  }

  const dataSection = bytes.subarray(dataStart);
  const tensors = new Map<string, ParsedTensor>();
  const tensorShapes: Record<string, { dtype: SafetensorsDtype; shape: number[] }> = {};
  let totalParameters = 0;

  for (const [name, entry] of Object.entries(headerObj)) {
    if (name === '__metadata__') continue;

    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new SafetensorsError(`Invalid descriptor for tensor "${name}" in "${filename}".`);
    }

    const desc = entry as Partial<SafetensorsTensorHeader>;
    const dtype = desc.dtype as SafetensorsDtype;
    if (!dtype || !(dtype in DTYPE_BYTE_WIDTH)) {
      throw new SafetensorsError(
        `Unsupported dtype "${String(desc.dtype)}" on tensor "${name}". Supported dtypes: F32, F16, BF16, I8.`,
      );
    }

    const elementCount = computeElementCount(name, desc.shape);
    const shape = (desc.shape as number[]).slice();

    if (
      !Array.isArray(desc.data_offsets) ||
      desc.data_offsets.length !== 2 ||
      typeof desc.data_offsets[0] !== 'number' ||
      typeof desc.data_offsets[1] !== 'number'
    ) {
      throw new SafetensorsError(`Tensor "${name}" has invalid data_offsets.`);
    }

    const [beginOffset, endOffset] = desc.data_offsets;
    if (
      !Number.isInteger(beginOffset) ||
      !Number.isInteger(endOffset) ||
      beginOffset < 0 ||
      endOffset < beginOffset ||
      endOffset > dataSection.byteLength
    ) {
      throw new SafetensorsError(
        `Tensor "${name}" data_offsets [${beginOffset}, ${endOffset}] are out of bounds for data buffer (${dataSection.byteLength} bytes).`,
      );
    }

    const expectedBytes = elementCount * DTYPE_BYTE_WIDTH[dtype];
    const actualBytes = endOffset - beginOffset;
    if (actualBytes !== expectedBytes) {
      throw new SafetensorsError(
        `Tensor "${name}" (${dtype}, shape [${shape.join(', ')}]) expects ${expectedBytes} bytes, but data_offsets span ${actualBytes} bytes.`,
      );
    }

    const rawSlice = dataSection.subarray(beginOffset, endOffset);
    const decoded = decodeTensorWeights(name, dtype, rawSlice, elementCount, metadata);

    tensors.set(name, {
      name,
      dtype,
      shape,
      elementCount,
      byteLength: actualBytes,
      data: decoded,
    });
    tensorShapes[name] = { dtype, shape };
    totalParameters += elementCount;
  }

  if (tensors.size === 0) {
    throw new SafetensorsError(`SafeTensors file "${filename}" contains zero tensors.`);
  }

  return {
    filename,
    byteSize: bytes.byteLength,
    headerByteLength,
    metadata,
    tensors,
    tensorShapes,
    totalParameters,
  };
}

export interface TensorToSerialize {
  name: string;
  dtype?: 'F32' | 'F16' | 'I8';
  shape: number[];
  data: Float32Array | Int8Array | readonly number[];
}

/**
 * Serialize tensors + optional metadata into a spec-compliant .safetensors Uint8Array.
 * Pads JSON header to 8-byte alignment per SafeTensors convention.
 */
export function serializeSafetensors(
  tensors: readonly TensorToSerialize[],
  metadata?: Record<string, string>,
): Uint8Array {
  const headerMap: Record<string, unknown> = {};
  if (metadata && Object.keys(metadata).length > 0) {
    headerMap.__metadata__ = { ...metadata };
  }

  const encodedBuffers: Uint8Array[] = [];
  let offset = 0;

  for (const t of tensors) {
    const dtype = t.dtype ?? 'F32';
    const expectedCount = computeElementCount(t.name, t.shape);
    if (t.data.length !== expectedCount) {
      throw new SafetensorsError(
        `Cannot serialize tensor "${t.name}": shape [${t.shape.join(', ')}] expects ${expectedCount} elements, got ${t.data.length}.`,
      );
    }

    let buf: Uint8Array;
    if (dtype === 'F32') {
      buf = new Uint8Array(expectedCount * 4);
      const dv = new DataView(buf.buffer);
      for (let i = 0; i < expectedCount; i++) {
        dv.setFloat32(i * 4, t.data[i], true);
      }
    } else if (dtype === 'F16') {
      buf = new Uint8Array(expectedCount * 2);
      const dv = new DataView(buf.buffer);
      for (let i = 0; i < expectedCount; i++) {
        dv.setUint16(i * 2, float32ToFloat16Bits(t.data[i]), true);
      }
    } else {
      buf = new Uint8Array(expectedCount);
      const dv = new DataView(buf.buffer);
      for (let i = 0; i < expectedCount; i++) {
        const clamped = Math.max(-128, Math.min(127, Math.round(t.data[i])));
        dv.setInt8(i, clamped);
      }
    }

    const nextOffset = offset + buf.byteLength;
    headerMap[t.name] = {
      dtype,
      shape: t.shape.slice(),
      data_offsets: [offset, nextOffset],
    };
    encodedBuffers.push(buf);
    offset = nextOffset;
  }

  const jsonRaw = new TextEncoder().encode(JSON.stringify(headerMap));
  // Pad header with ASCII spaces (0x20) to an 8-byte boundary per SafeTensors spec
  const padBytes = (8 - (jsonRaw.byteLength % 8)) % 8;
  const headerLen = jsonRaw.byteLength + padBytes;

  const out = new Uint8Array(8 + headerLen + offset);
  const prefixView = new DataView(out.buffer, 0, 8);
  prefixView.setUint32(0, headerLen >>> 0, true);
  prefixView.setUint32(4, Math.floor(headerLen / 4294967296) >>> 0, true);

  out.set(jsonRaw, 8);
  for (let p = 0; p < padBytes; p++) {
    out[8 + jsonRaw.byteLength + p] = 0x20; // ' '
  }

  let cursor = 8 + headerLen;
  for (const chunk of encodedBuffers) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  return out;
}
