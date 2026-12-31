import test from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { apply } from './host.js';
import { preferenceKey } from './preferences.js';

const PROVIDER = 'BearLab';
const MODEL = 'nova';
const PREFS = 'dsh_smoother_gears_preferences';
const GEAR = 'dsh_smoother_gears_gear_memory';
const PAIRING = 'dsh_smoother_gears_output_pairing';
const memoryKey = preferenceKey(PROVIDER, MODEL);
const outputKey = JSON.stringify([PROVIDER, MODEL, 'output']);
const BASIC = '@deepseek-ai/dsh-compaction-basic';
const compactionEngine = (overrides = {}) => Object.freeze({
  ctx: { fiber: { entry: { options: { name: BASIC } } } },
  config: Object.freeze({
    thresholdRatio: 0.9, headroomTokens: 32768, retainTail: false, retainRatio: 0.16,
    quoteRatio: 0.16, quoteTokens: 32768, quoteBeforeSummary: false, includeFailedToolCalls: false,
    summarizationProvider: '', summarizationModel: '', maxTokens: 65536, minSummaryTokens: 16384,
    maxSummaryOmissions: 3, summaryToolResultLimits: { thresholdChars: 2048, headChars: 1536, tailChars: 448 },
    maxPressureFailures: 3, maxOverflowRetries: 1, modelPolicies: [], auto: true, ...overrides,
  }),
});
const standardConfig = () => ({
  providers: {
    [PROVIDER]: {
      api: 'openai-responses', headers: { route: 'test' },
      models: [{ id: MODEL, contextWindow: 1000000, maxTokens: 384000 }, { id: 'other', contextWindow: 600000, maxTokens: 384000 }],
    },
  },
});

// A native settings surface: edits really replace the profile snapshot, and
// throwing from either hook exercises a rejected or ambiguous editor result.
function nativeFixture(config = standardConfig(), defaultMaxTokens = 384000) {
  let user = structuredClone(config);
  let revision = 0;
  const writes = [];
  const options = { beforeEdit: null, afterEdit: null };
  const entry = { options: { id: 'custom-owner', name: '@deepseek-ai/dsh-llm-pi-ai', config: structuredClone(user) } };
  function external(next) {
    user = next;
    if (!isDeepStrictEqual(entry.options.config, next ?? {})) revision += 1;
    entry.options.config = structuredClone(next ?? {});
  }
  const ctx = {
    get: name => name === 'compaction' ? compactionEngine() : undefined,
    llm: {
      listConfigurableProviders: () => [{ provider: PROVIDER, settingsNs: 'custom-owner', settingsPath: ['providers', PROVIDER], declared: true }],
      async resolveModelInfo(provider, id) {
        const scope = entry.options.config.providers?.[provider];
        const row = scope?.models?.find(model => model.id === id);
        if (!row) throw new Error('missing model');
        return { provider, id, context: { contextWindow: row.contextWindow }, defaultMaxTokens: row.maxTokens ?? defaultMaxTokens };
      },
      async listModels(provider) { return [{ provider, id: MODEL }, { provider, id: 'other' }]; },
    },
    settings: {
      describe: () => [{ ns: 'custom-owner', revision, value: structuredClone(entry.options.config), base: {}, user: structuredClone(user ?? {}) }],
    },
    configEditor: {
      entries: () => [entry],
      async edit(target, change) {
        assert.equal(target, entry);
        const call = writes.length + 1;
        options.beforeEdit?.(call);
        const next = change(structuredClone(entry.options.config), {});
        writes.push(structuredClone(next));
        external(next);
        options.afterEdit?.(call, next);
      },
    },
  };
  return { ctx, entry, options, writes, get profile() { return structuredClone(user); } };
}

function openStorage(tables, hooks) {
  const table = (domain, name) => {
    if (!tables.has(domain)) tables.set(domain, new Map());
    const db = tables.get(domain);
    if (!db.has(name)) db.set(name, new Map());
    const map = db.get(name);
    return {
      get: key => structuredClone(map.get(key)),
      async put(key, value) {
        const data = structuredClone(value);
        await hooks?.put?.(domain, name, key, data);
        map.set(key, data);
        await hooks?.afterPut?.(domain, name, key, data);
      },
      async delete(key) {
        await hooks?.delete?.(domain, name, key);
        map.delete(key);
        await hooks?.afterDelete?.(domain, name, key);
      },
    };
  };
  return {
    open: async spec => {
      if (spec.name === PREFS) { assert.equal(spec.version, 2); assert.deepEqual(spec.compatibleVersions, [1]); }
      else {
        assert.equal(spec.version, 1); assert.equal(spec.compatibleVersions, undefined);
        if (spec.name === PAIRING) assert.deepEqual(Object.keys(spec.tables), ['preference']);
      }
      return { table: name => table(spec.name, name), close() {} };
    },
  };
}

