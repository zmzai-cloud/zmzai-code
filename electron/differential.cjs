const { gunzipSync } = require("node:zlib");
const { lstat, open } = require("node:fs/promises");
const { constants } = require("node:fs");

const MAX_MAP = 2 * 1024 * 1024;
function parseMap(data, bytes) {
  if (data.length > MAX_MAP) throw Error("索引过大");
  const map = JSON.parse(gunzipSync(data, { maxOutputLength: MAX_MAP * 4 }));
  const file = map.files?.[0];
  if (map.version !== "2" || map.files.length !== 1 || file?.offset !== 0 ||
      !Array.isArray(file.sizes) || !Array.isArray(file.checksums) ||
      file.sizes.length !== file.checksums.length || file.sizes.length > 100000) throw Error("索引格式无效");
  let offset = 0;
  const blocks = file.sizes.map((size, i) => {
    const hash = file.checksums[i];
    if (!Number.isSafeInteger(size) || size < 1 || size > 1048576 ||
        typeof hash !== "string" || !/^[a-zA-Z0-9+/]{24}$/.test(hash)) throw Error("分块无效");
    const block = { offset, size, key: hash + ":" + size };
    offset += size;
    return block;
  });
  if (offset !== bytes) throw Error("索引长度不符");
  return blocks;
}

// 合并相邻的缺失区间，减少小请求。重建后仍须通过原有整包 SHA-512 校验。
function plan(oldBlocks, blocks, total) {
  const source = new Map(oldBlocks.map(b => [b.key, b.offset]));
  const ranges = [];
  for (const b of blocks) {
    if (source.has(b.key)) continue;
    const last = ranges.at(-1);
    if (last && b.offset - last.end <= 524288) last.end = b.offset + b.size;
    else ranges.push({ start: b.offset, end: b.offset + b.size });
  }
  if (ranges.length > 32 || ranges.reduce((n, r) => n + r.end - r.start, 0) > total * 0.75)
    throw Error("使用完整下载");
  const parts = [];
  let i = 0;
  for (const b of blocks) {
    if (ranges[i]?.start === b.offset) {
      const r = ranges[i++];
      parts.push({ start: r.start, size: r.end - r.start, remote: true });
    } else if (!i || b.offset >= ranges[i - 1].end) {
      const start = source.get(b.key);
      const prev = parts.at(-1);
      if (prev && !prev.remote && prev.start + prev.size === start) prev.size += b.size;
      else parts.push({ start, size: b.size, remote: false });
    }
  }
  return parts;
}

async function readMap(url, request) {
  const res = await request(url + ".blockmap", {});
  if (res.status !== 200 || !res.body) throw Error("无分块索引");
  let n = 0;
  const chunks = [];
  for await (const chunk of res.body) {
    n += chunk.length;
    if (n > MAX_MAP) throw Error("索引超限");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function reconstruct({ base, baseURL, url, total, output, request, signal, progress }) {
  const info = await lstat(base);
  if (!info.isFile() || !info.size) throw Error("本地安装包不可用");
  const old = parseMap(await readMap(baseURL, request), info.size);
  const next = parseMap(await readMap(url, request), total);
  const parts = plan(old, next, total);
  const src = await open(base, constants.O_RDONLY | constants.O_NOFOLLOW);
  let dest, done = 0;
  try {
    dest = await open(output, "wx", 0o600);
    const buffer = Buffer.alloc(512 * 1024);
    for (const { start, size, remote } of parts) {
      signal.throwIfAborted();
      if (remote) {
        const range = start + "-" + (start + size - 1);
        const res = await request(url, { Range: "bytes=" + range });
        if (res.status !== 206 || res.headers.get("content-range") !== "bytes " + range + "/" + total) {
          await res.body?.cancel();
          throw Error("分段响应无效");
        }
        let count = 0;
        for await (const chunk of res.body) {
          signal.throwIfAborted();
          count += chunk.length;
          if (count > size) throw Error("分段过长");
          await dest.writeFile(chunk);
        }
        if (count !== size) throw Error("分段不完整");
      } else {
        for (let n = 0; n < size;) {
          signal.throwIfAborted();
          const { bytesRead } = await src.read(buffer, 0, Math.min(size - n, buffer.length), start + n);
          if (!bytesRead) throw Error("缓存不完整");
          await dest.writeFile(buffer.subarray(0, bytesRead));
          n += bytesRead;
        }
      }
      done += size;
      progress(done);
    }
    if (done !== total) throw Error("分块合并失败");
  } finally {
    await Promise.all([src.close(), dest?.close()]);
  }
}
module.exports = { parseMap, reconstruct };
