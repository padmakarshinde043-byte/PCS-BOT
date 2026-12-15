import * as cheerio from 'cheerio';
import type {
  ColorSwatch,
  DataHygieneSummary,
  DesignAdvisorResponse,
  DesignAnalysisResult,
  SeoHealthMetrics,
} from '../types/bot';

export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl: string;
  error?: string;
}

const DEVANAGARI_TO_ASCII: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

export function toEnglishDigits(input: string): string {
  if (!input) return '';
  return input.replace(/[०-९]/g, (ch) => DEVANAGARI_TO_ASCII[ch] ?? ch);
}

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^\[::1\]$/,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
];

export function validatePortalUrl(rawUrl: string): UrlValidationResult {
  const trimmed = toEnglishDigits((rawUrl || '').trim());
  if (!trimmed) {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Enter a portal or website URL.',
    };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Invalid URL format. Example: https://example.com',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Only http:// and https:// URLs are supported.',
    };
  }

  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Enter a complete domain URL.',
    };
  }

  if (BLOCKED_HOST_PATTERNS.some((pattern) => pattern.test(parsed.hostname))) {
    return {
      valid: false,
      normalizedUrl: '',
      error: 'Localhost and private network URLs are blocked.',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
  };
}

export function parseHtmlTables(html: string): Record<string, string>[] {
  if (!html || !html.trim()) return [];
  const $ = cheerio.load(html);
  const rowsOut: Record<string, string>[] = [];

  $('table').each((_, tableEl) => {
    const $table = $(tableEl);
    let headers: string[] = [];

    const theadCells = $table.find('thead tr').first().find('th, td');
    if (theadCells.length > 0) {
      headers = theadCells
        .map((__, cell) => toEnglishDigits($(cell).text().replace(/\s+/g, ' ').trim()))
        .get();
    }

    $table.find('tr').each((rowIndex, trEl) => {
      const $tr = $(trEl);
      if ($tr.closest('thead').length > 0) return;

      const cells = $tr.find('td, th');
      if (cells.length === 0) return;

      const cellTexts = cells
        .map((__, cell) => toEnglishDigits($(cell).text().replace(/\s+/g, ' ').trim()))
        .get();
      const allTh = cells.toArray().every((cell) => cell.tagName.toLowerCase() === 'th');

      if (rowIndex === 0 && headers.length === 0 && allTh) {
        headers = cellTexts;
        return;
      }

      if (cellTexts.every((t) => !t)) return;

      if (headers.length === 0) {
        headers = cellTexts.map((_, idx) => `Column_${idx + 1}`);
      }

      const record: Record<string, string> = {};
      cellTexts.forEach((val, idx) => {
        const key = headers[idx] && headers[idx].length > 0 ? headers[idx] : `Column_${idx + 1}`;
        record[key] = val;
      });
      rowsOut.push(record);
    });
  });

  return rowsOut;
}

export function extractJsonRecords(payload: unknown): Record<string, string>[] {
  function findArray(node: unknown): Array<Record<string, unknown>> | null {
    if (
      Array.isArray(node) &&
      node.length >= 1 &&
      node.every((item) => item && typeof item === 'object' && !Array.isArray(item))
    ) {
      return node as Array<Record<string, unknown>>;
    }
    if (node && typeof node === 'object' && !Array.isArray(node)) {
      for (const value of Object.values(node as Record<string, unknown>)) {
        const found = findArray(value);
        if (found) return found;
      }
    }
    return null;
  }

  const arr = findArray(payload);
  if (!arr) return [];
  return arr.slice(0, 200).map((item) => {
    const row: Record<string, string> = {};
    for (const [key, val] of Object.entries(item)) {
      const rawStr =
        val === null || val === undefined
          ? ''
          : typeof val === 'object'
          ? JSON.stringify(val)
          : String(val);
      row[toEnglishDigits(key)] = toEnglishDigits(rawStr);
    }
    return row;
  });
}