async function openHost(native, tables, hooks = {}, agentOptions = {}, activity = {}) {
  let handler;
  const warnings = [];
  const agents = { get: id => id === 'session' ? {
    options: agentOptions, model: { current: () => ({ provider: PROVIDER, model: MODEL }) },
    get status() { return activity.status; },
    session: activity.header === undefined ? undefined
      : { requestHeader: () => ({ config: { maxTokens: activity.header } }) },
  } : undefined };
  const ctx = {
    ...native.ctx,
    storageDomain: openStorage(tables, hooks),
    connection: { fetch: { register: ({ path, methods, fetch }) => { assert.equal(path, '/api/dsh-smoother-gears'); assert.deepEqual(methods, ['POST']); handler = fetch; return () => {}; } } },
    agents,
    logger: { warn: text => warnings.push(text), info() {} },
    effect: fn => fn(), inject() {}, on() {},
  };
  await apply(ctx);
  const send = async input => {
    const response = await handler(new Request('http://localhost/api/dsh-smoother-gears', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session', provider: PROVIDER, model: MODEL, ...input }),
    }));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: await response.json() };
  };
  return { native, tables, warnings, send, read: () => send({ action: 'read' }), gear: window => send({ action: 'gear', window }),
    gearMode: mode => send({ action: 'gearMode', mode }) };
}

const values = tables => {
  const baseline = tables.get(PREFS)?.get('baseline') ?? new Map();
  return {
    context: baseline.get(memoryKey),
    output: baseline.get(outputKey),
    memory: tables.get(GEAR)?.get('output')?.get(memoryKey),
  };
};

test('paired gears lower output first, raise context first, survive a host reopen, and restore the native budget', async () => {
  const native = nativeFixture();
  const tables = new Map();
  let host = await openHost(native, tables);
  const row = () => native.profile.providers[PROVIDER].models[0];

  const initial = await host.read();
  assert.equal(initial.status, 200);
  assert.equal(initial.body.outputPairing, 'proportional', 'missing preference defaults to the new proportional rule');
  assert.equal(initial.body.context.current, 1000000);
  assert.equal(initial.body.output.current, 384000);
  assert.deepEqual(initial.body.compaction, {
    active: {
      ratio: 0.9, headroom: 32768, auto: true, retainTail: false, retainRatio: 0.16,
      maxTokens: 65536, minSummaryTokens: 16384, externalSummary: false,
    },
    next: null,
  }, 'the live engine is resolved with DSH 0.4 defaults and no preset declaration is invented');
  assert.deepEqual(initial.body.gears, [
    { key: 'light', value: 250000, ratio: 0.25, reachable: true, action: 'lower' },
    { key: 'balanced', value: 500000, ratio: 0.5, reachable: true, action: 'lower' },
    { key: 'max', value: 1000000, ratio: 1, reachable: true, action: 'keep' },
  ]);
  assert.equal(native.writes.length, 0, 'read-only opening never edits native settings');
  assert.equal(values(tables).memory, undefined);

  let result = await host.gear(500000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 500000);
  assert.equal(result.body.output.current, 128000);
  assert.deepEqual(native.writes.at(-2).providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 128000 });
  assert.deepEqual(native.writes.at(-1).providers[PROVIDER].models[0], { id: MODEL, contextWindow: 500000, maxTokens: 128000 });
  assert.deepEqual(values(tables).memory, { ceiling: 384000, applied: 128000, baselineGenerated: true });
  assert.equal(values(tables).output.original.value, 384000);
  assert.equal(values(tables).context.lastApplied, 500000);

  result = await host.gear(250000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 250000);
  assert.equal(result.body.output.current, 64000);
  assert.deepEqual(row(), { id: MODEL, contextWindow: 250000, maxTokens: 64000 });
  assert.deepEqual(values(tables).memory, { ceiling: 384000, applied: 64000, baselineGenerated: true });
  assert.equal(result.body.output.hasRestore, undefined);
  assert.equal(result.body.output.canRestore, false, 'the original 384K output cannot fit the 250K window');
  const before = native.writes.length;
  assert.deepEqual((await host.read()).body.output.canRestore, false);
  assert.equal(native.writes.length, before, 'reopening the picker only reads');

  // A fresh host reads the independent memory domain. It must pair from the
  // original 384K ceiling, not from the currently applied 64K value.
  host = await openHost(native, tables);
  const reopened = await host.read();
  assert.equal(reopened.body.context.current, 250000);
  assert.equal(reopened.body.output.current, 64000);
  assert.deepEqual(reopened.body.gears.map(({ key, value, action }) => ({ key, value, action })), [
    { key: 'light', value: 250000, action: 'keep' }, { key: 'balanced', value: 500000, action: 'raise' }, { key: 'max', value: 1000000, action: 'raise' },
  ]);
  assert.equal(native.writes.length, before);

  result = await host.gear(500000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 500000);
  assert.equal(result.body.output.current, 128000);
  assert.deepEqual(native.writes.at(-2).providers[PROVIDER].models[0], { id: MODEL, contextWindow: 500000, maxTokens: 64000 });
  assert.deepEqual(native.writes.at(-1).providers[PROVIDER].models[0], { id: MODEL, contextWindow: 500000, maxTokens: 128000 });

  result = await host.gear(1000000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 1000000);
  assert.equal(result.body.output.current, 384000);
  assert.deepEqual(native.writes.at(-2).providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 128000 });
  assert.deepEqual(native.writes.at(-1).providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 384000 });
  assert.deepEqual(row(), { id: MODEL, contextWindow: 1000000, maxTokens: 384000 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  assert.deepEqual(host.warnings, []);
});

