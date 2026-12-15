import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCssTokensFile,
  buildDesignReportMarkdown,
  buildExportFilename,
  buildTsvText,
  extractDesignArtifacts,
  extractJsonRecords,
  extractPdfLinks,
  filterExtractedRows,
  parseHtmlTables,
  runDataHygiene,
  sanitizeSheetName,
  toEnglishDigits,
  validatePortalUrl,
} from './botHelpers';

test('validatePortalUrl rejects empty and private URLs while normalizing public URLs', () => {
  const empty = validatePortalUrl('   ');
  assert.equal(empty.valid, false);
  assert.ok(empty.error && empty.error.length > 0);

  const localhost = validatePortalUrl('http://localhost:8080/test');
  assert.equal(localhost.valid, false);

  const publicNoScheme = validatePortalUrl('src.udiseplus.gov.in');
  assert.equal(publicNoScheme.valid, true);
  assert.equal(publicNoScheme.normalizedUrl, 'https://src.udiseplus.gov.in/');
});

test('parseHtmlTables and extractJsonRecords parse both HTML tables and JSON API payloads', () => {
  const html = `
    <table>
      <thead><tr><th>School Name</th><th>UDISE Code</th></tr></thead>
      <tbody><tr><td>ZP School Pune</td><td>27250100101</td></tr></tbody>
    </table>
  `;
  const rows = parseHtmlTables(html);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['School Name'], 'ZP School Pune');

  const jsonPayload = {
    status: 'ok',
    data: {
      schools: [
        { schoolName: 'School 1', udise: '27250100101' },
        { schoolName: 'School 2', udise: '27250100102' },
      ],
    },
  };
  const jsonRows = extractJsonRecords(jsonPayload);
  assert.equal(jsonRows.length, 2);
  assert.equal(jsonRows[1].schoolName, 'School 2');
});

test('toEnglishDigits converts Devanagari digits to ASCII 0-9', () => {
  const sample = 'Mode \u0967 to \u096F\u0966 and UDISE \u0968\u096D\u0968\u096B';
  assert.equal(toEnglishDigits(sample), 'Mode 1 to 90 and UDISE 2725');
});

test('runDataHygiene deduplicates rows and validates 11-digit UDISE & 10-digit mobile numbers', () => {
  const raw = [
    { School: 'School A', 'UDISE Code': '27250504101', Mobile: '9822411023' },
    { School: 'School A', 'UDISE Code': '27250504101', Mobile: '9822411023' },
    { School: 'School B', 'UDISE Code': '12345', Mobile: '123456' },
  ];
  const { cleanRows, hygiene } = runDataHygiene(raw);
  assert.equal(hygiene.totalRaw, 3);
  assert.equal(hygiene.duplicatesRemoved, 1);
  assert.equal(hygiene.validRows, 2);
  assert.equal(hygiene.invalidUdise, 1);
  assert.equal(hygiene.invalidMobile, 1);
  assert.equal(cleanRows[0]['Status'], 'Valid');
  assert.equal(cleanRows[1]['Status'], 'Invalid UDISE, Invalid Mobile');
});