export function extractPdfLinks(html: string, baseUrl: string): string[] {
  if (!html) return [];
  const $ = cheerio.load(html);
  const found = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!href.toLowerCase().includes('.pdf')) return;
    try {
      const resolved = new URL(href, baseUrl).toString();
      found.add(resolved);
    } catch {
      // ignore invalid relative href
    }
  });
  return Array.from(found).slice(0, 25);
}

export function runDataHygiene(rows: Record<string, string>[]): {
  cleanRows: Record<string, string>[];
  hygiene: DataHygieneSummary;
} {
  if (!rows.length) {
    return {
      cleanRows: [],
      hygiene: {
        totalRaw: 0,
        duplicatesRemoved: 0,
        validRows: 0,
        invalidUdise: 0,
        invalidMobile: 0,
      },
    };
  }

  const totalRaw = rows.length;
  const seen = new Set<string>();
  const deduped: Record<string, string>[] = [];

  for (const row of rows) {
    const normalizedRow: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      normalizedRow[toEnglishDigits(k)] = toEnglishDigits(String(v ?? ''));
    }
    const sig = JSON.stringify(
      Object.entries(normalizedRow).sort(([a], [b]) => a.localeCompare(b)),
    );
    if (!seen.has(sig)) {
      seen.add(sig);
      deduped.push(normalizedRow);
    }
  }

  const duplicatesRemoved = totalRaw - deduped.length;
  const allKeys = Array.from(new Set(deduped.flatMap((r) => Object.keys(r))));

  const udiseKeys = allKeys.filter((k) => {
    const lower = k.toLowerCase();
    return lower.includes('udise') || k.includes('युडायस');
  });
  const mobileKeys = allKeys.filter((k) => {
    const lower = k.toLowerCase();
    return (
      lower.includes('mobile') ||
      lower.includes('phone') ||
      lower.includes('contact') ||
      k.includes('मोबाईल') ||
      k.includes('संपर्क')
    );
  });

  let invalidUdise = 0;
  let invalidMobile = 0;

  const cleanRows = deduped.map((row) => {
    const issues: string[] = [];

    for (const uk of udiseKeys) {
      const digits = (row[uk] || '').replace(/\D/g, '');
      if (digits && !/^\d{11}$/.test(digits)) {
        invalidUdise += 1;
        issues.push('Invalid UDISE');
      }
    }

    for (const mk of mobileKeys) {
      let digits = (row[mk] || '').replace(/\D/g, '');
      if (digits.startsWith('91') && digits.length === 12) {
        digits = digits.slice(2);
      }
      if (digits && !/^[6-9]\d{9}$/.test(digits)) {
        invalidMobile += 1;
        issues.push('Invalid Mobile');
      }
    }

    if (udiseKeys.length > 0 || mobileKeys.length > 0) {
      return {
        ...row,
        Status: issues.length > 0 ? issues.join(', ') : 'Valid',
      };
    }
    return row;
  });

  return {
    cleanRows,
    hygiene: {
      totalRaw,
      duplicatesRemoved,
      validRows: cleanRows.length,
      invalidUdise,
      invalidMobile,
    },
  };
}