test('a smaller native model uses its own percentages and never raises a low output cap', async () => {
  const native = nativeFixture({
    providers: { [PROVIDER]: { api: 'openai-responses', models: [{ id: MODEL, contextWindow: 600000, maxTokens: 20000 }] } },
  });
  const tables = new Map();
  const host = await openHost(native, tables);
  const row = () => native.profile.providers[PROVIDER].models[0];
  const read = await host.read();
  assert.deepEqual(read.body.gears.map(({ value, action }) => [value, action]), [[150000, 'keep'], [300000, 'keep'], [600000, 'keep']]);
  let result = await host.gear(300000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 300000);
  assert.equal(result.body.output.current, 20000);
  assert.deepEqual(row(), { id: MODEL, contextWindow: 300000, maxTokens: 20000 });
  assert.deepEqual(values(tables).memory, undefined, 'an unchanged output has no automatic adjustment to remember');
  assert.equal(values(tables).output, undefined);
  result = await host.gear(600000);
  assert.equal(result.status, 200);
  assert.deepEqual(row(), { id: MODEL, contextWindow: 600000, maxTokens: 20000 });

  // A ceiling that is not whole-1K stays untouched at native when no preset exists.
  const odd = nativeFixture({ providers: { [PROVIDER]: { api: 'openai-responses', models: [{ id: MODEL, contextWindow: 600000, maxTokens: 20480 }] } } }, 20480);
  const oddHost = await openHost(odd, new Map());
  assert.equal((await oddHost.read()).body.output.current, 20480);
  assert.equal((await oddHost.gear(150000)).status, 200);
  assert.equal(odd.profile.providers[PROVIDER].models[0].maxTokens, 20480);
});

test('manual output tuning clears automatic memory and the next gear uses the manual value as its cap', async () => {
  const native = nativeFixture();
  const tables = new Map();
  const host = await openHost(native, tables);
  assert.equal((await host.gear(250000)).status, 200);
  assert.equal(values(tables).memory.applied, 64000);
  let result = await host.send({ action: 'output', maxTokens: 128000 });
  assert.equal(result.status, 200);
  assert.equal(result.body.output.current, 128000);
  assert.equal(values(tables).memory, undefined, 'manual tuning forgets the automatic pairing');
  assert.equal(values(tables).output.lastApplied, 128000);

  result = await host.gear(500000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 500000);
  assert.equal(result.body.output.current, 64000, 'the new rule scales the manual 128K cap to the 64K balanced preset');
  assert.deepEqual(values(tables).memory, { ceiling: 128000, applied: 64000, baselineGenerated: false });
  result = await host.gear(1000000);
  assert.equal(result.status, 200);
  assert.equal(result.body.output.current, 128000, 'max restores the manual cap, not the original automatic 384K');
  assert.equal(native.profile.providers[PROVIDER].models[0].contextWindow, 1000000);
  assert.equal(values(tables).memory, undefined);
});