test('sanitizeSheetName and buildTsvText produce valid Excel sheet names and Google Sheets TSV', () => {
  const used = new Set<string>();
  const s1 = sanitizeSheetName('Haveli / Pune [West]*', used);
  const s2 = sanitizeSheetName('Haveli / Pune [West]*', used);
  assert.ok(s1.length <= 31);
  assert.notEqual(s1, s2);
  assert.ok(!/[\\/*?:[\]]/.test(s1));

  const tsv = buildTsvText(['Name', 'Code'], [{ Name: 'School A', Code: '101' }]);
  assert.equal(tsv, 'Name\tCode\nSchool A\t101');
});

test('extractDesignArtifacts captures SEO, media queries, SVGs, colors, and buildCssTokensFile formats CSS vars', () => {
  const html = `
    <html>
      <head>
        <title>Demo Portal</title>
        <meta name="description" content="School Directory" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <style>
          body { font-family: 'Plus Jakarta Sans', sans-serif; color: #0F172A; }
          @media (max-width: 768px) { body { font-size: 14px; } }
        </style>
      </head>
      <body>
        <h1>Welcome</h1>
        <img src="a.png" />
        <svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg>
        <a href="/reports/list.pdf">Download PDF</a>
      </body>
    </html>
  `;
  const artifacts = extractDesignArtifacts(html, 'https://example.com');
  assert.equal(artifacts.seoMetrics.h1Count, 1);
  assert.equal(artifacts.seoMetrics.missingAltCount, 1);
  assert.equal(artifacts.svgs.length, 1);
  assert.equal(artifacts.mediaQueries[0], '@media (max-width: 768px)');
  assert.deepEqual(extractPdfLinks(html, 'https://example.com'), ['https://example.com/reports/list.pdf']);

  const tokens = buildCssTokensFile(artifacts.colors, artifacts.fonts);
  assert.ok(tokens.includes('--pcs-color-1: #0F172A;'));
  assert.ok(tokens.includes("--pcs-font-primary: 'Plus Jakarta Sans'"));
});

test('filterExtractedRows, buildExportFilename, and buildDesignReportMarkdown work cleanly', () => {
  const rows = [
    { School: 'Pune High School', Taluka: 'Haveli' },
    { School: 'Sangli School', Taluka: 'Miraj' },
  ];
  assert.equal(filterExtractedRows(rows, 'Haveli').length, 1);
  assert.ok(buildExportFilename('saral', 'xlsx').endsWith('.xlsx'));

  const md = buildDesignReportMarkdown({
    sourceUrl: 'https://example.com',
    pageTitle: 'Example',
    codeFormat: 'html_css_js',
    overviewMarathi: 'Overview text',
    techStack: [{ technology: 'React', category: 'Frontend', roleMarathi: 'UI rendering' }],
    jsLogicMarathi: 'Logic notes',
    apiNetworkMarathi: 'API notes',
    cssAnimationMarathi: 'CSS notes',
    responsiveMobileMarathi: 'Mobile layout clean',
    seoPerformanceMarathi: 'Fast load',
    seoMetrics: {
      titleLength: 7,
      metaDescription: 'desc',
      viewportMeta: 'width=device-width',
      ogTitle: 'Example',
      h1Count: 1,
      totalImages: 1,
      missingAltCount: 0,
      totalScripts: 1,
      totalStylesheets: 1,
    },
    colors: [],
    fonts: [],
    keyframes: [],
    mediaQueries: [],
    svgs: [],
    networkCalls: [],
    reusableCode: { html: '<header></header>', css: 'header{}', js: '' },
    modeNote: 'preset',
  });
  assert.ok(md.includes('## 6. Desktop vs Mobile'));
  assert.ok(md.includes('## 7. Speed & SEO'));
});

test('extractPageSectionsSummary and buildAdvisorReportMarkdown map basic HTML sections and build audit report', async () => {
  const { extractPageSectionsSummary, buildAdvisorReportMarkdown } = await import('./botHelpers');
  const html = `
    <html>
      <head><title>Basic Clinic</title></head>
      <body>
        <header><nav><a href="#">Home</a></nav></header>
        <section class="hero"><h1>City Clinic</h1><button>Book</button></section>
        <footer>Pune</footer>
      </body>
    </html>
  `;
  const summary = extractPageSectionsSummary(html, 'local.html');
  assert.ok(summary.detectedSections.includes('Header / Navigation'));
  assert.ok(summary.detectedSections.includes('Hero Section'));
  assert.ok(summary.detectedSections.includes('Footer'));
  assert.equal(summary.hasViewportMeta, false);

  const md = buildAdvisorReportMarkdown({
    sourceLabel: 'Local HTML',
    category: 'Clinic',
    overallScore: 52,
    colorScore: 45,
    layoutScore: 60,
    issuesCount: 3,
    detectedSections: summary.detectedSections,
    currentColors: ['#0000FF'],
    recommendedPalette: [{ role: 'Primary', hex: '#0E7490', usage: 'CTA' }],
    recommendedFonts: { heading: 'Plus Jakarta Sans', body: 'Inter' },
    sectionAdvice: [
      {
        section: 'Header',
        selector: 'header',
        issue: 'Harsh color',
        recommendedStyle: 'Sticky white bar',
        recommendedColors: ['#FFFFFF', '#0E7490'],
        recommendedAnimation: '180ms color transition',
        priority: 'High',
        cssSnippet: 'header { background: #fff; }',
      },
    ],
    upgradeCss: 'header { background: #fff; }',
    previewHtml: '<header>City Clinic</header>',
    modeNote: 'preset',
  });
  assert.ok(md.includes('## Recommended Color Palette'));
  assert.ok(md.includes('## Section-by-Section Upgrade Plan'));
  assert.ok(md.includes('#0E7490'));
});
