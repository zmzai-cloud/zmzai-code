import { randomUUID } from 'node:crypto';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const dataField = Buffer.from('data:');

// Only count bytes and field boundaries; never retain event text, even across chunks.
function firstDataEvent() {
  let column = 0, matching = true, hasData = false, cr = false;
  return chunk => {
    for (const byte of chunk) {
      if (cr && byte === 10) { cr = false; continue; }
      cr = byte === 13;
      if (cr || byte === 10) {
        if (column === 0 && hasData) return true;
        if (matching && column > dataField.length) hasData = true;
        column = 0; matching = true;
      } else {
        if (column < dataField.length && byte !== dataField[column]) matching = false;
        column++;
      }
    }
    return false;
  };
}

export function bodyStats(body, payload) {
  let imageCount = 0, imageBytes = 0;
  if (Array.isArray(payload?.messages)) for (const message of payload.messages) {
    if (!Array.isArray(message?.content)) continue;
    for (const part of message.content) {
      if (part?.type !== 'image_url') continue;
      imageCount++;
      // UTF-8 size of compact JSON image blocks, including URLs/base64, not decoded pixels.
      imageBytes += Buffer.byteLength(JSON.stringify(part));
    }
  }
  return { bodyBytes: Buffer.byteLength(body), imageCount, imageBytes };
}

// One instance per incoming chat. Reader calls and the final model use separate IDs and clocks.
export function createDiagnostics() {
  const initial = () => ({
    requestId: randomUUID(), model: null, bodyBytes: 0, imageCount: 0, imageBytes: 0,
    phase: 'preparing', status: null, errorPhase: null,
    // fetch exposes response headers, not when the peer received the upload.
    uploadMs: null, headersMs: null, firstEventMs: null, totalMs: null,
  });
  let state = initial(), start = performance.now(), event;
  const elapsed = () => Math.round(performance.now() - start);
  return {
    snapshot: () => ({ ...state }),
    prepare(model, stats) {
      if (state.phase !== 'preparing') state = initial();
      state.model = model;
      state.bodyBytes = stats.bodyBytes;
      state.imageCount = stats.imageCount;
      state.imageBytes = stats.imageBytes;
      event = null;
    },
    send() {
      state.phase = 'waiting';
      start = performance.now();
      return state.requestId;
    },
    headers(response) {
      const echoed = response.headers.get('x-request-id');
      if (uuid.test(echoed)) state.requestId = echoed;
      state.headersMs = elapsed();
      state.status = response.status;
      if (response.ok) {
        state.phase = 'streaming';
        event = /^text\/event-stream\b/i.test(response.headers.get('content-type')) ? firstDataEvent() : null;
      }
      return state.requestId;
    },
    chunk(chunk) {
      if (state.phase === 'streaming' && state.firstEventMs === null && chunk.length && (!event || event(chunk))) {
        state.firstEventMs = elapsed();
      }
    },
    finish(phase, status = state.status) {
      if (state.totalMs !== null) return;
      state.totalMs = elapsed();
      state.status = status;
      if (phase !== 'done') state.errorPhase = state.phase;
      state.phase = phase;
    },
  };
}