export function sanitizeSheetName(rawName: string, used: Set<string>): string {
  const cleaned =
    toEnglishDigits(rawName || 'Sheet')
      .replace(/[\\/*?:[\]]/g, '_')
      .trim() || 'Sheet';
  const base = cleaned.slice(0, 27);
  let candidate = cleaned.slice(0, 31);
  let counter = 1;
  while (used.has(candidate)) {
    candidate = `${base}_${counter}`.slice(0, 31);
    counter += 1;
  }
  used.add(candidate);
  return candidate;
}

export function buildTsvText(columns: string[], rows: Record<string, string>[]): string {
  if (!columns.length || !rows.length) return '';
  const escapeCell = (val: string) =>
    toEnglishDigits(String(val ?? '')).replace(/[\t\r\n]+/g, ' ').trim();
  const headerLine = columns.map(escapeCell).join('\t');
  const dataLines = rows.map((row) => columns.map((col) => escapeCell(row[col] ?? '')).join('\t'));
  return [headerLine, ...dataLines].join('\n');
}

export interface ExtractedArtifacts {
  title: string;
  metaGenerator: string;
  scripts: Array<{ src: string; snippet: string }>;
  stylesheets: string[];
  keyframes: string[];
  mediaQueries: string[];
  colors: ColorSwatch[];
  fonts: string[];
  svgs: string[];
  seoMetrics: SeoHealthMetrics;
  headerHtml: string;
  bodyTextSample: string;
}

export function extractDesignArtifacts(html: string, baseUrl: string): ExtractedArtifacts {
  const $ = cheerio.load(html || '');
  const title = toEnglishDigits($('title').first().text().trim() || baseUrl);
  const metaGenerator = $('meta[name="generator"]').attr('content')?.trim() || '';
  const metaDescription = toEnglishDigits($('meta[name="description"]').attr('content')?.trim() || '');
  const viewportMeta = $('meta[name="viewport"]').attr('content')?.trim() || '';
  const ogTitle = toEnglishDigits($('meta[property="og:title"]').attr('content')?.trim() || '');

  const scripts: Array<{ src: string; snippet: string }> = [];
  $('script').each((_, el) => {
    if (scripts.length >= 25) return;
    const src = $(el).attr('src')?.trim();
    const content = ($(el).html() || '').trim();
    if (src) {
      scripts.push({ src, snippet: '' });
    } else if (content) {
      scripts.push({ src: 'inline', snippet: content.slice(0, 400) });
    }
  });

  const stylesheets: string[] = [];
  $('link[rel="stylesheet"]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (href && stylesheets.length < 20) {
      stylesheets.push(href);
    }
  });

  const styleContent = $('style')
    .map((_, el) => $(el).html() || '')
    .get()
    .join('\n');

  const keyframeMatches = styleContent.match(/@keyframes\s+[^{]+\{[\s\S]*?\}\s*\}/g) || [];
  const keyframes = keyframeMatches.slice(0, 10).map((k) => k.slice(0, 450));

  const mediaMatches = styleContent.match(/@media\s*\([^)]+\)/g) || [];
  const mediaQueries = Array.from(new Set(mediaMatches)).slice(0, 10);

  const colorCounts = new Map<string, number>();
  const hexMatches =
    (styleContent + ' ' + html.slice(0, 30000)).match(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g) || [];
  for (const hex of hexMatches) {
    const norm = hex.toUpperCase();
    colorCounts.set(norm, (colorCounts.get(norm) || 0) + 1);
  }
  const colors: ColorSwatch[] = Array.from(colorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([color, count]) => ({ color, count }));

  const fontMatches = styleContent.match(/font-family\s*:\s*([^;}{]+)/gi) || [];
  const fontSet = new Set<string>();
  for (const m of fontMatches) {
    const cleaned = m.replace(/font-family\s*:\s*/i, '').split(',')[0].replace(/['"]/g, '').trim();
    if (cleaned) fontSet.add(cleaned);
  }

  const svgs: string[] = [];
  $('svg').each((_, el) => {
    if (svgs.length >= 10) return;
    const rawSvg = $.html(el);
    if (rawSvg && rawSvg.length < 4000) {
      svgs.push(rawSvg);
    }
  });

  const totalImages = $('img').length;
  let missingAltCount = 0;
  $('img').each((_, el) => {
    if (!($(el).attr('alt') || '').trim()) {
      missingAltCount += 1;
    }
  });

  const seoMetrics: SeoHealthMetrics = {
    titleLength: title.length,
    metaDescription,
    viewportMeta,
    ogTitle,
    h1Count: $('h1').length,
    totalImages,
    missingAltCount,
    totalScripts: scripts.length,
    totalStylesheets: stylesheets.length,
  };

  const headerEl = $('header, nav').first();
  const headerHtml = headerEl.length ? ($.html(headerEl) || '').slice(0, 4000) : '';
  const bodyTextSample = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 5000);

  return {
    title,
    metaGenerator,
    scripts,
    stylesheets,
    keyframes,
    mediaQueries,
    colors,
    fonts: Array.from(fontSet).slice(0, 8),
    svgs,
    seoMetrics,
    headerHtml,
    bodyTextSample,
  };
}

export function buildCssTokensFile(colors: ColorSwatch[], fonts: string[]): string {
  const lines = [':root {'];
  colors.forEach((c, i) => {
    lines.push(`  --pcs-color-${i + 1}: ${c.color};`);
  });
  if (fonts.length > 0) {
    lines.push(`  --pcs-font-primary: '${fonts[0]}', system-ui, sans-serif;`);
  }
  lines.push('}');
  return lines.join('\n');
}

export function filterExtractedRows(
  rows: Record<string, string>[],
  query: string,
): Record<string, string>[] {
  const q = toEnglishDigits((query || '').trim()).toLowerCase();
  if (!q) return rows;
  return rows.filter((row) =>
    Object.values(row).some((val) => String(val).toLowerCase().includes(q)),
  );
}

export function buildExportFilename(prefix: string, extension: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_') || 'pcs_export';
  const cleanExt = extension.replace(/^\./, '').replace(/[^a-zA-Z0-9]/g, '') || 'txt';
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `${cleanPrefix}_${stamp}.${cleanExt}`;
}

export function buildDesignReportMarkdown(analysis: DesignAnalysisResult): string {
  const lines: string[] = [
    '# PCS SUPER BOT — X-Ray Report',
    `**URL:** ${analysis.sourceUrl}`,
    `**Title:** ${analysis.pageTitle}`,
    '',
    '## 1. Overview',
    toEnglishDigits(analysis.overviewMarathi),
    '',
    '## 2. Tech Stack',
    '| Technology | Category | Role |',
    '|---|---|---|',
    ...analysis.techStack.map(
      (item) => `| ${item.technology} | ${item.category} | ${toEnglishDigits(item.roleMarathi)} |`,
    ),
    '',
    '## 3. JavaScript Logic',
    toEnglishDigits(analysis.jsLogicMarathi),
    '',
    '## 4. Network & API',
    toEnglishDigits(analysis.apiNetworkMarathi),
    '',
    '## 5. CSS & Animations',
    toEnglishDigits(analysis.cssAnimationMarathi),
    '',
    '## 6. Desktop vs Mobile',
    toEnglishDigits(analysis.responsiveMobileMarathi),
    '',
    '## 7. Speed & SEO',
    toEnglishDigits(analysis.seoPerformanceMarathi),
    '',
    '## 8. Code',
    '### HTML / Component',
    '```html',
    analysis.reusableCode.html,
    '```',
    '### CSS',
    '```css',
    analysis.reusableCode.css,
    '```',
    '### JavaScript',
    '```javascript',
    analysis.reusableCode.js,
    '```',
  ];
  return toEnglishDigits(lines.join('\n'));
}

export interface PageSectionsSummary {
  title: string;
  detectedSections: string[];
  selectorsSample: string[];
  headings: string[];
  buttonTexts: string[];
  formCount: number;
  imageCount: number;
  hasViewportMeta: boolean;
  hasKeyframes: boolean;
  hasMediaQueries: boolean;
  inlineStyleCount: number;
  colors: string[];
  fonts: string[];
  htmlExcerpt: string;
}

export function extractPageSectionsSummary(html: string, baseUrl = 'local.html'): PageSectionsSummary {
  const $ = cheerio.load(html || '');
  const artifacts = extractDesignArtifacts(html || '', baseUrl);

  const detectedSections: string[] = [];
  const selectorsSample: string[] = [];

  const checkSection = (selector: string, label: string) => {
    const el = $(selector).first();
    if (el.length > 0) {
      detectedSections.push(label);
      const id = el.attr('id');
      const cls = (el.attr('class') || '').trim().split(/\s+/).filter(Boolean)[0];
      const firstNode = el[0];
      const tag =
        firstNode && 'tagName' in firstNode && typeof firstNode.tagName === 'string'
          ? firstNode.tagName.toLowerCase()
          : selector;
      selectorsSample.push(id ? `${tag}#${id}` : cls ? `${tag}.${cls}` : tag);
    }
  };

  checkSection('header, nav', 'Header / Navigation');
  checkSection('.hero, #hero, main > section:first-of-type, h1', 'Hero Section');
  checkSection('main, section, article', 'Main Content / Cards');
  checkSection('table', 'Data Tables');
  checkSection('form', 'Forms & Inputs');
  checkSection('button, a.btn, input[type="submit"]', 'Buttons & CTA');
  checkSection('footer', 'Footer');

  if (detectedSections.length === 0) {
    detectedSections.push('Body Container');
    selectorsSample.push('body');
  }

  const headings: string[] = [];
  $('h1, h2, h3').each((_, el) => {
    if (headings.length >= 10) return;
    const txt = toEnglishDigits($(el).text().replace(/\s+/g, ' ').trim());
    if (txt) headings.push(`${el.tagName.toLowerCase()}: ${txt.slice(0, 80)}`);
  });

  const buttonTexts: string[] = [];
  $('button, a.btn, input[type="submit"]').each((_, el) => {
    if (buttonTexts.length >= 10) return;
    const txt = toEnglishDigits(($(el).text() || $(el).attr('value') || '').replace(/\s+/g, ' ').trim());
    if (txt) buttonTexts.push(txt.slice(0, 40));
  });

  const inlineStyleCount = $('[style]').length;
  const cleanedHtml = (html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 9000);

  return {
    title: artifacts.title,
    detectedSections: Array.from(new Set(detectedSections)),
    selectorsSample: Array.from(new Set(selectorsSample)),
    headings,
    buttonTexts,
    formCount: $('form').length,
    imageCount: artifacts.seoMetrics.totalImages,
    hasViewportMeta: Boolean(artifacts.seoMetrics.viewportMeta),
    hasKeyframes: artifacts.keyframes.length > 0,
    hasMediaQueries: artifacts.mediaQueries.length > 0,
    inlineStyleCount,
    colors: artifacts.colors.map((c) => c.color),
    fonts: artifacts.fonts,
    htmlExcerpt: cleanedHtml,
  };
}

export function buildAdvisorReportMarkdown(report: DesignAdvisorResponse): string {
  const lines: string[] = [
    '# PCS SUPER BOT — Design Upgrade Report',
    `**Target:** ${report.sourceLabel}`,
    `**Category:** ${report.category}`,
    ...(report.referenceUrl ? [`**Reference:** ${report.referenceUrl}`] : []),
    '',
    '## Scores',
    `- Overall Design: ${report.overallScore}/100`,
    `- Color & Contrast: ${report.colorScore}/100`,
    `- Layout & Mobile: ${report.layoutScore}/100`,
    `- Issues Found: ${report.issuesCount}`,
    '',
    '## Recommended Color Palette',
    '| Role | HEX | Usage |',
    '|---|---|---|',
    ...report.recommendedPalette.map((p) => `| ${p.role} | ${p.hex} | ${p.usage} |`),
    '',
    '## Typography',
    `- Heading: ${report.recommendedFonts.heading}`,
    `- Body: ${report.recommendedFonts.body}`,
    '',
    '## Section-by-Section Upgrade Plan',
    '| Section | Selector | Priority | Issue | Style | Colors | Animation |',
    '|---|---|---|---|---|---|---|',
    ...report.sectionAdvice.map(
      (s) =>
        `| ${s.section} | \`${s.selector}\` | ${s.priority} | ${s.issue} | ${s.recommendedStyle} | ${s.recommendedColors.join(', ')} | ${s.recommendedAnimation} |`,
    ),
    '',
    '## Upgrade CSS',
    '```css',
    report.upgradeCss,
    '```',
  ];
  return toEnglishDigits(lines.join('\n'));
}
