import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';

import mongoose from 'mongoose';
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST } from '@/app/api/v1/chat/completions/route';
import { BalanceAccountModel, BalanceLedgerModel } from '@/providers/database/mongodb/models/balance';
import { BalanceReservationModel } from '@/providers/database/mongodb/models/reservation';
import { UsageModel } from '@/providers/database/mongodb/models/usage';
import { useMongoReplica } from './mongo-replica';

const upstream = vi.hoisted(() => vi.fn());
vi.mock('@/providers/network/safe-upstream-fetch', () => ({ safeUpstreamFetch: upstream }));
vi.mock('@/providers/auth/session', () => ({ getCurrentUser: async () => ({ id: String(userId), name: 'synth' }) }));
vi.mock('@/providers/database/mongodb/connection', () => ({ connectMongo: async () => {} }));
vi.mock('@/providers/telemetry', () => ({ emitUsageRecorded: vi.fn() }));
vi.mock('@/providers/database/mongodb/models/model-price', () => ({
  reasoningEfforts: ['low', 'high'],
  ModelPriceModel: {
    findOne: ({ model }) => ({
      lean: async () => ({
        model,
        enabled: true,
        maxInputTokens: 1050000,
        maxOutputTokens: 128000,
        allowedReasoningEfforts: ['low', 'high'],
        inputPricePer1kMicros: 7000,
        outputPricePer1kMicros: 35000,
        cacheReadPricePer1kMicros: 350,
        cacheWritePricePer1kMicros: 7000,
      }),
    }),
  },
}));
vi.mock('@/providers/database/mongodb/models/channel', () => ({
  ChannelModel: { find: () => ({ select: () => ({ sort: () => ({ lean: async () => [channel] }) }) }) },
  resolveChannelCosts: () => null,
}));
const userId = new mongoose.Types.ObjectId();
const ids = ['main', 'glm-5.3-flash', 'manual', 'fault'];
const channel = {
  _id: new mongoose.Types.ObjectId(),
  baseUrl: 'https://example.invalid',
  apiKey: 'fixture',
  models: ids.map((name) => ({ public: name, upstream: name })),
  executeMultiplier: 1,
  timeoutMs: 10000,
};
if (process.env.MONGODB_URI !== 'disabled-in-tests' || !process.env.CODE_REV || !process.env.RELAY_REV)
  throw new Error('Run via scripts/billing-check/run.sh');
useMongoReplica();