test('a pre-existing manual restoration baseline survives automatic pairing and is restored at the largest gear', async () => {
  const native = nativeFixture();
  const tables = new Map();
  const host = await openHost(native, tables);
  assert.equal((await host.send({ action: 'output', maxTokens: 256000 })).status, 200);
  const manualJournal = values(tables).output;
  assert.equal(manualJournal.lastApplied, 256000);
  assert.equal((await host.gear(250000)).status, 200);
  assert.equal(native.profile.providers[PROVIDER].models[0].maxTokens, 64000);
  assert.deepEqual(values(tables).memory, { ceiling: 256000, applied: 64000, baselineGenerated: false });
  assert.equal((await host.gear(500000)).status, 200);
  assert.equal(native.profile.providers[PROVIDER].models[0].maxTokens, 128000);
  assert.deepEqual(values(tables).memory, { ceiling: 256000, applied: 128000, baselineGenerated: false });
  assert.equal((await host.gear(1000000)).status, 200);
  assert.equal(native.profile.providers[PROVIDER].models[0].maxTokens, 256000);
  assert.deepEqual(values(tables).memory, undefined);
  assert.equal(values(tables).output.original.value, 384000);
  assert.equal(values(tables).output.lastApplied, 256000);
  assert.equal((await host.send({ action: 'output', maxTokens: null })).body.output.current, 384000);
  assert.equal(values(tables).output, undefined);
});

test('explicit session reservation and stale model routes reject a gear without changing any settings', async () => {
  const native = nativeFixture();
  const tables = new Map();
  const host = await openHost(native, tables, {}, { maxTokens: 384000 });
  const read = await host.read();
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.gears.map(({ key, reachable }) => [key, reachable]), [['light', false], ['balanced', true], ['max', true]]);
  const refused = await host.gear(250000);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /cannot be made valid/);
  assert.equal(native.writes.length, 0);
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });

  const inspected = await host.send({ action: 'read', model: 'other' });
  assert.equal(inspected.status, 200, 'inspecting another model is allowed');
  assert.equal(inspected.body.context.current, 600000);
  assert.equal(inspected.body.output.current, 384000);
  assert.equal(native.writes.length, 0, 'inspecting another route is read-only');
  for (const input of [
    { action: 'gear', window: 300000 }, { action: 'gear', window: 250000.5 },
    { action: 'gear', window: 250000, model: 'other' }, { action: 'gear', model: MODEL },
  ]) {
    const response = await host.send(input);
    assert.ok(response.status >= 400 && response.status < 500, JSON.stringify({ input, response }));
  }
  assert.equal(native.writes.length, 0);
});

test('a running step keeps its frozen output reservation when the window is lowered', async () => {
  const native = nativeFixture();
  const tables = new Map();
  const activity = { status: 'running', header: 384000 };
  const host = await openHost(native, tables, {}, {}, activity);
  const refused = await host.gear(250000);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /still reserves 384,000 output tokens.*Finish or stop/);
  assert.equal(native.writes.length, 0);
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });

  // A window large enough for the frozen reservation is safe. The next step
  // picks up the lowered default, while the header stays frozen in between.
  let result = await host.gear(500000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 500000);
  assert.equal(result.body.output.current, 128000);
  assert.equal((await host.gear(250000)).status, 409, 'the old 384K header still protects the in-flight step');
  activity.header = 128000;
  result = await host.gear(250000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 250000);
  assert.equal(result.body.output.current, 64000);
  result = await host.gear(1000000);
  assert.equal(result.status, 200, 'restoring upward is always safe during generation');
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 384000 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  assert.deepEqual(host.warnings, []);

  activity.status = 'idle';
  activity.header = 384000;
  assert.equal((await host.gear(250000)).status, 200, 'once idle, the old header no longer constrains a new choice');
});

test('a rejected second native edit rolls back the first edit and leaves no journal or memory behind', async () => {
  const native = nativeFixture();
  const tables = new Map();
  let attempts = 0;
  native.options.beforeEdit = () => {
    attempts += 1;
    if (attempts === 2) throw new Error('second edit rejected');
  };
  const host = await openHost(native, tables);
  const result = await host.gear(500000);
  assert.equal(result.status, 409);
  assert.match(result.body.error, /could not save the model context window/);
  assert.equal(native.profile.providers[PROVIDER].models[0].maxTokens, 384000);
  assert.equal(native.profile.providers[PROVIDER].models[0].contextWindow, 1000000);
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  assert.deepEqual(host.warnings, []);
});

test('an editor that throws after committing is still compensated', async () => {
  const native = nativeFixture();
  const tables = new Map();
  native.options.afterEdit = call => { if (call === 1) throw new Error('response lost after commit'); };
  const host = await openHost(native, tables);
  const result = await host.gear(250000);
  assert.equal(result.status, 409);
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 384000 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  assert.deepEqual(host.warnings, []);
});

