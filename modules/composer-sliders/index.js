import { z } from 'zod';
import { createContextWindow, ContextWindowError } from './context-window.js';
import { readCompaction, setCompaction } from './compaction-policy.js';
import { fitsBudget } from './compaction-threshold.js';
import { DEFAULT_OUTPUT_PAIRING, OUTPUT_PAIRING_MODES, idealContextGears, planGearChoice } from './context-gears.js';
import { preferenceKey, registerNewSessionDefaults } from './preferences.js';
import { formatTokenCount } from './token-format.js';

export const inject = ['connection', 'agents', 'llm', 'settings', 'configEditor', 'storageDomain'];
const path = '/api/dsh-smoother-gears';
const identifier = z.string().min(1).max(512);
const route = { provider: identifier, model: identifier };
const favoriteEntry = z.object(route);
const common = { sessionId: identifier, ...route };
const automaticOutputSchema = z.object({
  ceiling: z.number().int().positive(),
  applied: z.number().int().positive(),
  baselineGenerated: z.boolean(),
});
const outputPairingSchema = z.enum(OUTPUT_PAIRING_MODES);
const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read'), ...common }),
  z.object({ action: z.literal('gear'), ...common, window: z.number().int().positive() }),
  z.object({ action: z.literal('context'), ...common, window: z.number().int().positive().nullable() }),
  z.object({ action: z.literal('output'), ...common, maxTokens: z.number().int().positive().nullable() }),
  z.object({ action: z.literal('threshold'), ...common, ratio: z.number().gt(0).lte(1), expectedRatio: z.number().gt(0).lte(1) }),
  z.object({ action: z.literal('rememberEffort'), ...common, effort: identifier.nullable() }),
  z.object({ action: z.literal('rememberTeam'), sessionId: identifier, enabled: z.boolean() }),
  z.object({ action: z.literal('favorites') }),
  z.object({ action: z.literal('rememberFavorites'), favorites: z.array(favoriteEntry) }),
  z.object({ action: z.literal('gearMode'), mode: outputPairingSchema }),
]);