it('Code dual call dedupe + real local Relay POST, temporary Mongo replica, synthetic model data', async () => {
  const initial = 60000000;
  await BalanceAccountModel.create({ userId, balanceMicros: initial, reservedMicros: 0, welcomeGrantedAt: new Date() });
  const inbound = [],
    outbound = [];
  let origin;
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const payload = JSON.parse(raw);
      if (req.url === '/api/login') {
        res.setHeader('set-cookie', 'muzhi_session=fixture; HttpOnly');
        res.setHeader('content-type', 'application/json');
        return res.end('{}');
      }
      if (req.url === '/model') {
        outbound.push(payload.model);
        const usage =
          payload.model === 'main'
            ? { prompt_tokens: 10, completion_tokens: 2 }
            : payload.model === 'manual'
              ? { prompt_tokens: 17, completion_tokens: 4 }
              : { prompt_tokens: 13, completion_tokens: 5 };
        const content = payload.model === 'main' ? '请先检查命中率。' : '怎样进一步检查命中率？';
        if (payload.stream) {
          res.setHeader('content-type', 'text/event-stream');
          for (const msg of [
            { choices: [{ index: 0, delta: { content }, finish_reason: 'stop' }] },
            { choices: [], usage },
          ])
            res.write('data: ' + JSON.stringify(msg) + '\n\n');
          return res.end('data: [DONE]\n\n');
        }
        res.setHeader('content-type', 'application/json');
        return res.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
            ...(payload.model === 'fault' ? {} : { usage }),
          }),
        );
      }
      if (req.url !== '/api/v1/chat/completions' || req.headers.cookie !== 'muzhi_session=fixture')
        return res.writeHead(403).end();
      const id = req.headers['x-request-id'];
      const item = { requestId: id, model: payload.model, raw };
      inbound.push(item);
      const result = await POST(
        new NextRequest(origin + req.url, {
          method: 'POST',
          body: raw,
          headers: { 'content-type': 'application/json', 'x-request-id': id, cookie: 'muzhi_session=fixture' },
        }),
      );
      item.status = result.status;
      const body = Buffer.from(await result.arrayBuffer());
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(body);
    } catch {
      res.writeHead(500).end('{}');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  upstream.mockImplementation((url, init) =>
    fetch(origin + '/model', {
      method: 'POST',
      body: init.body,
      headers: { 'content-type': 'application/json' },
      signal: init.signal,
      redirect: 'error',
    }),
  );
  try {
    const { stdout } = await promisify(execFile)(process.execPath, ['../code/driver.mjs', origin], { timeout: 18000 });
    const rows = JSON.parse(stdout.trim().split('\n').at(-1));
    expect(rows.map((r) => r.model)).toEqual(['main', 'glm-5.3-flash', 'main', 'main', 'manual', 'main', 'fault']);
    expect(inbound.map((r) => r.requestId)).toEqual(rows.map((r) => r.requestId));
    expect(new Set(inbound.map((r) => r.requestId)).size).toBe(rows.length);
    expect(inbound.map((r) => r.model)).toEqual(rows.map((r) => r.model));
    expect(inbound.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200, 502]);
    expect(outbound).toEqual(rows.map((r) => r.model));
    // Bypass the Code duplicate guard once to exercise Relay's request ID constraint independently.
    const retry = inbound[1];
    const duplicate = await POST(
      new NextRequest(origin + '/api/v1/chat/completions', {
        method: 'POST',
        body: retry.raw,
        headers: {
          'content-type': 'application/json',
          'x-request-id': retry.requestId,
          cookie: 'muzhi_session=fixture',
        },
      }),
    );
    expect(duplicate.status).toBe(409);
    await duplicate.text();
    expect(upstream).toHaveBeenCalledTimes(rows.length);
    expect(await UsageModel.countDocuments()).toBe(rows.length);
    expect(await BalanceLedgerModel.countDocuments()).toBe(6);
    expect(await BalanceReservationModel.countDocuments()).toBe(7);
    expect(await BalanceReservationModel.countDocuments({ status: 'held' })).toBe(0);
    expect(rows.map((r) => [r.input, r.output])).toEqual([
      [10, 2],
      [13, 5],
      [10, 2],
      [10, 2],
      [17, 4],
      [10, 2],
      [0, 0],
    ]);
    let balance = initial;
    for (const row of rows) {
      const usage = await UsageModel.findOne({ requestId: row.requestId }).lean();
      const ledger = await BalanceLedgerModel.find({ usageId: usage._id }).lean();
      const res = await BalanceReservationModel.findOne({ usageId: usage._id }).lean();
      const charge = row.input * 7 + row.output * 35;
      expect(usage).toMatchObject({
        userId,
        model: row.model,
        status: row.model === 'fault' ? 'unsettled' : 'completed',
        promptTokens: row.input,
        completionTokens: row.output,
        chargedMicros: charge,
      });
      expect(res.status).toBe(charge ? 'settled' : 'released');
      if (charge) {
        expect(ledger).toHaveLength(1);
        expect(ledger[0]).toMatchObject({
          kind: 'usage_charge',
          amountMicros: -charge,
          balanceBeforeMicros: balance,
          balanceAfterMicros: balance - charge,
        });
        balance -= charge;
      } else expect(ledger).toHaveLength(0);
      row.chargeMicros = charge;
      row.reservation = res.status;
      row.ledger = ledger.length;
      row.usage = usage.status;
      delete row.requestId;
    }
    const wallet = await BalanceAccountModel.findOne({ userId }).lean();
    expect(wallet).toMatchObject({ balanceMicros: balance, reservedMicros: 0 });
    expect(initial - balance).toBe(1085);
    writeFileSync(
      '../synthetic-summary.json',
      JSON.stringify(
        {
          code: process.env.CODE_REV.slice(0, 12),
          relay: process.env.RELAY_REV.slice(0, 12),
          scope: 'synthetic accounts and model, real local Code gateway + Relay POST & isolated Mongo transactions',
          rows,
          inbound: inbound.length,
          outbound: outbound.length,
          duplicateHTTP: duplicate.status,
          requestIdsMatched: true,
          initial,
          remaining: balance,
          chargedMicros: initial - balance,
          reservedMicros: wallet.reservedMicros,
        },
        null,
        2,
      ) + '\n',
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
}, 30000);
