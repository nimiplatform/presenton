import { createNimiLocalAppTextModel, collectNimiTextStream, type NimiGenerateTextRequest } from '@nimiplatform/sdk/ai';
import { createNimiLocalAppRuntimeScenarioJobClient } from '@nimiplatform/sdk/app';
import { observeNimiRuntimeScenarioJob } from '@nimiplatform/sdk/runtime';
import { ScenarioType } from '@nimiplatform/sdk/runtime/generated';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function reviveOutput(item: any) {
  if (item.type === 'reasoning-continuity') {
    const encoded = item.carrier.payload;
    if (typeof encoded !== 'string' || !encoded) throw new Error('Invalid presentation continuity payload');
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.toString('base64') !== encoded) throw new Error('Invalid presentation continuity encoding');
    return { ...item, carrier: { ...item.carrier, payload: bytes } };
  }
  return item;
}

function serializeOutput(item: any) {
  return item.type === 'reasoning-continuity'
    ? { ...item, carrier: { ...item.carrier, payload: Buffer.from(item.carrier.payload).toString('base64') } }
    : item;
}

async function imagePart(part: any, services: NimiElectronAppBusinessServices, signal: AbortSignal) {
  const url = typeof part.url === 'string' ? part.url : '';
  const dataUrl = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/s.exec(url);
  if (part.data || dataUrl) {
    const mimeType = dataUrl?.[1] ?? part.mimeType;
    if (!IMAGE_TYPES.has(mimeType)) throw new Error('Unsupported presentation input image type');
    const bytes = Buffer.from(part.data || dataUrl![2], 'base64');
    if (!bytes.length || bytes.length > 32 * 1024 * 1024) throw new Error('Invalid presentation input image size');
    const uploaded = await services.ai.artifacts.uploadStream({ body: bytes, mimeType, signal });
    signal.throwIfAborted();
    return { type: 'artifact-ref' as const, artifactId: uploaded.artifactId, mediaType: mimeType };
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('Invalid presentation input image URL; remote images must use https://');
  }
  return { type: 'file' as const, mediaType: part.mimeType || 'image/png', data: url };
}

// @nimi-authority: rule.nimi.sdks.feature-clients.local-app-text-behaviors
export async function consumePresentationAI(
  services: NimiElectronAppBusinessServices,
  operation: string,
  payload: any,
  signal: AbortSignal,
  delta: (text: string) => void,
) {
  signal.throwIfAborted();
  if (operation === 'text') {
    const messages = [];
    for (const message of payload.messages) {
      if (message.role === 'assistant') {
        messages.push({ role: 'assistant', content: [], turnItems: message.outputItems.map((output: any) => ({ type: 'output', output: reviveOutput(output) })) });
      } else if (message.role === 'tool') {
        messages.push({ role: 'tool', content: [], turnItems: [{ type: 'tool-result', toolResult: message.toolResult }] });
      } else {
        const content = [];
        for (const part of message.content) content.push(part.type === 'image' ? await imagePart(part, services, signal) : part);
        messages.push({ role: message.role, content });
      }
    }
    const model = createNimiLocalAppTextModel(services.ai, { slotId: 'main', executionMode: 'sync' });
    const input = {
      messages,
      tools: payload.tools,
      toolChoice: payload.toolChoice,
      responseFormat: payload.responseFormat,
      parameters: payload.parameters,
      signal,
    } as NimiGenerateTextRequest;
    const events = await model.streamText!(input);
    async function* observe() {
      for await (const event of events) {
        signal.throwIfAborted();
        if (event.type === 'text-delta') delta(event.text);
        yield event;
      }
    }
    const result = await collectNimiTextStream(observe());
    signal.throwIfAborted();
    return {
      text: result.text,
      toolCalls: result.toolCalls ?? [],
      outputItems: (result.outputItems ?? []).map(serializeOutput),
      finishReason: result.finishReason,
    };
  }
  if (operation === 'embed') {
    if (payload.purpose !== 'retrieval-document' && payload.purpose !== 'retrieval-query') {
      throw new Error('Invalid embedding retrieval purpose');
    }
    const result = await services.ai.scenario.execute(
      { type: 'text-embed', inputs: payload.inputs, purpose: payload.purpose },
      { selection: { slotId: 'embed' }, signal },
    );
    if (result.output.type !== 'text-embed' || !result.output.spaceId) {
      throw new Error('Nimi returned no valid embedding space');
    }
    return result.output;
  }
  if (operation === 'image') {
    const submitted = await services.ai.scenarioJobs.submit(
      {
        type: 'image-generate',
        prompt: String(payload.prompt ?? ''),
        negativePrompt: '',
        size: '',
        aspectRatio: '',
        quality: '',
        style: '',
      },
      { selection: { slotId: 'image' } },
    );
    signal.throwIfAborted();
    const observed = await observeNimiRuntimeScenarioJob({
      ai: createNimiLocalAppRuntimeScenarioJobClient(services.ai),
      jobId: submitted.job.jobId,
      scenarioType: ScenarioType.IMAGE_GENERATE,
      signal,
    });
    signal.throwIfAborted();
    const artifact = observed.artifacts[0];
    if (!artifact?.artifactId) throw new Error('Nimi image generation returned no owned artifact');
    const image = await services.ai.artifacts.read(artifact.artifactId);
    signal.throwIfAborted();
    if (!IMAGE_TYPES.has(image.mimeType) || !image.sizeBytes) throw new Error('Nimi returned an invalid image');
    return { data: Buffer.from(image.bytes).toString('base64'), mimeType: image.mimeType };
  }
  throw new Error('Unknown Presenton AI operation');
}
