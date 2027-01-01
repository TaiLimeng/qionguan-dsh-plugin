import { QgError } from './subjects.js';

export function resolveDefaultModel(ctx) {
  const llm = ctx.get('llm');
  const defaults = ctx.get('agentDefaultModel');
  if (!llm || typeof llm.stream !== 'function') throw new QgError('LLM_UNAVAILABLE', '当前 DSH 没有可用的 LLM 服务。');
  if (!defaults || typeof defaults.currentSelection !== 'function') throw new QgError('LLM_UNAVAILABLE', '当前 DSH 没有可用的默认模型配置。');
  const selection = defaults.currentSelection();
  if (!selection?.provider || !selection?.model) throw new QgError('LLM_UNAVAILABLE', '当前 DSH 默认模型未配置。');
  return { llm, selection };
}

/**
 * 通过 DSH 默认模型做一次请求，收集文本增量并返回 finish 类型。
 * 调用方自己负责解析/校验 JSON 与有限重试。provider/model 由当前 DSH 配置决定。
 */
export async function streamModelText(ctx, exec, options = {}) {
  const { llm, selection } = resolveDefaultModel(ctx);
  const maxTokens = Math.max(256, Math.min(12000, Number(options.maxTokens) || 4000));
  const temperature = typeof options.temperature === 'number' ? options.temperature : 0.25;
  const messages = options.messages || [{ role: 'user', content: [{ type: 'text', text: String(options.user ?? '') }] }];
  const request = {
    provider: selection.provider,
    model: selection.model,
    messages,
    maxTokens,
    temperature,
  };
  if (options.system) request.system = options.system;
  if (typeof options.reasoningEffort === 'string' && options.reasoningEffort) request.reasoningEffort = options.reasoningEffort;
  if (exec?.signal) request.signal = exec.signal;

  let textDeltas = '';
  const blockTexts = [];
  let finish = null;
  try {
    for await (const chunk of llm.stream(request)) {
      if (!chunk || typeof chunk !== 'object') continue;
      if (chunk.type === 'text-delta') textDeltas += chunk.text || '';
      else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') blockTexts[chunk.index] = chunk.block.text;
      else if (chunk.type === 'finish') finish = chunk.reason;
    }
  } catch (error) {
    if (exec?.signal?.aborted || error?.name === 'AbortError' || /aborted|canceled|cancelled/i.test(String(error?.message || ''))) {
      throw new QgError('ABORTED', '操作已取消。');
    }
    throw new QgError('LLM_FAILED', '模型调用失败：' + (error?.message || error));
  }
  if (finish?.kind === 'error') throw new QgError('LLM_FAILED', finish.failure?.message || '模型调用失败。');
  if (finish?.kind === 'aborted') throw new QgError('ABORTED', '模型调用已取消。');
  const text = textDeltas || blockTexts.filter(Boolean).join('\n');
  return {
    text,
    finishKind: finish?.kind || 'stop',
    provider: selection.provider,
    model: selection.model,
  };
}