test('an ambiguous second native edit compensates the window, output and both journals', async () => {
  const native = nativeFixture();
  const tables = new Map();
  native.options.afterEdit = call => { if (call === 2) throw new Error('context response lost after commit'); };
  const host = await openHost(native, tables);
  const result = await host.gear(500000);
  assert.equal(result.status, 409);
  assert.match(result.body.error, /could not save the model context window/);
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 384000 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  assert.deepEqual(host.warnings, []);
  assert.equal(native.writes.length, 4, 'both original edits committed, and both were compensated');
});

test('a failed automatic-memory write rolls back both native values and both journals', async () => {
  const native = nativeFixture();
  const tables = new Map();
  let fail = true;
  const host = await openHost(native, tables, {
    put: (domain, table, key) => { if (fail && domain === GEAR && table === 'output' && key === memoryKey) throw new Error('disk full'); },
  });
  const result = await host.gear(500000);
  assert.equal(result.status, 409);
  assert.match(result.body.error, /No budget change was kept/);
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 384000 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  fail = false;
  assert.equal((await host.gear(250000)).status, 200);
  assert.equal(native.profile.providers[PROVIDER].models[0].contextWindow, 250000);
});

test('a memory put that committed before its error is removed by compensation', async () => {
  const native = nativeFixture();
  const tables = new Map();
  let ambiguous = true;
  const host = await openHost(native, tables, {
    afterPut: (domain, table, key) => {
      if (ambiguous && domain === GEAR && table === 'output' && key === memoryKey) {
        ambiguous = false;
        throw new Error('acknowledgement lost after writing memory');
      }
    },
  });
  const result = await host.gear(500000);
  assert.equal(result.status, 409);
  assert.equal(tables.get(GEAR)?.get('output')?.has(memoryKey), false, 'the compensation removes the committed memory');
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 384000 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  assert.deepEqual(host.warnings, []);
  assert.equal((await host.gear(250000)).status, 200, 'the same host remains usable after compensation');
});

test('a failed final memory delete restores the previous low gear, including its journals', async () => {
  const native = nativeFixture();
  const tables = new Map();
  let failDelete = false;
  const host = await openHost(native, tables, {
    delete: (domain, table, key) => { if (failDelete && domain === GEAR && table === 'output' && key === memoryKey) throw new Error('storage busy'); },
  });
  assert.equal((await host.gear(250000)).status, 200);
  const contextJournal = structuredClone(values(tables).context);
  const outputJournal = structuredClone(values(tables).output);
  const record = structuredClone(values(tables).memory);
  failDelete = true;
  const result = await host.gear(1000000);
  assert.equal(result.status, 409);
  assert.match(result.body.error, /No budget change was kept/);
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 250000, maxTokens: 64000 });
  assert.deepEqual(values(tables), { context: contextJournal, output: outputJournal, memory: record });
  assert.equal((await host.read()).body.context.canRestore, true);
});

test('a final memory delete that took effect before its error is restored with the previous low gear', async () => {
  const native = nativeFixture();
  const tables = new Map();
  let ambiguous = false;
  const host = await openHost(native, tables, {
    afterDelete: (domain, table, key) => {
      if (ambiguous && domain === GEAR && table === 'output' && key === memoryKey) {
        ambiguous = false;
        throw new Error('acknowledgement lost after deleting memory');
      }
    },
  });
  assert.equal((await host.gear(250000)).status, 200);
  const previous = structuredClone(values(tables));
  ambiguous = true;
  const result = await host.gear(1000000);
  assert.equal(result.status, 409);
  assert.match(result.body.error, /No budget change was kept/);
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 250000, maxTokens: 64000 });
  assert.deepEqual(values(tables), previous);
  assert.equal(tables.get(GEAR)?.get('output')?.has(memoryKey), true);
  assert.deepEqual(host.warnings, []);
  assert.equal((await host.gear(1000000)).status, 200, 'a later retry still restores the native budget');
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 384000 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
});