export async function apply(ctx) {
  const domain = await ctx.storageDomain.open({
    // Version 2 and the inert `fast` table are retained so media written by the
    // removed Fast-mode release still opens; no code reads or writes `fast`.
    name: 'dsh_smoother_gears_preferences', version: 2, compatibleVersions: [1],
    tables: {
      effort: { valueSchema: identifier },
      fast: { valueSchema: z.boolean() },
      team: { valueSchema: z.boolean() },
      baseline: { valueSchema: z.record(z.string(), z.json()) },
    },
  });
  ctx.effect(() => () => domain.close());
  const favoritesDomain = await ctx.storageDomain.open({
    name: 'dsh_smoother_gears_favorites', version: 1,
    tables: { favorites: { valueSchema: z.array(favoriteEntry) } },
  });
  ctx.effect(() => () => favoritesDomain.close());
  const gearMemoryDomain = await ctx.storageDomain.open({
    name: 'dsh_smoother_gears_gear_memory', version: 1,
    tables: { output: { valueSchema: automaticOutputSchema } },
  });
  ctx.effect(() => () => gearMemoryDomain.close());
  const pairingDomain = await ctx.storageDomain.open({
    name: 'dsh_smoother_gears_output_pairing', version: 1,
    tables: { preference: { valueSchema: outputPairingSchema } },
  });
  ctx.effect(() => () => pairingDomain.close());
  const effort = domain.table('effort');
  const team = domain.table('team');
  const baseline = domain.table('baseline');
  const favorites = favoritesDomain.table('favorites');
  const automaticOutputs = gearMemoryDomain.table('output');
  const outputPairing = pairingDomain.table('preference');
  const outputKey = (provider, model) => JSON.stringify([provider, model, 'output']);
  const readOutputPairing = () => {
    const saved = outputPairing.get('default');
    return OUTPUT_PAIRING_MODES.includes(saved) ? saved : DEFAULT_OUTPUT_PAIRING;
  };
  const limitControl = (field, keyFor, siblingKey) => createContextWindow(ctx,
    (provider, model) => baseline.get(keyFor(provider, model)),
    (provider, model, value) => value === null
      ? baseline.delete(keyFor(provider, model))
      : baseline.put(keyFor(provider, model), value),
    field,
    (provider, model) => baseline.get(siblingKey(provider, model)),
  );
  const contextWindow = limitControl('contextWindow', preferenceKey, outputKey);
  const outputLimit = limitControl('maxTokens', outputKey, preferenceKey);
  const automaticOutput = (provider, model, native) => {
    if (!Number.isSafeInteger(native) || native <= 0) return null;
    const saved = automaticOutputs.get(preferenceKey(provider, model));
    return saved && saved.applied === native && saved.ceiling > saved.applied ? saved : null;
  };
  const forgetAutomaticOutput = async (provider, model) => {
    const key = preferenceKey(provider, model);
    if (automaticOutputs.get(key) !== undefined) await automaticOutputs.delete(key);
  };
  let modelWrites = Promise.resolve();
  const saveModel = work => {
    const next = modelWrites.then(work);
    modelWrites = next.catch(() => {});
    return next;
  };
  const readLimits = async (agent, provider, model, input) => {
    const compaction = readCompaction(ctx, agent, provider, model);
    const explicit = agent?.options?.maxTokens;
    const usable = (window, output) => fitsBudget(window, explicit ?? output, compaction.active)
      && fitsBudget(window, output, compaction.next);
    if (input?.action === 'context') await contextWindow.set(provider, model, input.window, usable);
    if (input?.action === 'output') {
      await outputLimit.set(provider, model, input.maxTokens, usable);
      await forgetAutomaticOutput(provider, model);
    }
    const [context, output] = await Promise.all([
      contextWindow.read(provider, model, usable), outputLimit.read(provider, model, usable),
    ]);
    const configuredOutput = output.current ?? (context.current !== null ? 0 : null);
    const validRatio = policy => context.current !== null && configuredOutput !== null && fitsBudget(context.current, configuredOutput, policy);
    if (input?.action === 'threshold') {
      await setCompaction(ctx, agent, provider, model, input.ratio, input.expectedRatio, validRatio);
      return readLimits(agent, provider, model);
    }
    const remembered = automaticOutput(provider, model, output.current);
    const ceiling = remembered?.ceiling ?? output.current;
    const mode = readOutputPairing();
    const gears = context.canEdit ? idealContextGears(context.max).map(gear => {
      const plan = planGearChoice({
        key: gear.key, window: gear.value, currentWindow: context.current, currentOutput: output.current,
        outputEditable: output.canEdit === true, compaction: { active: compaction.active, next: compaction.next },
        explicit, ceiling, mode, nativeRestore: remembered?.baselineGenerated === true,
      });
      return { ...gear, reachable: plan.reachable, action: plan.action };
    }) : [];
    return { context, gears: gears.length ? gears : undefined, outputPairing: mode,
      output: { ...output, effective: explicit ?? configuredOutput, hasSessionOverride: explicit !== undefined },
      compaction: { ...compaction, choices: compaction.choices.filter(ratio => validRatio({ ...compaction.next, ratio })) } };
  };

  const applyGear = async (currentAgent, provider, model, window) => {
    const compaction = readCompaction(ctx, currentAgent, provider, model);
    const explicit = currentAgent?.options?.maxTokens;
    const usable = (width, output) => fitsBudget(width, explicit ?? output, compaction.active)
      && fitsBudget(width, output, compaction.next);
    const [context, output] = await Promise.all([
      contextWindow.read(provider, model, usable), outputLimit.read(provider, model, usable),
    ]);
    if (!context.canEdit) throw new ContextWindowError('This model context window cannot be changed here.');
    const gear = idealContextGears(context.max).find(item => item.value === window);
    if (!gear) throw new ContextWindowError('Choose one of the available context window gears.');
    const native = output.current;
    const key = preferenceKey(provider, model);
    const savedValue = automaticOutputs.get(key);
    const savedMemory = savedValue === undefined ? undefined : structuredClone(savedValue);
    const remembered = automaticOutput(provider, model, native);
    const ceiling = remembered?.ceiling ?? native;
    const mode = readOutputPairing();
    const plan = planGearChoice({
      key: gear.key, window: gear.value, currentWindow: context.current, currentOutput: native,
      outputEditable: output.canEdit === true, compaction: { active: compaction.active, next: compaction.next },
      explicit, ceiling, mode, nativeRestore: remembered?.baselineGenerated === true,
    });
    if (!plan.reachable) {
      throw new ContextWindowError(plan.reason === 'output-readonly'
        ? 'The maximum output for this model cannot be adjusted here.'
        : 'This context gear cannot be made valid with the available output budget.');
    }
    // DSH freezes a request's output reservation at each step. A step already
    // in flight keeps that reservation even when this setting is lowered, so a
    // window smaller than the reservation would leave the step no message
    // budget. Raising the window (or lowering it only as far as the frozen
    // reservation) is safe; wait for idle before any smaller choice.
    const frozenReservation = currentAgent?.status === 'running'
      ? currentAgent.session?.requestHeader?.()?.config?.maxTokens : undefined;
    if (Number.isSafeInteger(frozenReservation) && frozenReservation > gear.value) {
      throw new ContextWindowError(`The current response still reserves ${formatTokenCount(frozenReservation)} output tokens. Finish or stop it before lowering the context window to ${formatTokenCount(gear.value)}.`);
    }
    const desired = plan.desiredOutput;
    // The largest gear restores the native window through the editor's restore
    // path, so it also releases the automatically created restore journal.
    // A native maximum need not be aligned to 1K; an untouched one is a no-op.
    const restoreContext = gear.key === 'max' && context.canRestore;
    const targetContext = restoreContext ? null
      : gear.key === 'max' && context.current === context.max ? context.current : gear.value;
    const contextChanges = restoreContext || targetContext !== context.current;
    const contextKey = preferenceKey(provider, model);
    const contextJournal = baseline.get(contextKey) === undefined ? undefined : structuredClone(baseline.get(contextKey));
    const outputJournal = baseline.get(outputKey(provider, model)) === undefined ? undefined : structuredClone(baseline.get(outputKey(provider, model)));
    const changed = [];
    const write = async (control, journalKey, previous, journal, value) => {
      // Record the attempt before awaiting the native editor. An editor can reject
      // after committing a candidate, so success alone cannot decide rollback.
      changed.push({ control, journalKey, previous, journal });
      await control.set(provider, model, value, usable);
    };
    const rollback = async () => {
      let failure = null;
      for (const entry of changed.reverse()) {
        try {
          let applied = true;
          try {
            applied = (await entry.control.read(provider, model, usable)).current !== entry.previous;
          } catch {
            // If the state cannot be inspected, still attempt the compensating write.
          }
          if (applied) {
            await entry.control.set(provider, model,
              entry.journal === undefined ? null : entry.previous, usable);
          }
          // A failed editor can also leave its internal baseline journal behind.
          // Restore the exact pre-click snapshot independently of the native value.
          if (entry.journal === undefined) {
            if (baseline.get(entry.journalKey) !== undefined) await baseline.delete(entry.journalKey);
          } else await baseline.put(entry.journalKey, structuredClone(entry.journal));
        } catch (error) { failure ??= error; }
      }
      try {
        if (savedMemory === undefined) {
          if (automaticOutputs.get(key) !== undefined) await automaticOutputs.delete(key);
        } else await automaticOutputs.put(key, structuredClone(savedMemory));
      } catch (error) { failure ??= error; }
      return failure;
    };
    try {
      if (desired < native) {
        await write(outputLimit, outputKey(provider, model), native, outputJournal, desired);
        if (contextChanges) {
          await write(contextWindow, contextKey, context.current, contextJournal, targetContext);
        }
      } else if (desired > native) {
        // Raising the window first gives the larger output a legal budget.
        if (contextChanges) {
          await write(contextWindow, contextKey, context.current, contextJournal, targetContext);
        }
        const restoreGenerated = remembered?.baselineGenerated === true && desired === ceiling;
        await write(outputLimit, outputKey(provider, model), native, outputJournal, restoreGenerated ? null : desired);
      } else if (contextChanges) {
        await write(contextWindow, contextKey, context.current, contextJournal, targetContext);
      }
      if (desired === ceiling) {
        if (automaticOutputs.get(key) !== undefined) await automaticOutputs.delete(key);
      } else {
        await automaticOutputs.put(key, {
          ceiling, applied: desired,
          baselineGenerated: remembered?.baselineGenerated ?? outputJournal === undefined,
        });
      }
      return await readLimits(currentAgent, provider, model);
    } catch (error) {
      const rollbackError = await rollback();
      if (rollbackError) {
        ctx.logger.warn(`Composer sliders: gear rollback was incomplete: ${rollbackError.message}`);
        throw new ContextWindowError('The gear could not be saved and the previous budget could not be fully restored. Reload the model settings.');
      }
      if (error instanceof ContextWindowError) throw error;
      throw new ContextWindowError('DeepSeek Harness could not apply the context gear. No budget change was kept.');
    }
  };

  registerNewSessionDefaults(ctx, { effort, team });

  const json = (body, status = 200) => Response.json(body, {
    status, headers: { 'Cache-Control': 'no-store' },
  });
  ctx.effect(() => ctx.connection.fetch.register({
    path, methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
        return json({ error: 'Expected a JSON request.' }, 415);
      }
      const parsed = requestSchema.safeParse(await request.json().catch(() => undefined));
      if (!parsed.success) return json({ error: 'Invalid composer settings request.' }, 400);
      const input = parsed.data;
      try {
        if (input.action === 'rememberTeam') {
          const agent = ctx.agents.get(input.sessionId);
          const teams = agent?.ctx.get('agentTeams');
          if (!agent || !teams || agent.session.header.origin === 'subagent' || teams.isEnabled(agent) !== input.enabled) {
            return json({ error: 'The Team mode did not match the current session.' }, 409);
          }
          await team.put('default', input.enabled);
          return json({});
        }
        if (input.action === 'favorites') return json({ favorites: favorites.get('default') ?? [] });
        if (input.action === 'rememberFavorites') {
          if (input.favorites.length === 0) await favorites.delete('default');
          else await favorites.put('default', input.favorites);
          return json({});
        }
        if (input.action === 'gearMode') {
          return await saveModel(async () => {
            await outputPairing.put('default', input.mode);
            return json({ outputPairing: input.mode });
          });
        }
        const { provider, model } = input;
        const key = preferenceKey(provider, model);
        const agent = ctx.agents.get(input.sessionId);
        if (input.action === 'read') {
          return json({ ...await readLimits(agent, provider, model),
            effort: effort.get(key) ?? null, teamDefault: team.get('default') ?? null, outputPairing: readOutputPairing() });
        }
        if (input.action === 'gear') {
          return await saveModel(async () => {
            const currentAgent = ctx.agents.get(input.sessionId);
            const live = currentAgent?.model.current();
            if (live?.provider !== provider || live?.model !== model) {
              return json({ error: 'Model settings no longer match the selected session.' }, 409);
            }
            return json(await applyGear(currentAgent, provider, model, input.window));
          });
        }
        if (input.action === 'context' || input.action === 'output' || input.action === 'threshold') {
          return await saveModel(async () => {
            const currentAgent = ctx.agents.get(input.sessionId);
            const live = currentAgent?.model.current();
            if (live?.provider !== provider || live?.model !== model) {
              return json({ error: 'Model settings no longer match the selected session.' }, 409);
            }
            return json(await readLimits(currentAgent, provider, model, input));
          });
        }
        const live = agent?.model.current();
        if (live?.provider !== provider || live?.model !== model || (live.reasoningEffort ?? null) !== input.effort) {
          return json({ error: 'The reasoning level did not match the current session.' }, 409);
        }
        if (input.effort === null) await effort.delete(key);
        else await effort.put(key, input.effort);
        return json({});
      } catch (error) {
        if (error instanceof ContextWindowError) return json({ error: error.message }, 409);
        ctx.logger.warn(`Composer sliders: ${input.action} failed.`);
        return json({ error: 'DSH could not read or save the requested composer setting.' }, 500);
      }
    },
  }));
}
