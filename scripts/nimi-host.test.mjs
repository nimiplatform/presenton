import test from 'node:test';
import assert from 'node:assert/strict';
import { consumePresentationAI } from '../electron/nimi/ai.ts';
import { helperEnvironment, textOutputDiagnosticStage } from '../electron/nimi/backend.ts';

test('structured output diagnostics carry only public finite categories', () => {
  assert.equal(textOutputDiagnosticStage({ reasonCode: 'ai-output-invalid', reasonMetadata: {
    diagnostic_stage: 'text_json_schema_min_length', prompt: 'private', response: 'private' } }), 'text_json_schema_min_length');
  assert.equal(textOutputDiagnosticStage({ reasonCode: 'ai-output-invalid', reasonMetadata: { diagnostic_stage: 'private provider response' } }), undefined);
  assert.equal(textOutputDiagnosticStage({ reasonCode: 'other', reasonMetadata: { diagnostic_stage: 'text_json_schema_min_length' } }), undefined);
});

test('business helper environment excludes protected and provider credentials', () => {
  const names = ['NIMI_RUNTIME_ENDPOINT', 'NIMI_ACCESS_TOKEN', 'OPENAI_API_KEY'];
  const old = names.map((name) => process.env[name]);
  try {
    for (const name of names) process.env[name] = 'not-for-workers';
    const env = helperEnvironment();
    for (const name of names) assert.equal(env[name], undefined);
    assert.equal(env.PYTHONIOENCODING, 'utf-8');
    assert.equal(env.PYTHONUTF8, '1');
    assert.equal(env.PYTHONDONTWRITEBYTECODE, '1');
  } finally { names.forEach((name, index) => { if (old[index] === undefined) delete process.env[name]; else process.env[name] = old[index]; }); }
});

test('each operation requests only its own model and propagates rejection', async () => {
  const calls = [];
  const refused = new Error('Model unavailable');
  const capture = (selection) => { calls.push(selection); throw refused; };
  const ai = {
    text: { streamTurn: (input) => capture(input.selection) },
    scenario: { execute: (_spec, options) => capture(options.selection) },
    scenarioJobs: { submit: (_spec, options) => capture(options.selection) },
  };
  for (const [operation, payload] of [
    ['text', { messages: [{ role: 'user', content: [{ type: 'text', text: 'Draft a slide' }] }] }],
    ['embed', { purpose: 'retrieval-query', inputs: ['icon'] }],
    ['image', { prompt: 'Draw a flower' }],
  ]) {
    await assert.rejects(consumePresentationAI({ ai }, operation, payload, new AbortController().signal, () => {}), /Model unavailable/);
  }
  assert.deepEqual(calls, [{ slotId: 'main' }, { slotId: 'embed' }, { slotId: 'image' }]);
});
