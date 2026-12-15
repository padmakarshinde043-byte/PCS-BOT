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