test('an unaligned native window is inspected without rounding and the max gear restores its exact native value', async () => {
  const native = nativeFixture({
    providers: { [PROVIDER]: { api: 'openai-responses', models: [{ id: MODEL, contextWindow: 1008576, maxTokens: 384000 }] } },
  });
  const tables = new Map();
  const host = await openHost(native, tables);
  const read = await host.read();
  assert.equal(read.status, 200);
  assert.equal(read.body.context.current, 1008576);
  assert.deepEqual(read.body.gears.map(({ key, value }) => [key, value]), [['light', 252000], ['balanced', 504000], ['max', 1008000]]);
  // Clicking the already-active max gear sends its displayed aligned value.
  const atMax = await host.gear(1008000);
  assert.equal(atMax.status, 200);
  assert.equal(atMax.body.context.current, 1008576);
  assert.equal(atMax.body.output.current, 384000);
  assert.equal(native.writes.length, 0, 'already being at the native maximum is a no-op, not a rounding edit');
  assert.equal((await host.gear(504000)).status, 200);
  assert.equal((await host.gear(1008000)).status, 200);
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1008576, maxTokens: 384000 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  assert.deepEqual(host.warnings, []);
});

test('an incomplete compensation is reported as such instead of claiming a clean rollback', async () => {
  const native = nativeFixture();
  const tables = new Map();
  native.options.beforeEdit = call => { if (call === 2 || call === 3) throw new Error('editor unavailable'); };
  const host = await openHost(native, tables);
  const result = await host.gear(500000);
  assert.equal(result.status, 409);
  assert.match(result.body.error, /could not be fully restored.*Reload/);
  assert.equal(host.warnings.length, 1);
  // The first (output) edit refused compensation in this fault injection.
  assert.equal(native.profile.providers[PROVIDER].models[0].maxTokens, 128000);
  assert.equal(native.profile.providers[PROVIDER].models[0].contextWindow, 1000000);
});

test('gear requests are serialized and a queued choice sees the result of the prior choice', async () => {
  const native = nativeFixture();
  const tables = new Map();
  const host = await openHost(native, tables);
  const responses = await Promise.all([host.gear(250000), host.gear(500000), host.read(), host.gear(1000000)]);
  assert.deepEqual(responses.map(item => item.status), [200, 200, 200, 200]);
  assert.equal(native.profile.providers[PROVIDER].models[0].contextWindow, 1000000);
  assert.equal(native.profile.providers[PROVIDER].models[0].maxTokens, 384000);
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  // Every successful transition was legal at its own commit point.
  assert.deepEqual(native.writes.map(next => {
    const row = next.providers[PROVIDER].models[0];
    return [row.contextWindow, row.maxTokens];
  }), [[1000000, 64000], [250000, 64000], [500000, 64000], [500000, 128000], [1000000, 128000], [1000000, 384000]]);
});

test('the output rule is persisted across reopen, never rewrites a budget by itself, and lets the selected gear be reapplied', async () => {
  const native = nativeFixture();
  const tables = new Map();
  let host = await openHost(native, tables);
  let result = await host.gear(500000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 500000);
  assert.equal(result.body.output.current, 128000);
  assert.deepEqual(values(tables).memory, { ceiling: 384000, applied: 128000, baselineGenerated: true });
  const writesAfterNewGear = native.writes.length;
  const beforeSwitch = structuredClone(values(tables));

  result = await host.gearMode('legacy');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { outputPairing: 'legacy' });
  assert.equal(native.writes.length, writesAfterNewGear, 'switching the rule does not touch native settings');
  assert.deepEqual(values(tables), beforeSwitch, 'switching keeps managed baselines and automatic memory');
  assert.equal(tables.get(PAIRING).get('preference').get('default'), 'legacy');
  let read = await host.read();
  assert.equal(read.body.outputPairing, 'legacy');
  assert.equal(read.body.context.current, 500000);
  assert.equal(read.body.output.current, 128000, 'the old applied value remains visible until a gear is chosen again');
  assert.equal(read.body.gears.find(({ key }) => key === 'balanced').action, 'raise');
  assert.equal(native.writes.length, writesAfterNewGear, 'reading the switched preference performs no writes');

  // A fresh host reads the persisted preference. Clicking the already-selected
  // balanced gear applies the legacy target from the remembered 384K ceiling.
  host = await openHost(native, tables);
  read = await host.read();
  assert.equal(read.body.outputPairing, 'legacy');
  result = await host.gear(500000);
  assert.equal(result.status, 200);
  assert.deepEqual(read.body.gears.find(({ key }) => key === 'balanced').action, 'raise');
  assert.equal(result.body.context.current, 500000);
  assert.equal(result.body.output.current, 256000);
  assert.deepEqual(values(tables).memory, { ceiling: 384000, applied: 256000, baselineGenerated: true });
  assert.equal(values(tables).output.original.value, 384000);

  result = await host.gearMode('proportional');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { outputPairing: 'proportional' });
  assert.equal(native.writes.length, writesAfterNewGear + 1);
  host = await openHost(native, tables);
  read = await host.read();
  assert.equal(read.body.outputPairing, 'proportional');
  assert.equal(read.body.output.current, 256000, 'switching back does not silently lower the legacy 256K output');
  assert.equal(read.body.gears.find(({ key }) => key === 'balanced').action, 'lower');
  result = await host.gear(500000);
  assert.equal(result.status, 200);
  assert.equal(result.body.context.current, 500000);
  assert.equal(result.body.output.current, 128000);
  assert.deepEqual(values(tables).memory, { ceiling: 384000, applied: 128000, baselineGenerated: true });

  result = await host.gear(1000000);
  assert.equal(result.status, 200);
  assert.equal(result.body.outputPairing, 'proportional');
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 384000 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  assert.equal(tables.get(PAIRING).get('preference').get('default'), 'proportional');

  const writesBeforeInvalid = native.writes.length;
  for (const invalid of ['fast', true, null, undefined]) {
    const response = await host.send({ action: 'gearMode', mode: invalid });
    assert.equal(response.status, 400, `reject invalid mode ${String(invalid)}`);
  }
  assert.equal(native.writes.length, writesBeforeInvalid);
  assert.equal((await host.read()).body.outputPairing, 'proportional');
});

