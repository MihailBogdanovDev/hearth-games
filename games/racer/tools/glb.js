// @ts-check
// Minimal GLB 2.0 reader/writer (own copy of the football helper; docs/29 §9). Plain buffer surgery, no dependencies.

/** @param {Buffer} buf @returns {{ json: any, bin: Buffer }} */
export function parseGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67 || buf.readUInt32LE(4) !== 2) throw new Error("not a GLB 2.0 file");
  const jl = buf.readUInt32LE(12), json = JSON.parse(buf.subarray(20, 20 + jl).toString("utf8"));
  const bl = 28 + jl <= buf.length ? buf.readUInt32LE(20 + jl) : 0;
  return { json, bin: buf.subarray(28 + jl, 28 + jl + bl) };
}

/** @param {any} json @param {Buffer} bin */
export function writeGlb(json, bin) {
  const pad = (/** @type {Buffer} */ b, /** @type {number} */ fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const j = pad(Buffer.from(JSON.stringify(json), "utf8"), 0x20), b = pad(bin, 0);
  const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8);
  jh.writeUInt32LE(j.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  bh.writeUInt32LE(b.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, jh, j, bh, b]);
}

/** Triangle count over every mesh primitive instanced by a node (indices/3, else positions/3).
 * @param {any} json */
export function triangleCount(json) {
  let n = 0;
  for (const node of json.nodes || []) {
    if (node.mesh == null) continue;
    for (const p of json.meshes[node.mesh].primitives) {
      const acc = json.accessors[p.indices != null ? p.indices : p.attributes.POSITION];
      n += acc.count / 3;
    }
  }
  return n;
}
