import express, { type Response } from 'express';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  extractDesignArtifacts,
  extractJsonRecords,
  extractPageSectionsSummary,
  extractPdfLinks,
  parseHtmlTables,
  runDataHygiene,
  toEnglishDigits,
  validatePortalUrl,
} from './src/utils/botHelpers';
import {
  DESIGN_ADVISOR_PRESETS,
  DESIGN_PRESETS,
  EXTRACTOR_PRESETS,
  SITE_FINDER_PRESETS,
  getPresetCodeByFormat,
} from './src/data/presets';
import type {
  CodeOutputFormat,
  DataExtractRequest,
  DataExtractResponse,
  DesignAdvisorResponse,
  DesignAnalysisResult,
  ExtractionStepLog,
  GroundedSourceLink,
  LiveStepStatus,
  LiveTone,
  ReferenceSiteItem,
  SiteFinderRegion,
  SiteFinderResponse,
  SiteFinderStyle,
} from './src/types/bot';

dotenv.config();

const PORT = 3000;
const MODEL_ID = 'gemini-4-hydrogen';

function getServerGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function nowStamp(): string {
  return new Date().toTimeString().slice(0, 8);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function initSse(res: Response) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
}

function sendSse(res: Response, event: string, payload: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function emitStep(
  res: Response,
  id: string,
  status: LiveStepStatus,
  progress: number,
  detail?: string,
) {
  sendSse(res, 'step', {
    id,
    status,
    progress,
    detail: detail ? toEnglishDigits(detail) : undefined,
    timestamp: nowStamp(),
  });
}

function emitCode(res: Response, code: string, tone: LiveTone = 'blue') {
  sendSse(res, 'code', { code: toEnglishDigits(code), tone });
}

function emitFeed(
  res: Response,
  tag: string,
  message: string,
  tone: LiveTone,
  dataPreview?: string,
) {
  sendSse(res, 'feed', {
    timestamp: nowStamp(),
    tag,
    message: toEnglishDigits(message),
    dataPreview: dataPreview ? toEnglishDigits(dataPreview) : undefined,
    tone,
  });
}

async function fetchPublicResource(url: string): Promise<{
  bodyText: string;
  contentType: string;
  status: number;
  finalUrl: string;
}> {
  const response = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'application/json, text/html, application/xhtml+xml, application/xml;q=0.9, */*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`Target returned HTTP ${response.status}. Try another URL or run local pcs_super_bot.py.`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const bodyText = await response.text();
  return {
    bodyText,
    contentType,
    status: response.status,
    finalUrl: response.url || url,
  };
}

function summarizeRowPreview(row: Record<string, string>): string {
  return Object.entries(row)
    .filter(([k]) => k !== 'Status')
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${v}`)
    .join(' | ');
}

function extractJsonBlock(rawText: string): string {
  const trimmed = (rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

async function checkSiteReachable(
  rawUrl: string,
): Promise<{ liveStatus: 'live' | 'unreachable'; httpCode?: number }> {
  const check = validatePortalUrl(rawUrl);
  if (!check.valid) return { liveStatus: 'unreachable' };
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
  };
  try {
    const headRes = await fetch(check.normalizedUrl, {
      method: 'HEAD',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(4500),
    });
    if (headRes.status >= 200 && headRes.status < 405) {
      return { liveStatus: 'live', httpCode: headRes.status };
    }
    if (headRes.status === 405 || headRes.status === 403) {
      const getRes = await fetch(check.normalizedUrl, {
        method: 'GET',
        headers,
        redirect: 'follow',
        signal: AbortSignal.timeout(4500),
      });
      // 403/429 still indicates a live host behind bot protection
      if (getRes.status >= 200 && getRes.status < 430) {
        return { liveStatus: 'live', httpCode: getRes.status };
      }
      return { liveStatus: 'unreachable', httpCode: getRes.status };
    }
    return { liveStatus: 'unreachable', httpCode: headRes.status };
  } catch {
    return { liveStatus: 'unreachable' };
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/python-bundle', (_req, res) => {
    try {
      const pyPath = path.resolve(process.cwd(), 'pcs_super_bot.py');
      const reqPath = path.resolve(process.cwd(), 'requirements.txt');
      const batPath = path.resolve(process.cwd(), 'PCS_SUPER_BOT.bat');
      const pythonCode = fs.existsSync(pyPath) ? fs.readFileSync(pyPath, 'utf-8') : '';
      const requirementsTxt = fs.existsSync(reqPath) ? fs.readFileSync(reqPath, 'utf-8') : '';
      const launcherBat = fs.existsSync(batPath) ? fs.readFileSync(batPath, 'utf-8') : '';
      res.json({ pythonCode, requirementsTxt, launcherBat });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to read Python bundle.' });
    }
  });

  // -------------------------------------------------------------------------
  // Mode 1 SSE Live Stream
  // -------------------------------------------------------------------------
  app.post('/api/extract-stream', async (req, res) => {
    initSse(res);
    const body = (req.body || {}) as Partial<DataExtractRequest>;

    try {
      if (body.demoPresetId) {
        const preset = EXTRACTOR_PRESETS.find((p) => p.id === body.demoPresetId);
        if (preset) {
          emitStep(res, 'connect', 'running', 15, preset.url);
          emitCode(res, `const ctx = await chromium.launchPersistentContext("./pcs_browser_session");`, 'blue');
          emitCode(res, `await page.goto("${preset.url}", { waitUntil: "networkidle" });`, 'blue');
          emitFeed(res, 'CONNECT', `Connected -> ${preset.url}`, 'blue');
          await sleep(200);
          emitStep(res, 'connect', 'done', 30, 'HTTP 200 OK');

          emitStep(res, 'sniff', 'running', 45, 'Scanning JSON & HTML tables');
          emitCode(res, `page.on("response", r => r.headers()["content-type"]?.includes("json"));`, 'green');
          emitFeed(res, 'SNIFFER', 'Captured JSON API & <table> elements', 'green');
          await sleep(200);
          emitStep(res, 'sniff', 'done', 60, `${preset.response.hygiene.totalRaw} raw rows found`);

          emitStep(res, 'capture', 'running', 72, 'Streaming rows...');
          emitCode(res, `const rows = parseHtmlTables(html).concat(extractJsonRecords(payload));`, 'blue');
          for (let i = 0; i < preset.response.rows.length; i++) {
            const row = preset.response.rows[i];
            emitFeed(
              res,
              `ROW #${i + 1}`,
              'Captured',
              'green',
              summarizeRowPreview(row),
            );
            await sleep(100);
          }
          emitStep(res, 'capture', 'done', 85, `${preset.response.rows.length} rows collected`);

          emitStep(res, 'hygiene', 'running', 92, 'Validating UDISE, Mobile & duplicates');
          emitCode(res, `const { cleanRows, hygiene } = runDataHygiene(rawRows);`, 'green');
          if (preset.response.hygiene.duplicatesRemoved > 0) {
            emitFeed(
              res,
              'DEDUPE',
              `Removed ${preset.response.hygiene.duplicatesRemoved} duplicate row(s)`,
              'red',
            );
          }
          emitFeed(
            res,
            'HYGIENE',
            `Valid: ${preset.response.hygiene.validRows} | Invalid UDISE: ${preset.response.hygiene.invalidUdise} | Invalid Mobile: ${preset.response.hygiene.invalidMobile}`,
            preset.response.hygiene.invalidUdise > 0 || preset.response.hygiene.invalidMobile > 0
              ? 'red'
              : 'green',
          );
          await sleep(150);
          emitStep(res, 'hygiene', 'done', 100, 'Excel ready');

          sendSse(res, 'result', preset.response);
          res.end();
          return;
        }
      }

      const urlCheck = validatePortalUrl(body.url || '');
      if (!urlCheck.valid) {
        emitStep(res, 'connect', 'error', 0, urlCheck.error);
        emitFeed(res, 'ERROR', urlCheck.error || 'Invalid URL', 'red');
        sendSse(res, 'error', { error: urlCheck.error });
        res.end();
        return;
      }

      const command = toEnglishDigits(
        (body.command || '').trim() || 'Extract all structured table records from this page',
      );
      const logs: ExtractionStepLog[] = [
        { timestamp: nowStamp(), message: `Target: ${urlCheck.normalizedUrl}` },
      ];

      emitStep(res, 'connect', 'running', 15, urlCheck.normalizedUrl);
      emitCode(res, `const res = await fetch("${urlCheck.normalizedUrl}", { redirect: "follow" });`, 'blue');
      emitFeed(res, 'CONNECT', `Fetching ${urlCheck.normalizedUrl}`, 'blue');

      const { bodyText, contentType, status, finalUrl } = await fetchPublicResource(urlCheck.normalizedUrl);
      emitCode(res, `// HTTP ${status} | ${contentType || 'text/html'} | ${bodyText.length} bytes`, 'green');
      emitFeed(res, `HTTP ${status}`, `Loaded ${bodyText.length} bytes`, 'green');
      emitStep(res, 'connect', 'done', 30, `HTTP ${status} OK`);

      emitStep(res, 'sniff', 'running', 45, 'Scanning JSON, tables & PDFs');
      let rawRows: Record<string, string>[] = [];
      let pdfLinks: string[] = [];
      let strategySummary = '';

      if (contentType.includes('application/json') && body.enableJsonSniffer !== false) {
        emitCode(res, `const payload = JSON.parse(bodyText); extractJsonRecords(payload);`, 'green');
        emitFeed(res, 'SNIFFER', 'Direct JSON API detected', 'green');
        const parsedJson = JSON.parse(bodyText);
        rawRows = extractJsonRecords(parsedJson);
        strategySummary = `Extracted ${rawRows.length} rows from JSON API.`;
        logs.push({ timestamp: nowStamp(), message: `JSON API: ${rawRows.length} rows.` });
      } else {
        emitCode(res, `const tables = parseHtmlTables(html);`, 'blue');
        pdfLinks = extractPdfLinks(bodyText, finalUrl);
        if (pdfLinks.length > 0) {
          emitFeed(res, 'PDF', `Found ${pdfLinks.length} PDF link(s)`, 'blue', pdfLinks[0]);
        }
        rawRows = parseHtmlTables(bodyText).slice(0, 150);

        if (rawRows.length > 0) {
          emitFeed(res, 'TABLE', `Parsed ${rawRows.length} rows from HTML tables`, 'green');
          strategySummary = `Extracted ${rawRows.length} rows from HTML tables.`;
          logs.push({ timestamp: nowStamp(), message: `HTML tables: ${rawRows.length} rows.` });
        } else {
          emitCode(res, `await ai.interactions.create({ model: "${MODEL_ID}", format: "json" });`, 'blue');
          emitFeed(res, 'AI EXTRACT', 'Extracting structured rows from page text...', 'blue');
          const ai = getServerGeminiClient();
          const textSample = bodyText
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 18000);

          const interaction = await ai.interactions.create({
            model: MODEL_ID,
            input: `URL: ${finalUrl}\nCommand: "${command}"\n\nExtract real structured records in clear English using ASCII digits (0-9) only:\n\n${textSample}`,
            system_instruction:
              'You are a precise web data extractor. Reply in concise English using ASCII digits (0-9) only. Never invent fake records.',
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  strategySummaryMarathi: { type: 'string' },
                  columns: { type: 'array', items: { type: 'string' } },
                  rows: {
                    type: 'array',
                    items: {
                      type: 'array',
                      items: { type: 'string' },
                    },
                  },
                },
                required: ['strategySummaryMarathi', 'columns', 'rows'],
              },
            },
          });

          const parsed = JSON.parse(interaction.output_text || '{}') as {
            strategySummaryMarathi?: string;
            columns?: string[];
            rows?: string[][];
          };
          const cols =
            Array.isArray(parsed.columns) && parsed.columns.length > 0
              ? parsed.columns.map((c) => toEnglishDigits(c))
              : ['Record'];
          const aiRows = Array.isArray(parsed.rows) ? parsed.rows : [];
          rawRows = aiRows.map((arr) => {
            const rec: Record<string, string> = {};
            cols.forEach((col, i) => {
              rec[col] = arr[i] !== undefined ? toEnglishDigits(String(arr[i])) : '';
            });
            return rec;
          });
          strategySummary = toEnglishDigits(
            parsed.strategySummaryMarathi || `Extracted ${rawRows.length} rows via AI.`,
          );
        }
      }
      emitStep(res, 'sniff', 'done', 60, `${rawRows.length} raw rows found`);

      emitStep(res, 'capture', 'running', 75, 'Capturing rows');
      const previewSlice = rawRows.slice(0, 6);
      for (let i = 0; i < previewSlice.length; i++) {
        emitFeed(
          res,
          `ROW #${i + 1}`,
          'Captured',
          'green',
          summarizeRowPreview(previewSlice[i]),
        );
      }
      emitStep(res, 'capture', 'done', 85, `${rawRows.length} rows collected`);

      emitStep(res, 'hygiene', 'running', 92, 'Validating UDISE, Mobile & duplicates');
      emitCode(res, `const { cleanRows, hygiene } = runDataHygiene(rawRows);`, 'green');
      const { cleanRows, hygiene } = runDataHygiene(rawRows);

      if (hygiene.duplicatesRemoved > 0) {
        emitFeed(res, 'DEDUPE', `Removed ${hygiene.duplicatesRemoved} duplicate(s)`, 'red');
      }
      emitFeed(
        res,
        'HYGIENE',
        `Valid: ${hygiene.validRows} | Invalid UDISE: ${hygiene.invalidUdise} | Invalid Mobile: ${hygiene.invalidMobile}`,
        hygiene.invalidUdise > 0 || hygiene.invalidMobile > 0 ? 'red' : 'green',
      );
      logs.push({
        timestamp: nowStamp(),
        message: `Clean: ${hygiene.validRows} rows, ${hygiene.duplicatesRemoved} duplicates removed.`,
      });
      emitStep(res, 'hygiene', 'done', 100, 'Excel ready');

      const columns = cleanRows.length > 0 ? Array.from(new Set(cleanRows.flatMap((r) => Object.keys(r)))) : [];
      const payload: DataExtractResponse = {
        sourceUrl: finalUrl,
        strategySummaryMarathi: toEnglishDigits(strategySummary),
        columns,
        rows: cleanRows,
        hygiene,
        pdfLinks,
        logs,
        modeNote: 'live',
      };
      sendSse(res, 'result', payload);
      res.end();
    } catch (error) {
      const msg = toEnglishDigits(
        error instanceof Error ? error.message : 'Extraction failed.',
      );
      emitFeed(res, 'ERROR', msg, 'red');
      sendSse(res, 'error', { error: msg });
      res.end();
    }
  });

  // Legacy JSON endpoint
  app.post('/api/extract', async (req, res) => {
    try {
      const body = (req.body || {}) as Partial<DataExtractRequest>;
      if (body.demoPresetId) {
        const preset = EXTRACTOR_PRESETS.find((p) => p.id === body.demoPresetId);
        if (preset) {
          res.json(preset.response);
          return;
        }
      }
      const urlCheck = validatePortalUrl(body.url || '');
      if (!urlCheck.valid) {
        res.status(400).json({ error: urlCheck.error });
        return;
      }
      const { bodyText, contentType, finalUrl } = await fetchPublicResource(urlCheck.normalizedUrl);
      const rawRows = contentType.includes('application/json')
        ? extractJsonRecords(JSON.parse(bodyText))
        : parseHtmlTables(bodyText).slice(0, 150);
      const { cleanRows, hygiene } = runDataHygiene(rawRows);
      const columns = cleanRows.length > 0 ? Array.from(new Set(cleanRows.flatMap((r) => Object.keys(r)))) : [];
      res.json({
        sourceUrl: finalUrl,
        strategySummaryMarathi: `Extracted ${cleanRows.length} clean rows.`,
        columns,
        rows: cleanRows,
        hygiene,
        pdfLinks: extractPdfLinks(bodyText, finalUrl),
        logs: [{ timestamp: nowStamp(), message: `${cleanRows.length} rows ready.` }],
        modeNote: 'live',
      });
    } catch (error) {
      res.status(500).json({
        error: toEnglishDigits(error instanceof Error ? error.message : 'Extraction error.'),
      });
    }
  });

  // Google Sheets Webhook Proxy
  app.post('/api/google-sheets-push', async (req, res) => {
    try {
      const { webhookUrl, columns, rows } = (req.body || {}) as {
        webhookUrl?: string;
        columns?: string[];
        rows?: Record<string, string>[];
      };
      const urlCheck = validatePortalUrl(webhookUrl || '');
      if (!urlCheck.valid) {
        res.status(400).json({ error: urlCheck.error || 'Enter a valid Webhook URL.' });
        return;
      }
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(400).json({ error: 'At least 1 row is required.' });
        return;
      }

      const pushRes = await fetch(urlCheck.normalizedUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          columns: columns || [],
          rows,
          uploadedAt: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (!pushRes.ok) {
        throw new Error(`Webhook returned HTTP ${pushRes.status}.`);
      }

      res.json({ ok: true, status: pushRes.status });
    } catch (error) {
      res.status(500).json({
        error: toEnglishDigits(
          error instanceof Error ? error.message : 'Google Sheets upload failed.',
        ),
      });
    }
  });

  // -------------------------------------------------------------------------
  // Mode 2 SSE Live Stream
  // -------------------------------------------------------------------------
  app.post('/api/analyze-design-stream', async (req, res) => {
    initSse(res);
    const body = (req.body || {}) as {
      url?: string;
      command?: string;
      codeFormat?: CodeOutputFormat;
      demoPresetId?: string;
    };
    const codeFormat: CodeOutputFormat = body.codeFormat || 'html_css_js';

    try {
      if (body.demoPresetId) {
        const preset = DESIGN_PRESETS.find((p) => p.id === body.demoPresetId);
        if (preset) {
          const finalPayload: DesignAnalysisResult = {
            ...preset.response,
            codeFormat,
            reusableCode: getPresetCodeByFormat(codeFormat),
          };

          emitStep(res, 'fetch', 'running', 18, preset.url);
          emitCode(res, `await page.setViewportSize({ width: 1440, height: 900 });`, 'blue');
          emitCode(res, `await page.goto("${preset.url}", { waitUntil: "networkidle" });`, 'blue');
          emitFeed(res, 'FETCH', 'Desktop (1440px) & Mobile (390px) snapshot started', 'blue');
          await sleep(200);
          emitStep(res, 'fetch', 'done', 35, 'HTTP 200 OK');

          emitStep(res, 'xray', 'running', 52, 'Scanning Scripts, CSS & SVGs');
          emitCode(res, `const { scripts, colors, keyframes, svgs } = extractDesignArtifacts(html);`, 'green');
          for (const item of finalPayload.techStack) {
            emitFeed(res, 'TECH', `${item.technology} (${item.category})`, 'green', item.roleMarathi);
            await sleep(100);
          }
          emitStep(res, 'xray', 'done', 72, `${finalPayload.colors.length} colors, ${finalPayload.svgs.length} SVGs`);

          emitStep(res, 'seo', 'running', 84, 'Checking Title, H1 & Image Alt');
          emitCode(res, `auditSeo({ h1: ${finalPayload.seoMetrics.h1Count}, missingAlt: ${finalPayload.seoMetrics.missingAltCount} });`, 'blue');
          emitFeed(
            res,
            'SEO',
            `Title: ${finalPayload.seoMetrics.titleLength} ch | H1: ${finalPayload.seoMetrics.h1Count} | Missing Alt: ${finalPayload.seoMetrics.missingAltCount}`,
            finalPayload.seoMetrics.missingAltCount > 0 ? 'red' : 'green',
          );
          await sleep(160);
          emitStep(res, 'seo', 'done', 92, 'SEO audit complete');

          emitStep(res, 'codegen', 'running', 96, `Generating ${codeFormat}`);
          emitCode(res, `generateComponent({ format: "${codeFormat}", tokensCss: true });`, 'green');
          emitFeed(res, 'CODEGEN', `Generated ${codeFormat} & tokens.css`, 'green');
          await sleep(140);
          emitStep(res, 'codegen', 'done', 100, 'Ready');

          sendSse(res, 'result', finalPayload);
          res.end();
          return;
        }
      }

      const urlCheck = validatePortalUrl(body.url || '');
      if (!urlCheck.valid) {
        emitStep(res, 'fetch', 'error', 0, urlCheck.error);
        emitFeed(res, 'ERROR', urlCheck.error || 'Invalid URL', 'red');
        sendSse(res, 'error', { error: urlCheck.error });
        res.end();
        return;
      }

      const command = toEnglishDigits(
        (body.command || '').trim() ||
          'Analyze tech stack, JS logic, API calls, CSS animations, and extract reusable header code',
      );
      const formatLabel =
        codeFormat === 'tailwind'
          ? 'Tailwind CSS (HTML + Tailwind utility classes)'
          : codeFormat === 'react_tsx'
          ? 'React Component (TypeScript JSX)'
          : 'Clean HTML5 + CSS3 + Vanilla JS';

      emitStep(res, 'fetch', 'running', 18, urlCheck.normalizedUrl);
      emitCode(res, `const res = await fetch("${urlCheck.normalizedUrl}");`, 'blue');
      const { bodyText: html, status, finalUrl } = await fetchPublicResource(urlCheck.normalizedUrl);
      emitFeed(res, `HTTP ${status}`, `Loaded ${html.length} bytes`, 'green');
      emitStep(res, 'fetch', 'done', 35, `HTTP ${status} OK`);

      emitStep(res, 'xray', 'running', 50, 'Scanning DOM, CSS & SVGs');
      emitCode(res, `const artifacts = extractDesignArtifacts(html, "${finalUrl}");`, 'green');
      const artifacts = extractDesignArtifacts(html, finalUrl);
      emitFeed(
        res,
        'ASSETS',
        `JS: ${artifacts.scripts.length} | CSS: ${artifacts.stylesheets.length} | Colors: ${artifacts.colors.length} | SVGs: ${artifacts.svgs.length}`,
        'blue',
        artifacts.colors.slice(0, 5).map((c) => c.color).join(' · '),
      );
      emitStep(res, 'xray', 'done', 68, `${artifacts.scripts.length} scripts, ${artifacts.colors.length} colors`);

      emitStep(res, 'seo', 'running', 78, 'Auditing SEO & Alt tags');
      emitFeed(
        res,
        'SEO',
        `Title: ${artifacts.seoMetrics.titleLength} ch | H1: ${artifacts.seoMetrics.h1Count} | Missing Alt: ${artifacts.seoMetrics.missingAltCount}/${artifacts.seoMetrics.totalImages}`,
        artifacts.seoMetrics.missingAltCount > 0 ? 'red' : 'green',
      );
      emitStep(res, 'seo', 'done', 84, 'SEO metrics collected');

      emitStep(res, 'codegen', 'running', 90, `Generating ${codeFormat}`);
      emitCode(res, `await ai.interactions.create({ model: "${MODEL_ID}", target: "${codeFormat}" });`, 'blue');

      const ai = getServerGeminiClient();
      const promptInput = JSON.stringify(
        {
          url: finalUrl,
          httpStatus: status,
          command,
          targetCodeFormat: formatLabel,
          title: artifacts.title,
          metaGenerator: artifacts.metaGenerator,
          seoMetrics: artifacts.seoMetrics,
          scripts: artifacts.scripts,
          stylesheets: artifacts.stylesheets,
          keyframes: artifacts.keyframes,
          mediaQueries: artifacts.mediaQueries,
          colors: artifacts.colors,
          fonts: artifacts.fonts,
          headerHtml: artifacts.headerHtml,
          bodyTextSample: artifacts.bodyTextSample,
        },
        null,
        2,
      ).slice(0, 28000);

      const interaction = await ai.interactions.create({
        model: MODEL_ID,
        input: `Website technical details:\n${promptInput}\n\nCommand: "${command}"\nTarget Code Format: ${formatLabel}\n\nRespond in brief, clear, direct English using ASCII digits (0-9) only. Keep each field concise.`,
        system_instruction:
          'You are a senior Full-Stack Web Architect, CSS Design Analyst, and SEO Auditor. Reply in short, direct English with ASCII digits (0-9) only.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              overviewMarathi: { type: 'string' },
              techStack: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    technology: { type: 'string' },
                    category: { type: 'string' },
                    roleMarathi: { type: 'string' },
                  },
                  required: ['technology', 'category', 'roleMarathi'],
                },
              },
              jsLogicMarathi: { type: 'string' },
              apiNetworkMarathi: { type: 'string' },
              cssAnimationMarathi: { type: 'string' },
              responsiveMobileMarathi: { type: 'string' },
              seoPerformanceMarathi: { type: 'string' },
              reusableCode: {
                type: 'object',
                properties: {
                  html: { type: 'string' },
                  css: { type: 'string' },
                  js: { type: 'string' },
                },
                required: ['html', 'css', 'js'],
              },
            },
            required: [
              'overviewMarathi',
              'techStack',
              'jsLogicMarathi',
              'apiNetworkMarathi',
              'cssAnimationMarathi',
              'responsiveMobileMarathi',
              'seoPerformanceMarathi',
              'reusableCode',
            ],
          },
        },
      });

      const parsed = JSON.parse(interaction.output_text || '{}') as Omit<
        DesignAnalysisResult,
        | 'sourceUrl'
        | 'pageTitle'
        | 'codeFormat'
        | 'seoMetrics'
        | 'colors'
        | 'fonts'
        | 'keyframes'
        | 'mediaQueries'
        | 'svgs'
        | 'networkCalls'
        | 'modeNote'
      >;

      const networkCalls = [
        ...artifacts.stylesheets.map((href) => ({ url: href, type: 'stylesheet', status: '200' })),
        ...artifacts.scripts
          .filter((s) => s.src !== 'inline')
          .map((s) => ({ url: s.src, type: 'script', status: '200' })),
      ].slice(0, 30);

      const techStack = Array.isArray(parsed.techStack)
        ? parsed.techStack.map((item) => ({
            technology: toEnglishDigits(item.technology),
            category: toEnglishDigits(item.category),
            roleMarathi: toEnglishDigits(item.roleMarathi),
          }))
        : [];

      const result: DesignAnalysisResult = {
        sourceUrl: finalUrl,
        pageTitle: toEnglishDigits(artifacts.title),
        codeFormat,
        overviewMarathi: toEnglishDigits(parsed.overviewMarathi || ''),
        techStack,
        jsLogicMarathi: toEnglishDigits(parsed.jsLogicMarathi || ''),
        apiNetworkMarathi: toEnglishDigits(parsed.apiNetworkMarathi || ''),
        cssAnimationMarathi: toEnglishDigits(parsed.cssAnimationMarathi || ''),
        responsiveMobileMarathi: toEnglishDigits(parsed.responsiveMobileMarathi || ''),
        seoPerformanceMarathi: toEnglishDigits(parsed.seoPerformanceMarathi || ''),
        seoMetrics: artifacts.seoMetrics,
        colors: artifacts.colors,
        fonts: artifacts.fonts,
        keyframes: artifacts.keyframes,
        mediaQueries: artifacts.mediaQueries,
        svgs: artifacts.svgs,
        networkCalls,
        reusableCode: parsed.reusableCode || { html: '', css: '', js: '' },
        modeNote: 'live',
      };

      emitFeed(res, 'DONE', `Analyzed ${techStack.length} technologies`, 'green');
      emitStep(res, 'codegen', 'done', 100, 'Ready');
      sendSse(res, 'result', result);
      res.end();
    } catch (error) {
      const msg = toEnglishDigits(
        error instanceof Error ? error.message : 'Design analysis failed.',
      );
      emitFeed(res, 'ERROR', msg, 'red');
      sendSse(res, 'error', { error: msg });
      res.end();
    }
  });

  // -------------------------------------------------------------------------
  // Mode 3 SSE Live Stream: Reference Site Finder (Google Search Grounding)
  // -------------------------------------------------------------------------
  app.post('/api/find-reference-sites-stream', async (req, res) => {
    initSse(res);
    const body = (req.body || {}) as {
      query?: string;
      region?: SiteFinderRegion;
      style?: SiteFinderStyle;
      demoPresetId?: string;
    };

    try {
      if (body.demoPresetId) {
        const preset = SITE_FINDER_PRESETS.find((p) => p.id === body.demoPresetId);
        if (preset) {
          emitStep(res, 'search', 'running', 20, preset.query);
          emitCode(
            res,
            `await ai.interactions.create({ model: "${MODEL_ID}", tools: [{ type: "google_search" }] });`,
            'blue',
          );
          emitFeed(res, 'SEARCH', `Query: ${preset.query} (${preset.response.region.toUpperCase()})`, 'blue');
          await sleep(180);
          emitStep(res, 'search', 'done', 40, `${preset.response.sites.length} candidates found`);

          emitStep(res, 'filter', 'running', 58, 'Extracting domains & color profiles');
          emitCode(res, `const sites = parseReferenceSites(interaction.output_text);`, 'green');
          for (const site of preset.response.sites) {
            emitFeed(res, 'SITE', `${site.name} (${site.designScore}/100)`, 'green', site.url);
            await sleep(90);
          }
          emitStep(res, 'filter', 'done', 75, `${preset.response.sites.length} unique URLs`);

          emitStep(res, 'verify', 'running', 88, 'Checking live HTTP status');
          emitCode(res, `await Promise.all(sites.map(s => checkSiteReachable(s.url)));`, 'blue');
          emitFeed(
            res,
            'VERIFY',
            `${preset.response.sites.length}/${preset.response.sites.length} sites verified live (HTTP 200)`,
            'green',
          );
          await sleep(150);
          emitStep(res, 'verify', 'done', 95, 'All links verified');

          emitStep(res, 'rank', 'done', 100, 'Ready');
          sendSse(res, 'result', preset.response);
          res.end();
          return;
        }
      }

      const rawQuery = (body.query || '').trim();
      if (!rawQuery) {
        emitStep(res, 'search', 'error', 0, 'Enter a website category');
        sendSse(res, 'error', { error: 'Enter a website type or keyword (e.g. Hospital, Clinic, School).' });
        res.end();
        return;
      }

      const region: SiteFinderRegion = body.region === 'global' ? 'global' : 'india';
      const style: SiteFinderStyle =
        body.style === 'modern' || body.style === 'minimal' || body.style === 'bold' ? body.style : 'any';

      emitStep(res, 'search', 'running', 18, rawQuery);
      emitCode(
        res,
        `await ai.interactions.create({ model: "${MODEL_ID}", tools: [{ type: "google_search" }] });`,
        'blue',
      );
      emitFeed(res, 'SEARCH', `Searching live web for "${toEnglishDigits(rawQuery)}" (${region})`, 'blue');

      const ai = getServerGeminiClient();
      const regionHint =
        region === 'india'
          ? 'Prioritize top real Indian websites alongside 2-3 world-class global benchmarks.'
          : 'Select top real global benchmark websites recognized for strong UX and visual design.';
      const styleHint =
        style === 'any'
          ? 'Include clean, modern, high-craft websites.'
          : `Focus on ${style} visual design style.`;

      const searchInteraction = await ai.interactions.create({
        model: MODEL_ID,
        tools: [{ type: 'google_search' }],
        store: false,
        system_instruction:
          'You are a Web Design Research Curator. The user may type a website category in Marathi, Hindi, or English (e.g. "दवाखाना" means Hospital/Clinic, "शाळा" means School). Use Google Search to find 6 to 8 real, live, well-designed official websites in that category. Return ONLY a raw JSON object (no prose outside JSON) in concise English using ASCII digits (0-9) only. Never invent fake or placeholder domains.',
        input: `Category input: "${rawQuery}"
Region focus: ${regionHint}
Style focus: ${styleHint}

Return strictly valid JSON with this exact shape:
{
  "normalizedCategory": "Short English category name",
  "sites": [
    {
      "name": "Official Website Name",
      "url": "https://official-domain.com/",
      "styleTag": "2-word design style",
      "bestSection": "Best UI section to inspect (max 6 words)",
      "primaryColors": ["#HEX1", "#HEX2", "#HEX3"],
      "designScore": 92,
      "highlight": "One short concise sentence about what makes the design great."
    }
  ]
}`,
      });

      const sourcesMap = new Map<string, GroundedSourceLink>();
      for (const step of searchInteraction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && !sourcesMap.has(ann.url)) {
                  sourcesMap.set(ann.url, {
                    url: ann.url,
                    title: ann.title ? toEnglishDigits(ann.title) : undefined,
                  });
                }
              }
            }
          }
        }
      }
      const sources = Array.from(sourcesMap.values()).slice(0, 10);
      emitStep(res, 'search', 'done', 42, `${sources.length} web citations collected`);

      emitStep(res, 'filter', 'running', 56, 'Parsing & validating domains');
      emitCode(res, `const parsed = JSON.parse(extractJsonBlock(interaction.output_text));`, 'green');

      let parsedData: {
        normalizedCategory?: string;
        sites?: Array<Partial<ReferenceSiteItem>>;
      } = {};

      try {
        parsedData = JSON.parse(extractJsonBlock(searchInteraction.output_text || '{}'));
      } catch {
        // Fallback structuring pass if search response included prose
        const structInteraction = await ai.interactions.create({
          model: MODEL_ID,
          store: false,
          input: `Extract the list of real websites from the following research notes into JSON:\n\n${(searchInteraction.output_text || '').slice(0, 12000)}`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                normalizedCategory: { type: 'string' },
                sites: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      url: { type: 'string' },
                      styleTag: { type: 'string' },
                      bestSection: { type: 'string' },
                      primaryColors: { type: 'array', items: { type: 'string' } },
                      designScore: { type: 'integer' },
                      highlight: { type: 'string' },
                    },
                    required: ['name', 'url', 'styleTag', 'bestSection', 'primaryColors', 'designScore', 'highlight'],
                  },
                },
              },
              required: ['normalizedCategory', 'sites'],
            },
          },
        });
        parsedData = JSON.parse(structInteraction.output_text || '{}');
      }

      const rawSites = Array.isArray(parsedData.sites) ? parsedData.sites : [];
      const dedupedSites: ReferenceSiteItem[] = [];
      const seenDomains = new Set<string>();

      for (const item of rawSites) {
        if (!item?.url) continue;
        const check = validatePortalUrl(String(item.url));
        if (!check.valid) continue;
        const host = new URL(check.normalizedUrl).hostname.replace(/^www\./, '').toLowerCase();
        if (seenDomains.has(host)) continue;
        seenDomains.add(host);

        const colors = Array.isArray(item.primaryColors)
          ? item.primaryColors
              .map((c) => String(c).trim().toUpperCase())
              .filter((c) => /^#(?:[0-9A-F]{6}|[0-9A-F]{3})$/.test(c))
              .slice(0, 4)
          : ['#0EA5E9', '#0F172A', '#F8FAFC'];

        const score = Math.max(60, Math.min(99, Number(item.designScore) || 88));
        dedupedSites.push({
          name: toEnglishDigits(String(item.name || host)),
          url: check.normalizedUrl,
          styleTag: toEnglishDigits(String(item.styleTag || 'Modern UI')),
          bestSection: toEnglishDigits(String(item.bestSection || 'Header & Hero')),
          primaryColors: colors.length > 0 ? colors : ['#0EA5E9', '#0F172A'],
          designScore: score,
          liveStatus: 'unchecked',
          highlight: toEnglishDigits(String(item.highlight || 'Clean layout and visual hierarchy.')),
        });
        if (dedupedSites.length >= 8) break;
      }

      if (dedupedSites.length === 0) {
        throw new Error('No valid reference websites found. Try a broader category keyword.');
      }

      for (const s of dedupedSites) {
        emitFeed(res, 'FOUND', `${s.name} · ${s.styleTag}`, 'blue', s.url);
      }
      emitStep(res, 'filter', 'done', 70, `${dedupedSites.length} valid URLs ready`);

      emitStep(res, 'verify', 'running', 82, 'Checking live HTTP status');
      emitCode(res, `await Promise.all(sites.map(s => checkSiteReachable(s.url)));`, 'blue');

      const verifiedSites = await Promise.all(
        dedupedSites.map(async (site) => {
          const probe = await checkSiteReachable(site.url);
          emitFeed(
            res,
            probe.liveStatus === 'live' ? `HTTP ${probe.httpCode ?? 200}` : 'CHECK',
            `${site.name} -> ${probe.liveStatus === 'live' ? 'Live' : 'Unreachable'}`,
            probe.liveStatus === 'live' ? 'green' : 'red',
            site.url,
          );
          return {
            ...site,
            liveStatus: probe.liveStatus,
            httpCode: probe.httpCode,
          };
        }),
      );

      const liveCount = verifiedSites.filter((s) => s.liveStatus === 'live').length;
      emitStep(res, 'verify', 'done', 92, `${liveCount}/${verifiedSites.length} live`);

      emitStep(res, 'rank', 'running', 96, 'Ranking results');
      verifiedSites.sort((a, b) => {
        if (a.liveStatus === 'live' && b.liveStatus !== 'live') return -1;
        if (a.liveStatus !== 'live' && b.liveStatus === 'live') return 1;
        return b.designScore - a.designScore;
      });
      emitStep(res, 'rank', 'done', 100, 'Ready');

      const responsePayload: SiteFinderResponse = {
        query: toEnglishDigits(rawQuery),
        normalizedCategory: toEnglishDigits(parsedData.normalizedCategory || rawQuery),
        region,
        style,
        sites: verifiedSites,
        sources,
        modeNote: 'live',
      };
      sendSse(res, 'result', responsePayload);
      res.end();
    } catch (error) {
      const msg = toEnglishDigits(
        error instanceof Error ? error.message : 'Reference site search failed.',
      );
      emitFeed(res, 'ERROR', msg, 'red');
      sendSse(res, 'error', { error: msg });
      res.end();
    }
  });

  // -------------------------------------------------------------------------
  // Mode 4 SSE Live Stream: My Site Design Advisor
  // -------------------------------------------------------------------------
  app.post('/api/design-advisor-stream', async (req, res) => {
    initSse(res);
    const body = (req.body || {}) as {
      inputMode?: 'url' | 'html';
      url?: string;
      rawHtml?: string;
      category?: string;
      referenceUrl?: string;
      demoPresetId?: string;
    };

    try {
      if (body.demoPresetId) {
        const preset = DESIGN_ADVISOR_PRESETS.find((p) => p.id === body.demoPresetId);
        if (preset) {
          emitStep(res, 'load', 'running', 20, preset.response.sourceLabel);
          emitCode(res, `const html = loadSiteSource("local_clinic.html");`, 'blue');
          emitFeed(res, 'LOAD', `Loaded ${preset.rawHtml.length} bytes of HTML/CSS`, 'blue');
          await sleep(160);
          emitStep(res, 'load', 'done', 36, 'HTML loaded');

          emitStep(res, 'inspect', 'running', 54, 'Scanning DOM sections & contrast');
          emitCode(res, `const summary = extractPageSectionsSummary(html);`, 'green');
          for (const sec of preset.response.detectedSections) {
            emitFeed(res, 'SECTION', `Detected ${sec}`, 'green');
            await sleep(85);
          }
          emitStep(res, 'inspect', 'done', 72, `${preset.response.detectedSections.length} sections mapped`);

          emitStep(res, 'advise', 'running', 86, 'Building style, color & animation plan');
          emitCode(res, `const plan = await generateDesignUpgrades(summary, "Hospital / Clinic");`, 'blue');
          emitFeed(
            res,
            'AUDIT',
            `Score: ${preset.response.overallScore}/100 | Issues: ${preset.response.issuesCount}`,
            'red',
          );
          await sleep(150);
          emitStep(res, 'advise', 'done', 95, `${preset.response.sectionAdvice.length} upgrades ready`);

          emitStep(res, 'build', 'done', 100, 'Upgrade CSS & Preview ready');
          sendSse(res, 'result', preset.response);
          res.end();
          return;
        }
      }

      const inputMode = body.inputMode === 'html' ? 'html' : 'url';
      const category = toEnglishDigits((body.category || '').trim() || 'General Business Website');
      let targetHtml = '';
      let sourceLabel = '';

      emitStep(res, 'load', 'running', 18, inputMode === 'url' ? body.url || '' : 'Local HTML');

      if (inputMode === 'url') {
        const check = validatePortalUrl(body.url || '');
        if (!check.valid) {
          emitStep(res, 'load', 'error', 0, check.error);
          sendSse(res, 'error', { error: check.error || 'Enter a valid website URL.' });
          res.end();
          return;
        }
        emitCode(res, `const res = await fetch("${check.normalizedUrl}");`, 'blue');
        emitFeed(res, 'FETCH', `Visiting ${check.normalizedUrl}`, 'blue');
        const fetched = await fetchPublicResource(check.normalizedUrl);
        targetHtml = fetched.bodyText;
        sourceLabel = fetched.finalUrl;
        emitFeed(res, `HTTP ${fetched.status}`, `Loaded ${targetHtml.length} bytes`, 'green');
      } else {
        targetHtml = (body.rawHtml || '').trim();
        if (targetHtml.length < 20) {
          emitStep(res, 'load', 'error', 0, 'HTML code too short');
          sendSse(res, 'error', { error: 'Paste your website HTML/CSS code or upload an .html file.' });
          res.end();
          return;
        }
        emitCode(res, `const html = parseLocalHtml(${targetHtml.length} /* bytes */);`, 'blue');
        emitFeed(res, 'LOCAL HTML', `Loaded ${targetHtml.length} bytes`, 'green');
        sourceLabel = 'Local HTML';
      }

      let referenceSummary: { url: string; colors: string[]; fonts: string[]; title: string } | undefined;
      const rawRef = (body.referenceUrl || '').trim();
      if (rawRef) {
        const refCheck = validatePortalUrl(rawRef);
        if (refCheck.valid) {
          try {
            emitFeed(res, 'REF', `Sampling reference site ${refCheck.normalizedUrl}`, 'blue');
            const refFetched = await fetchPublicResource(refCheck.normalizedUrl);
            const refArtifacts = extractDesignArtifacts(refFetched.bodyText, refFetched.finalUrl);
            referenceSummary = {
              url: refFetched.finalUrl,
              title: refArtifacts.title,
              colors: refArtifacts.colors.slice(0, 6).map((c) => c.color),
              fonts: refArtifacts.fonts.slice(0, 4),
            };
          } catch {
            referenceSummary = { url: refCheck.normalizedUrl, title: refCheck.normalizedUrl, colors: [], fonts: [] };
          }
        }
      }
      emitStep(res, 'load', 'done', 36, 'Source ready');

      emitStep(res, 'inspect', 'running', 52, 'Scanning DOM sections, colors & layout');
      emitCode(res, `const summary = extractPageSectionsSummary(targetHtml);`, 'green');
      const summary = extractPageSectionsSummary(targetHtml, sourceLabel);
      emitFeed(
        res,
        'DOM',
        `Sections: ${summary.detectedSections.length} | Colors: ${summary.colors.length} | Animations: ${summary.hasKeyframes ? 'Yes' : 'None'}`,
        summary.hasKeyframes ? 'green' : 'blue',
        summary.detectedSections.join(' · '),
      );
      emitStep(res, 'inspect', 'done', 68, `${summary.detectedSections.length} sections mapped`);

      emitStep(res, 'advise', 'running', 82, 'Generating section-by-section upgrades');
      emitCode(res, `await ai.interactions.create({ model: "${MODEL_ID}", task: "design_audit" });`, 'blue');

      const ai = getServerGeminiClient();
      const auditInput = JSON.stringify(
        {
          target: sourceLabel,
          category,
          referenceBenchmark: referenceSummary || null,
          domAudit: summary,
        },
        null,
        2,
      ).slice(0, 24000);

      const interaction = await ai.interactions.create({
        model: MODEL_ID,
        store: false,
        system_instruction:
          'You are a Principal UI/UX Designer and CSS Architect. Audit the provided basic website DOM/CSS and return concrete, practical, section-by-section upgrade recommendations (exact CSS selector, issue, style, HEX color palette, subtle tasteful animation, and ready-to-paste CSS). Keep every string concise, direct English using ASCII digits (0-9) only. Also produce a complete drop-in upgradeCss stylesheet and a clean semantic previewHtml body fragment that looks polished when combined with upgradeCss.',
        input: `Audit this website and provide exact upgrades:\n${auditInput}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              overallScore: { type: 'integer' },
              colorScore: { type: 'integer' },
              layoutScore: { type: 'integer' },
              issuesCount: { type: 'integer' },
              recommendedPalette: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    role: { type: 'string' },
                    hex: { type: 'string' },
                    usage: { type: 'string' },
                  },
                  required: ['role', 'hex', 'usage'],
                },
              },
              recommendedFonts: {
                type: 'object',
                properties: {
                  heading: { type: 'string' },
                  body: { type: 'string' },
                },
                required: ['heading', 'body'],
              },
              sectionAdvice: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    section: { type: 'string' },
                    selector: { type: 'string' },
                    issue: { type: 'string' },
                    recommendedStyle: { type: 'string' },
                    recommendedColors: { type: 'array', items: { type: 'string' } },
                    recommendedAnimation: { type: 'string' },
                    priority: { type: 'string' },
                    cssSnippet: { type: 'string' },
                  },
                  required: [
                    'section',
                    'selector',
                    'issue',
                    'recommendedStyle',
                    'recommendedColors',
                    'recommendedAnimation',
                    'priority',
                    'cssSnippet',
                  ],
                },
              },
              upgradeCss: { type: 'string' },
              previewHtml: { type: 'string' },
            },
            required: [
              'overallScore',
              'colorScore',
              'layoutScore',
              'issuesCount',
              'recommendedPalette',
              'recommendedFonts',
              'sectionAdvice',
              'upgradeCss',
              'previewHtml',
            ],
          },
        },
      });

      const parsed = JSON.parse(interaction.output_text || '{}') as Partial<DesignAdvisorResponse>;
      emitStep(res, 'advise', 'done', 94, 'Audit complete');

      emitStep(res, 'build', 'running', 97, 'Packaging Upgrade CSS & Live Preview');
      const clampScore = (n: unknown, fallback: number) =>
        Math.max(10, Math.min(100, Math.round(Number(n) || fallback)));

      const sectionAdvice = Array.isArray(parsed.sectionAdvice)
        ? parsed.sectionAdvice.map((item) => {
            const p = String(item.priority || 'Medium');
            const priority: 'High' | 'Medium' | 'Low' =
              p === 'High' || p === 'Low' ? p : 'Medium';
            return {
              section: toEnglishDigits(String(item.section || 'Section')),
              selector: toEnglishDigits(String(item.selector || 'body')),
              issue: toEnglishDigits(String(item.issue || 'Needs spacing and contrast polish.')),
              recommendedStyle: toEnglishDigits(String(item.recommendedStyle || 'Clean modern layout.')),
              recommendedColors: Array.isArray(item.recommendedColors)
                ? item.recommendedColors.map((c) => String(c).toUpperCase()).slice(0, 4)
                : ['#0E7490', '#0F172A'],
              recommendedAnimation: toEnglishDigits(
                String(item.recommendedAnimation || '180ms ease hover transition'),
              ),
              priority,
              cssSnippet: toEnglishDigits(String(item.cssSnippet || '')),
            };
          })
        : [];

      const recommendedPalette = Array.isArray(parsed.recommendedPalette)
        ? parsed.recommendedPalette.slice(0, 6).map((sw) => ({
            role: toEnglishDigits(String(sw.role || 'Primary')),
            hex: String(sw.hex || '#0E7490').toUpperCase(),
            usage: toEnglishDigits(String(sw.usage || 'UI accent')),
          }))
        : [];

      const advisorResult: DesignAdvisorResponse = {
        sourceLabel: toEnglishDigits(sourceLabel),
        category,
        referenceUrl: referenceSummary?.url,
        overallScore: clampScore(parsed.overallScore, 58),
        colorScore: clampScore(parsed.colorScore, 55),
        layoutScore: clampScore(parsed.layoutScore, 60),
        issuesCount: Math.max(1, Number(parsed.issuesCount) || sectionAdvice.length),
        detectedSections: summary.detectedSections,
        currentColors: summary.colors.slice(0, 8),
        recommendedPalette,
        recommendedFonts: {
          heading: toEnglishDigits(parsed.recommendedFonts?.heading || 'Plus Jakarta Sans'),
          body: toEnglishDigits(parsed.recommendedFonts?.body || 'Inter'),
        },
        sectionAdvice,
        upgradeCss: toEnglishDigits(String(parsed.upgradeCss || '')),
        previewHtml: String(parsed.previewHtml || ''),
        modeNote: 'live',
      };

      emitFeed(
        res,
        'SCORE',
        `Overall: ${advisorResult.overallScore}/100 | Color: ${advisorResult.colorScore}/100 | Layout: ${advisorResult.layoutScore}/100`,
        advisorResult.overallScore >= 75 ? 'green' : 'red',
      );
      emitStep(res, 'build', 'done', 100, 'Ready');

      sendSse(res, 'result', advisorResult);
      res.end();
    } catch (error) {
      const msg = toEnglishDigits(
        error instanceof Error ? error.message : 'Design audit failed.',
      );
      emitFeed(res, 'ERROR', msg, 'red');
      sendSse(res, 'error', { error: msg });
      res.end();
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PCS SUPER BOT server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PCS SUPER BOT server:', err);
  process.exit(1);
});