test('a failed output-rule preference write keeps the previous mode without changing any budget', async () => {
  const native = nativeFixture();
  const tables = new Map();
  let fail = true;
  const host = await openHost(native, tables, {
    put: (domain, table, key) => {
      if (fail && domain === PAIRING && table === 'preference' && key === 'default') throw new Error('storage busy');
    },
  });
  const result = await host.gearMode('legacy');
  assert.equal(result.status, 500);
  assert.match(result.body.error, /could not read or save/);
  assert.equal(native.writes.length, 0);
  assert.equal(tables.get(PAIRING).get('preference').get('default'), undefined);
  assert.equal((await host.read()).body.outputPairing, 'proportional');
  fail = false;
  assert.equal((await host.gearMode('legacy')).status, 200);
  assert.equal((await host.read()).body.outputPairing, 'legacy');
  assert.equal(native.writes.length, 0);
});

test('an automatic proportional pairing restores an unaligned native output ceiling exactly', async () => {
  const native = nativeFixture({
    providers: { [PROVIDER]: { api: 'openai-responses', models: [{ id: MODEL, contextWindow: 1000000, maxTokens: 384500 }] } },
  }, 384500);
  const tables = new Map();
  const host = await openHost(native, tables);
  const row = () => native.profile.providers[PROVIDER].models[0];
  assert.equal((await host.read()).body.output.current, 384500);
  let result = await host.gear(500000);
  assert.equal(result.status, 200);
  assert.deepEqual(row(), { id: MODEL, contextWindow: 500000, maxTokens: 128000 });
  assert.deepEqual(values(tables).memory, { ceiling: 384500, applied: 128000, baselineGenerated: true });
  assert.equal(values(tables).output.original.value, 384500);
  result = await host.gear(1000000);
  assert.equal(result.status, 200);
  assert.equal(result.body.output.current, 384500);
  assert.deepEqual(row(), { id: MODEL, contextWindow: 1000000, maxTokens: 384500 });
  assert.deepEqual(values(tables), { context: undefined, output: undefined, memory: undefined });
  assert.deepEqual(host.warnings, []);
});

test('native 0.4 summary feasibility restricts gears and context/output edits while threshold writes are gone', async () => {
  const native = nativeFixture();
  native.ctx.get = name => name === 'compaction'
    ? compactionEngine({ minSummaryTokens: 65536 }) : undefined;
  const tables = new Map();
  const host = await openHost(native, tables);
  const initial = await host.read();
  assert.equal(initial.status, 200);
  assert.equal(initial.body.compaction.active.minSummaryTokens, 65536);
  assert.deepEqual(initial.body.gears.map(({ key, reachable, action }) => ({ key, reachable, action })), [
    { key: 'light', reachable: false, action: null },
    { key: 'balanced', reachable: false, action: null },
    { key: 'max', reachable: true, action: 'keep' },
  ]);
  assert.equal(native.writes.length, 0);

  assert.equal((await host.gear(500000)).status, 409);
  assert.equal((await host.send({ action: 'context', window: 500000 })).status, 409);
  assert.equal((await host.send({ action: 'threshold', ratio: 0.95, expectedRatio: 0.9 })).status, 400);
  assert.equal((await host.send({ action: 'output', maxTokens: 128000 })).status, 200,
    'output remains adjustable within the native budget');
  assert.equal(native.writes.length, 1);
  assert.deepEqual(native.profile.providers[PROVIDER].models[0], { id: MODEL, contextWindow: 1000000, maxTokens: 128000 });
  assert.equal(native.writes[0].providers[PROVIDER].models[0].compaction, undefined);
});

