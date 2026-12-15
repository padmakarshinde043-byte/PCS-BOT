import {
  DESIGN_ADVISOR_PRESETS,
  DESIGN_PRESETS,
  EXTRACTOR_PRESETS,
  SITE_FINDER_PRESETS,
  getPresetCodeByFormat,
} from '../data/presets';
import type { CodeOutputFormat } from '../types/bot';

export interface SseHandlers<TResult> {
  onStep?: (payload: {
    id: string;
    status: 'pending' | 'running' | 'done' | 'error';
    progress: number;
    detail?: string;
    timestamp: string;
  }) => void;
  onCode?: (payload: { code: string; tone: 'green' | 'blue' | 'red' }) => void;
  onFeed?: (payload: {
    timestamp: string;
    tag: string;
    message: string;
    dataPreview?: string;
    tone: 'green' | 'blue' | 'red';
  }) => void;
  onResult?: (result: TResult) => void;
  onError?: (message: string) => void;
}

function tryResolveLocalPreset<TResult>(
  endpoint: string,
  body: unknown,
  handlers: SseHandlers<TResult>,
): TResult | null {
  const payload = (body || {}) as { demoPresetId?: string; codeFormat?: CodeOutputFormat };
  if (!payload.demoPresetId) return null;
  const ts = new Date().toTimeString().slice(0, 8);

  if (endpoint === '/api/extract-stream') {
    const preset = EXTRACTOR_PRESETS.find((p) => p.id === payload.demoPresetId);
    if (!preset) return null;
    handlers.onStep?.({ id: 'connect', status: 'done', progress: 30, detail: 'Sample Loaded', timestamp: ts });
    handlers.onStep?.({ id: 'sniff', status: 'done', progress: 60, detail: `${preset.response.hygiene.totalRaw} raw rows`, timestamp: ts });
    handlers.onStep?.({ id: 'capture', status: 'done', progress: 85, detail: `${preset.response.rows.length} rows`, timestamp: ts });
    handlers.onStep?.({ id: 'hygiene', status: 'done', progress: 100, detail: 'Excel ready', timestamp: ts });
    handlers.onFeed?.({ timestamp: ts, tag: 'SAMPLE', message: 'Loaded static sample dataset', tone: 'green' });
    handlers.onResult?.(preset.response as unknown as TResult);
    return preset.response as unknown as TResult;
  }

  if (endpoint === '/api/analyze-design-stream') {
    const preset = DESIGN_PRESETS.find((p) => p.id === payload.demoPresetId);
    if (!preset) return null;
    const fmt = payload.codeFormat || 'html_css_js';
    const res = { ...preset.response, codeFormat: fmt, reusableCode: getPresetCodeByFormat(fmt) };
    handlers.onStep?.({ id: 'fetch', status: 'done', progress: 35, detail: 'Sample Loaded', timestamp: ts });
    handlers.onStep?.({ id: 'xray', status: 'done', progress: 70, detail: 'Assets scanned', timestamp: ts });
    handlers.onStep?.({ id: 'seo', status: 'done', progress: 90, detail: 'SEO ready', timestamp: ts });
    handlers.onStep?.({ id: 'codegen', status: 'done', progress: 100, detail: 'Ready', timestamp: ts });
    handlers.onFeed?.({ timestamp: ts, tag: 'SAMPLE', message: 'Loaded static X-Ray sample', tone: 'green' });
    handlers.onResult?.(res as unknown as TResult);
    return res as unknown as TResult;
  }

  if (endpoint === '/api/find-reference-sites-stream') {
    const preset = SITE_FINDER_PRESETS.find((p) => p.id === payload.demoPresetId);
    if (!preset) return null;
    handlers.onStep?.({ id: 'search', status: 'done', progress: 40, detail: `${preset.response.sites.length} sites`, timestamp: ts });
    handlers.onStep?.({ id: 'filter', status: 'done', progress: 70, detail: 'Validated', timestamp: ts });
    handlers.onStep?.({ id: 'verify', status: 'done', progress: 95, detail: 'Verified', timestamp: ts });
    handlers.onStep?.({ id: 'rank', status: 'done', progress: 100, detail: 'Ready', timestamp: ts });
    handlers.onFeed?.({ timestamp: ts, tag: 'SAMPLE', message: 'Loaded static reference sites sample', tone: 'green' });
    handlers.onResult?.(preset.response as unknown as TResult);
    return preset.response as unknown as TResult;
  }

  if (endpoint === '/api/design-advisor-stream') {
    const preset = DESIGN_ADVISOR_PRESETS.find((p) => p.id === payload.demoPresetId);
    if (!preset) return null;
    handlers.onStep?.({ id: 'load', status: 'done', progress: 35, detail: 'HTML loaded', timestamp: ts });
    handlers.onStep?.({ id: 'inspect', status: 'done', progress: 70, detail: 'Sections mapped', timestamp: ts });
    handlers.onStep?.({ id: 'advise', status: 'done', progress: 95, detail: 'Upgrades ready', timestamp: ts });
    handlers.onStep?.({ id: 'build', status: 'done', progress: 100, detail: 'Ready', timestamp: ts });
    handlers.onFeed?.({ timestamp: ts, tag: 'SAMPLE', message: 'Loaded static Design Advisor sample', tone: 'green' });
    handlers.onResult?.(preset.response as unknown as TResult);
    return preset.response as unknown as TResult;
  }

  return null;
}

export async function consumePostSse<TResult>(
  endpoint: string,
  body: unknown,
  handlers: SseHandlers<TResult>,
): Promise<TResult | null> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!response.ok || !response.body) {
    if (response.status === 404 || response.status === 405) {
      const localPreset = tryResolveLocalPreset(endpoint, body, handlers);
      if (localPreset) return localPreset;
      const staticMsg =
        'Live AI & scraping API requires a Node.js backend (not supported on static GitHub Pages). Use Sample buttons here, run on AI Studio / Cloud Run, or click Download .py to run locally.';
      handlers.onError?.(staticMsg);
      throw new Error(staticMsg);
    }

    let errText = `HTTP ${response.status} error.`;
    try {
      const json = await response.json();
      if (json?.error) errText = json.error;
    } catch {
      // ignore non-json error body
    }
    handlers.onError?.(errText);
    throw new Error(errText);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let finalResult: TResult | null = null;
  let streamError: string | null = null;

  const processBlock = (rawBlock: string) => {
    const lines = rawBlock.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }

    if (eventName === 'step') {
      handlers.onStep?.(parsed as Parameters<NonNullable<SseHandlers<TResult>['onStep']>>[0]);
    } else if (eventName === 'code') {
      handlers.onCode?.(parsed as Parameters<NonNullable<SseHandlers<TResult>['onCode']>>[0]);
    } else if (eventName === 'feed') {
      handlers.onFeed?.(parsed as Parameters<NonNullable<SseHandlers<TResult>['onFeed']>>[0]);
    } else if (eventName === 'result') {
      finalResult = parsed as TResult;
      handlers.onResult?.(finalResult);
    } else if (eventName === 'error') {
      const errObj = parsed as { error?: string };
      streamError = errObj.error || 'Stream processing error.';
      handlers.onError?.(streamError);
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const block = buffer.slice(0, sepIndex).trim();
      buffer = buffer.slice(sepIndex + 2);
      if (block) processBlock(block);
      sepIndex = buffer.indexOf('\n\n');
    }
  }

  if (buffer.trim()) {
    processBlock(buffer.trim());
  }

  if (streamError) {
    throw new Error(streamError);
  }

  return finalResult;
}
