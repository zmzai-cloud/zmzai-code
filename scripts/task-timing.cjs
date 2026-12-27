// Embedded in the browser via toString(). Only read the selected session's
// durable turn events. The gateway's latest request may belong to another tab.
function taskTiming(events) {
  // DSH stores compact delta runs with a base timestamp and inter-token gaps.
  // Match dsh-llm/assistant-stream without unpacking text or tool arguments.
  function firstToken(stream) {
    for (const record of stream ?? []) {
      if (record.type === 'chunk') {
        const chunk = record.chunk;
        if ((chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') && chunk.text) return record.time;
        if (chunk.type === 'tool-call-delta' && (chunk.name !== undefined || chunk.argumentsDelta)) return record.time;
        continue;
      }
      if (record.type === 'tool-call-chunks' && record.name !== undefined) return record.time0;
      const fragments = record.type === 'tool-call-chunks' ? record.args : record.texts;
      let time = record.time0;
      for (let index = 0; index < fragments?.length; index++) {
        if (index > 0) time += record.dt[index - 1];
        if (fragments[index] !== '') return time;
      }
    }
    return null;
  }

  const elapsed = (start, end) =>
    Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
  const start = events.find(event => event.type === 'turn/start');
  const end = events.find(event => event.type === 'turn/end');
  const turn = start?.data?.turn;
  // A paged history can begin halfway through a turn. Missing metrics are
  // unknown, whereas a complete turn can have zero calls or zero retries.
  if (turn === undefined || end?.data?.turn !== turn) {
    return { durationMs: null, modelMs: null, firstTokenMs: null, steps: null, retries: null, toolMs: null, toolCalls: null };
  }

  let steps = 0, retries = 0, toolCalls = 0;
  let firstTokenMs = null, modelMs = 0, measuredSteps = 0, toolMs = 0;
  const pending = new Map();
  let currentStep;
  for (const { type, time, data } of events) {
    if (data?.turn !== turn) continue;
    switch (type) {
      case 'step/start':
        currentStep = { step: data.step, time };
        break;
      case 'assistant/attempt':
      case 'assistant/message': {
        if (!currentStep || data.step !== currentStep.step) break;
        if (steps === 0 && firstTokenMs === null) {
          firstTokenMs = elapsed(currentStep.time, firstToken(data.stream));
        }
        if (type === 'assistant/message') {
          const duration = elapsed(currentStep.time, time);
          if (duration !== null) {
            modelMs += duration;
            measuredSteps++;
          }
          currentStep = undefined;
        }
        break;
      }
      case 'step/end':
        steps++;
        currentStep = undefined;
        break;
      case 'llm/retry-started':
        // A scheduled llm/retry can be cancelled during backoff.
        retries++;
        break;
      case 'tool/call':
        toolCalls++;
        pending.set(data.callId, time);
        break;
      case 'tool/result': {
        const id = data.message?.source?.callId;
        const duration = elapsed(pending.get(id), time);
        // Match DSH's cumulative tool time, including overlapping calls.
        if (duration === null) toolMs = null;
        else if (toolMs !== null) toolMs += duration;
        pending.delete(id);
        break;
      }
    }
  }
  return {
    durationMs: elapsed(start.time, end.time),
    modelMs: steps && measuredSteps === steps ? modelMs : null,
    firstTokenMs, steps, retries,
    toolMs: toolCalls && !pending.size ? toolMs : null,
    toolCalls,
  };
}

module.exports = { taskTiming };