test('an unrecognised native compaction shape fails closed without touching budgets or preferences', async () => {
  const native = nativeFixture();
  native.ctx.get = name => name === 'compaction' ? {
    ctx: { fiber: { entry: { options: { name: BASIC } } } }, config: { thresholdRatio: 0.9 },
  } : undefined;
  const tables = new Map();
  const host = await openHost(native, tables);
  const initial = await host.read();
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body.compaction, { active: { auto: true, invalid: true }, next: null });
  assert.equal(initial.body.unavailableReason, 'compactionUnsupported');
  assert.equal(initial.body.gears, undefined, 'no gear is offered when the native policy cannot be evaluated safely');
  assert.equal(initial.body.context.canEdit, false);
  assert.equal(initial.body.output.canEdit, false);
  assert.equal(native.writes.length, 0);
  assert.equal((await host.gear(500000)).status, 409);
  assert.equal((await host.send({ action: 'context', window: 500000 })).status, 409);
  assert.equal((await host.send({ action: 'output', maxTokens: 128000 })).status, 409);
  assert.equal(native.writes.length, 0);
  assert.equal(tables.get(PREFS)?.get('baseline')?.size ?? 0, 0);
  assert.equal(tables.get(PREFS)?.get('effort')?.size ?? 0, 0);
  assert.equal(tables.get(PAIRING)?.get('preference')?.size ?? 0, 0);
  assert.equal(tables.get(GEAR)?.get('output')?.size ?? 0, 0);
});

test('a full-window max output explains the unavailable gears and lowering output restores them without touching the window', async () => {
  const native = nativeFixture({
    providers: { [PROVIDER]: { api: 'openai-responses', models: [{ id: MODEL, contextWindow: 1_048_576, maxTokens: 1_048_576 }] } },
  }, 1_048_576);
  const tables = new Map();
  const host = await openHost(native, tables);
  const row = () => native.profile.providers[PROVIDER].models[0];
  const initial = await host.read();
  assert.equal(initial.status, 200);
  assert.equal(initial.body.context.current, 1_048_576);
  assert.equal(initial.body.context.canEdit, false);
  assert.equal(initial.body.output.current, 1_048_576);
  assert.equal(initial.body.output.canEdit, true);
  assert.equal(initial.body.unavailableReason, 'outputFillsWindow');
  assert.equal(initial.body.gears, undefined);
  assert.equal(native.writes.length, 0);
  assert.equal((await host.gear(262000)).status, 409);
  assert.equal(native.writes.length, 0);

  const lowered = await host.send({ action: 'output', maxTokens: 256000 });
  assert.equal(lowered.status, 200);
  assert.equal(lowered.body.output.current, 256000);
  assert.equal(lowered.body.context.current, 1_048_576, 'changing output never changes the context window');
  assert.equal(lowered.body.context.canEdit, true);
  assert.equal(lowered.body.unavailableReason, null);
  assert.deepEqual(lowered.body.gears.map(({ key, value, reachable }) => ({ key, value, reachable })), [
    { key: 'light', value: 262000, reachable: true },
    { key: 'balanced', value: 524000, reachable: true },
    { key: 'max', value: 1_048_000, reachable: true },
  ]);
  assert.equal(native.writes.length, 1);
  assert.deepEqual(row(), { id: MODEL, contextWindow: 1_048_576, maxTokens: 256000 });
  assert.equal(values(tables).memory, undefined);
  assert.equal(values(tables).context, undefined);
});

test('a session-level reservation that fills the window is not mistaken for the adjustable configured output case', async () => {
  const native = nativeFixture();
  const tables = new Map();
  const host = await openHost(native, tables, {}, { maxTokens: 1_000_000 });
  const initial = await host.read();
  assert.equal(initial.status, 200);
  assert.equal(initial.body.context.canEdit, false);
  assert.equal(initial.body.output.canEdit, false);
  assert.equal(initial.body.unavailableReason, 'sessionReservationFillsWindow');
  assert.equal(initial.body.gears, undefined);
  assert.equal(native.writes.length, 0);
  assert.equal((await host.send({ action: 'output', maxTokens: 256000 })).status, 409);
  assert.equal(native.writes.length, 0);
});
