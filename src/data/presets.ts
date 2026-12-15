import type {
  CodeOutputFormat,
  DataExtractResponse,
  DesignAdvisorResponse,
  DesignAnalysisResult,
  ReusableCodeBundle,
  SiteFinderResponse,
} from '../types/bot';
import { runDataHygiene } from '../utils/botHelpers';

export interface ExtractorPreset {
  id: string;
  label: string;
  url: string;
  command: string;
  response: DataExtractResponse;
}

export interface DesignPreset {
  id: string;
  label: string;
  url: string;
  command: string;
  response: DesignAnalysisResult;
}

const saralRawRows: Record<string, string>[] = [
  {
    District: 'Pune',
    Taluka: 'Haveli',
    Cluster: 'Loni Kalbhor',
    'School Name': 'ZP Primary School Loni Kalbhor',
    'UDISE Code': '27250504101',
    'HM Mobile': '9822411023',
    Students: '342',
  },
  {
    District: 'Pune',
    Taluka: 'Haveli',
    Cluster: 'Uruli Kanchan',
    'School Name': 'Mahatma Gandhi Vidyalaya Uruli Kanchan',
    'UDISE Code': '27250508902',
    'HM Mobile': '9423055198',
    Students: '618',
  },
  {
    District: 'Pune',
    Taluka: 'Baramati',
    Cluster: 'Malegaon',
    'School Name': 'Shardabai Pawar Kanya Vidyalaya Malegaon',
    'UDISE Code': '27250203204',
    'HM Mobile': '9850127741',
    Students: '504',
  },
  {
    District: 'Pune',
    Taluka: 'Baramati',
    Cluster: 'Supe',
    'School Name': 'ZP Upper Primary School Supe',
    'UDISE Code': '27250206701',
    'HM Mobile': '9765432109',
    Students: '279',
  },
  {
    District: 'Pune',
    Taluka: 'Junnar',
    Cluster: 'Narayangaon',
    'School Name': 'G. R. P. Sabnis Vidyamandir',
    'UDISE Code': '27250601903',
    'HM Mobile': '9922883341',
    Students: '735',
  },
  {
    District: 'Pune',
    Taluka: 'Shirur',
    Cluster: 'Ranjangaon',
    'School Name': 'ZP Central Primary School Ranjangaon',
    'UDISE Code': '27251105401',
    'HM Mobile': '9881204567',
    Students: '412',
  },
  {
    District: 'Pune',
    Taluka: 'Shirur',
    Cluster: 'Ranjangaon',
    'School Name': 'ZP Central Primary School Ranjangaon',
    'UDISE Code': '27251105401',
    'HM Mobile': '9881204567',
    Students: '412',
  },
];

const saralHygiene = runDataHygiene(saralRawRows);

const mahadbtRows: Record<string, string>[] = [
  {
    Department: 'Social Justice & Special Assistance',
    'Scheme Name': 'Post-Matric Scholarship (SC)',
    Category: 'SC',
    Deadline: '31-03-2026',
    'Portal State': 'Active',
  },
  {
    Department: 'Tribal Development',
    'Scheme Name': 'Post-Matric Scholarship (ST)',
    Category: 'ST',
    Deadline: '31-03-2026',
    'Portal State': 'Active',
  },
  {
    Department: 'OBC Bahujan Kalyan',
    'Scheme Name': 'Rajarshi Shahu Maharaj Tuition Fee Scheme',
    Category: 'OBC / VJNT / SBC',
    Deadline: '15-04-2026',
    'Portal State': 'Active',
  },
  {
    Department: 'Higher & Technical Education',
    'Scheme Name': 'Dr. Panjabrao Deshmukh Hostel Allowance',
    Category: 'Open / EWS',
    Deadline: '15-04-2026',
    'Portal State': 'Active',
  },
];

const mahadbtHygiene = runDataHygiene(mahadbtRows);

export const EXTRACTOR_PRESETS: ExtractorPreset[] = [
  {
    id: 'saral_pune_schools',
    label: 'SARAL / UDISE Sample',
    url: 'https://src.udiseplus.gov.in/',
    command: 'Extract school names, UDISE codes, and mobile numbers from all blocks and clusters',
    response: {
      sourceUrl: 'https://src.udiseplus.gov.in/',
      strategySummaryMarathi: 'District -> Taluka -> Cluster extraction completed (6 valid rows, 1 duplicate removed).',
      columns: Object.keys(saralHygiene.cleanRows[0] || {}),
      rows: saralHygiene.cleanRows,
      hygiene: saralHygiene.hygiene,
      pdfLinks: [
        'https://src.udiseplus.gov.in/reports/pune_district_school_directory.pdf',
      ],
      logs: [
        { timestamp: '00:01', message: 'Browser session started.' },
        { timestamp: '00:03', message: 'JSON API Sniffer captured /api/schools/cluster-wise.' },
        { timestamp: '00:06', message: 'Blocks processed: Haveli, Baramati, Junnar, Shirur.' },
        { timestamp: '00:08', message: 'Hygiene done: 1 duplicate removed, 6 valid rows.' },
      ],
      modeNote: 'preset',
    },
  },
  {
    id: 'mahadbt_scholarship_sample',
    label: 'MahaDBT Sample',
    url: 'https://mahadbt.maharashtra.gov.in/',
    command: 'Extract scholarship scheme names, departments, categories, and deadlines',
    response: {
      sourceUrl: 'https://mahadbt.maharashtra.gov.in/',
      strategySummaryMarathi: 'Extracted 4 active scholarship schemes.',
      columns: Object.keys(mahadbtHygiene.cleanRows[0] || {}),
      rows: mahadbtHygiene.cleanRows,
      hygiene: mahadbtHygiene.hygiene,
      pdfLinks: [
        'https://mahadbt.maharashtra.gov.in/docs/scholarship_guidelines_2026.pdf',
      ],
      logs: [
        { timestamp: '00:01', message: 'Detected department filters.' },
        { timestamp: '00:04', message: 'Collected 4 scheme rows.' },
      ],
      modeNote: 'preset',
    },
  },
];

export function getPresetCodeByFormat(format: CodeOutputFormat): ReusableCodeBundle {
  if (format === 'tailwind') {
    return {
      html: `<header class="sticky top-0 z-20 bg-slate-950 border-b border-slate-800">
  <div class="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
    <a href="#" class="text-lg font-bold text-slate-100 whitespace-nowrap">Digital Portal</a>
    <nav class="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
      <a href="#services" class="hover:text-sky-400 transition-colors">Services</a>
      <a href="#schools" class="hover:text-sky-400 transition-colors">Schools</a>
      <a href="#reports" class="hover:text-sky-400 transition-colors">Reports</a>
    </nav>
    <button id="portalActionBtn" type="button" class="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors">
      Login
    </button>
  </div>
</header>`,
      css: `@keyframes slideDown {
  from { opacity: 0; transform: translateY(-6px); }
  to { opacity: 1; transform: translateY(0); }
}`,
      js: `const btn = document.getElementById('portalActionBtn');
if (btn) {
  btn.addEventListener('click', () => {
    btn.textContent = 'Ready';
  });
}`,
    };
  }

  if (format === 'react_tsx') {
    return {
      html: `import { useState } from 'react';

export function PortalHeader() {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 bg-slate-950 border-b border-slate-800">
      <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
        <a href="#top" className="text-lg font-bold text-slate-100">Digital Portal</a>
        <nav className={\`\${menuOpen ? 'flex' : 'hidden'} md:flex items-center gap-6 text-sm text-slate-300\`}>
          <a href="#services">Services</a>
          <a href="#schools">Schools</a>
          <a href="#reports">Reports</a>
        </nav>
        <div className="flex items-center gap-3">
          <button type="button" className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg">
            Login
          </button>
          <button type="button" onClick={() => setMenuOpen(!menuOpen)} className="md:hidden px-2 py-1 border border-slate-700 text-slate-200 rounded">
            Menu
          </button>
        </div>
      </div>
    </header>
  );
}`,
      css: `/* Save as src/components/PortalHeader.tsx */`,
      js: `// Menu state managed via React useState`,
    };
  }

  return {
    html: `<header class="pcs-site-header" id="siteHeader">
  <div class="pcs-nav-container">
    <a href="#" class="pcs-brand">Digital Portal</a>
    <nav class="pcs-nav-links" id="navMenu" aria-label="Main Navigation">
      <a href="#services">Services</a>
      <a href="#schools">Schools</a>
      <a href="#reports">Reports</a>
      <a href="#contact">Contact</a>
    </nav>
    <div class="pcs-nav-actions">
      <button type="button" class="pcs-cta-btn" id="portalActionBtn">Login</button>
      <button type="button" class="pcs-menu-toggle" id="menuToggle" aria-expanded="false" aria-label="Menu">☰</button>
    </div>
  </div>
</header>
<section class="pcs-demo-hero">
  <h1>Responsive Portal Header</h1>
  <p>Clean sticky header with mobile drawer and dark theme.</p>
</section>`,
    css: `* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: system-ui, -apple-system, sans-serif; background: #0B1120; color: #F1F5F9; }
.pcs-site-header { position: sticky; top: 0; background: #0F172A; border-bottom: 1px solid #1E293B; transition: box-shadow 180ms ease; }
.pcs-site-header.scrolled { box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45); }
.pcs-nav-container { max-width: 1120px; margin: 0 auto; padding: 14px 24px; display: flex; align-items: center; justify-content: space-between; gap: 24px; }
.pcs-brand { font-size: 1.125rem; font-weight: 700; color: #F8FAFC; text-decoration: none; white-space: nowrap; }
.pcs-nav-links { display: flex; align-items: center; gap: 24px; }
.pcs-nav-links a { font-size: 0.925rem; font-weight: 500; color: #94A3B8; text-decoration: none; padding-bottom: 2px; transition: color 160ms ease; }
.pcs-nav-links a:hover { color: #38BDF8; }
.pcs-nav-actions { display: flex; align-items: center; gap: 12px; }
.pcs-cta-btn { background: #2563EB; color: #FFFFFF; border: none; border-radius: 8px; padding: 9px 18px; font-size: 0.875rem; font-weight: 600; cursor: pointer; }
.pcs-cta-btn:hover { background: #1D4ED8; }
.pcs-menu-toggle { display: none; background: #1E293B; color: #F1F5F9; border: 1px solid #334155; border-radius: 6px; padding: 6px 10px; font-size: 1rem; cursor: pointer; }
.pcs-demo-hero { max-width: 1120px; margin: 32px auto; padding: 28px 24px; background: #111827; border: 1px solid #1E293B; border-radius: 12px; animation: slideDown 280ms ease-out; }
.pcs-demo-hero h1 { font-size: 1.4rem; margin-bottom: 8px; color: #F8FAFC; }
.pcs-demo-hero p { color: #94A3B8; line-height: 1.6; }
@keyframes slideDown { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }
@media (max-width: 720px) {
  .pcs-nav-links { display: none; position: absolute; top: 60px; left: 16px; right: 16px; flex-direction: column; background: #0F172A; border: 1px solid #1E293B; border-radius: 10px; padding: 16px; gap: 14px; }
  .pcs-nav-links.open { display: flex; }
  .pcs-menu-toggle { display: inline-flex; }
}`,
    js: `const header = document.getElementById('siteHeader');
const toggleBtn = document.getElementById('menuToggle');
const navMenu = document.getElementById('navMenu');
const actionBtn = document.getElementById('portalActionBtn');

window.addEventListener('scroll', () => {
  header.classList.toggle('scrolled', window.scrollY > 12);
}, { passive: true });

if (toggleBtn && navMenu) {
  toggleBtn.addEventListener('click', () => {
    const isOpen = navMenu.classList.toggle('open');
    toggleBtn.setAttribute('aria-expanded', String(isOpen));
  });
}

if (actionBtn) {
  actionBtn.addEventListener('click', () => {
    actionBtn.textContent = 'Ready';
  });
}`,
  };
}

export const DESIGN_PRESETS: DesignPreset[] = [
  {
    id: 'modern_gov_portal_xray',
    label: 'Portal Header Sample',
    url: 'https://digitalindia.gov.in/',
    command: 'Analyze tech stack, JS logic, API calls, CSS animations, and extract header code',
    response: {
      sourceUrl: 'https://digitalindia.gov.in/',
      pageTitle: 'Digital India Portal — X-Ray',
      codeFormat: 'html_css_js',
      overviewMarathi: 'Sticky single-row navigation header with Flexbox layout, CSS custom properties, and lightweight Vanilla JS.',
      techStack: [
        {
          technology: 'HTML5 Semantic Layout',
          category: 'Markup',
          roleMarathi: 'Accessible header, nav, and main landmark structure.',
        },
        {
          technology: 'CSS3 Flexbox & Custom Properties',
          category: 'Styling',
          roleMarathi: 'Responsive alignment and theme tokens (--primary, --surface).',
        },
        {
          technology: 'Vanilla JavaScript (ES6)',
          category: 'Interactivity',
          roleMarathi: 'Mobile menu toggle and passive scroll shadow handler.',
        },
        {
          technology: 'REST JSON Endpoints',
          category: 'API',
          roleMarathi: 'Loads services directory JSON dynamically.',
        },
      ],
      jsLogicMarathi: 'Binds click handler on menu button with aria-expanded updates and uses a passive scroll listener for header shadow.',
      apiNetworkMarathi: 'Loads core stylesheet, nav script, and a single JSON GET endpoint (/api/v1/services-index.json).',
      cssAnimationMarathi: '180ms link color transitions and slideDown @keyframes transform animation.',
      responsiveMobileMarathi: 'Horizontal nav at 1440px; collapses into drawer at <=720px with zero horizontal overflow at 390px.',
      seoPerformanceMarathi: '1 H1 tag, valid viewport meta, 3 scripts, 2 stylesheets. Fix 1 missing image alt attribute.',
      seoMetrics: {
        titleLength: 52,
        metaDescription: 'Digital India Portal Services Directory',
        viewportMeta: 'width=device-width, initial-scale=1.0',
        ogTitle: 'Digital India Portal',
        h1Count: 1,
        totalImages: 6,
        missingAltCount: 1,
        totalScripts: 3,
        totalStylesheets: 2,
      },
      colors: [
        { color: '#0F172A', count: 42 },
        { color: '#38BDF8', count: 38 },
        { color: '#22C55E', count: 19 },
        { color: '#F43F5E', count: 14 },
        { color: '#94A3B8', count: 11 },
      ],
      fonts: ['Plus Jakarta Sans', 'JetBrains Mono'],
      keyframes: [
        '@keyframes slideDown { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }',
      ],
      mediaQueries: ['@media (max-width: 720px)'],
      svgs: [
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#38BDF8" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 12h6"/></svg>',
      ],
      networkCalls: [
        { url: '/api/v1/services-index.json', type: 'fetch', status: '200' },
        { url: '/assets/styles/portal-core.css', type: 'stylesheet', status: '200' },
        { url: '/assets/scripts/nav-controller.js', type: 'script', status: '200' },
      ],
      reusableCode: getPresetCodeByFormat('html_css_js'),
      modeNote: 'preset',
    },
  },
];

export const SITE_FINDER_QUICK_CHIPS: Array<{ label: string; query: string }> = [
  { label: 'Hospital / Clinic', query: 'Hospital Clinic Healthcare' },
  { label: 'School / College', query: 'School College Education' },
  { label: 'Restaurant / Cafe', query: 'Restaurant Cafe Menu' },
  { label: 'Real Estate', query: 'Real Estate Property Builder' },
  { label: 'Coaching / Academy', query: 'Coaching Classes Academy' },
  { label: 'Jewellery / Shop', query: 'Jewellery Boutique Store' },
];

export interface SiteFinderPreset {
  id: string;
  label: string;
  query: string;
  response: SiteFinderResponse;
}

export const SITE_FINDER_PRESETS: SiteFinderPreset[] = [
  {
    id: 'hospital_clinic_sample',
    label: 'Hospital / Clinic Sample',
    query: 'Hospital Clinic',
    response: {
      query: 'Hospital Clinic',
      normalizedCategory: 'Hospital & Clinic',
      region: 'india',
      style: 'modern',
      sites: [
        {
          name: 'Apollo Hospitals',
          url: 'https://www.apollohospitals.com/',
          styleTag: 'Modern Trust',
          bestSection: 'Appointment Header & Specialty Cards',
          primaryColors: ['#007C9D', '#0B3C5D', '#F4F9FB'],
          designScore: 94,
          liveStatus: 'live',
          httpCode: 200,
          highlight: 'Clean booking CTA bar with quick doctor search and calming teal-blue hierarchy.',
        },
        {
          name: 'Cleveland Clinic',
          url: 'https://my.clevelandclinic.org/',
          styleTag: 'Editorial Minimal',
          bestSection: 'Hero Search & Care Guides',
          primaryColors: ['#0078BF', '#00843D', '#FFFFFF'],
          designScore: 96,
          liveStatus: 'live',
          httpCode: 200,
          highlight: 'High-contrast accessible typography and fast task-focused top bar.',
        },
        {
          name: 'Mayo Clinic',
          url: 'https://www.mayoclinic.org/',
          styleTag: 'Clean Institutional',
          bestSection: 'Navigation Mega-Menu & Typography',
          primaryColors: ['#0057B8', '#0D2240', '#F8FAFC'],
          designScore: 95,
          liveStatus: 'live',
          httpCode: 200,
          highlight: 'Zero-clutter information architecture with strong blue CTAs and clear spacing.',
        },
        {
          name: 'Narayana Health',
          url: 'https://www.narayanahealth.org/',
          styleTag: 'Patient-First UI',
          bestSection: 'Doctor Cards & Quick Callback Strip',
          primaryColors: ['#005BAA', '#00A859', '#F1F5F9'],
          designScore: 91,
          liveStatus: 'live',
          httpCode: 200,
          highlight: 'Clear Indian hospital layout with sticky emergency contact and card grid.',
        },
        {
          name: 'Fortis Healthcare',
          url: 'https://www.fortishealthcare.com/',
          styleTag: 'Modern Clean',
          bestSection: 'Location Filter & Service Grid',
          primaryColors: ['#009A44', '#1E293B', '#F8FAFC'],
          designScore: 90,
          liveStatus: 'live',
          httpCode: 200,
          highlight: 'Fresh emerald medical accents with uncluttered mobile-first appointment cards.',
        },
        {
          name: 'Practo',
          url: 'https://www.practo.com/',
          styleTag: 'Consumer SaaS',
          bestSection: 'Instant Doctor Search & Slot Cards',
          primaryColors: ['#28328C', '#14BEF0', '#FFFFFF'],
          designScore: 93,
          liveStatus: 'live',
          httpCode: 200,
          highlight: 'Fast search-first hero with crisp icons and high-conversion booking buttons.',
        },
      ],
      sources: [
        { url: 'https://www.apollohospitals.com/', title: 'Apollo Hospitals' },
        { url: 'https://my.clevelandclinic.org/', title: 'Cleveland Clinic' },
        { url: 'https://www.mayoclinic.org/', title: 'Mayo Clinic' },
        { url: 'https://www.narayanahealth.org/', title: 'Narayana Health' },
      ],
      modeNote: 'preset',
    },
  },
];

export const SAMPLE_BASIC_CLINIC_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <title>City Care Clinic</title>
  <style>
    body { font-family: Arial; background: white; color: black; margin: 0; }
    header { background: blue; color: white; padding: 10px; }
    nav a { color: yellow; margin-right: 12px; }
    .hero { padding: 20px; background: #eee; }
    .card { border: 1px solid #999; padding: 10px; margin: 8px; display: inline-block; width: 220px; }
    button { background: red; color: white; padding: 8px 12px; border: none; }
    footer { background: #333; color: white; padding: 12px; margin-top: 20px; }
  </style>
</head>
<body>
  <header>
    <h2>City Care Clinic</h2>
    <nav>
      <a href="#services">Services</a>
      <a href="#doctors">Doctors</a>
      <a href="#book">Book</a>
    </nav>
  </header>
  <section class="hero">
    <h1>Welcome to City Care Clinic</h1>
    <p>General checkup, dental care, and lab tests available daily.</p>
    <button>Book Appointment</button>
  </section>
  <section id="services">
    <div class="card"><h3>OPD Checkup</h3><p>Daily 9 AM to 8 PM</p></div>
    <div class="card"><h3>Pathology Lab</h3><p>Fast blood test reports</p></div>
    <div class="card"><h3>Dental Care</h3><p>Modern pain-free treatment</p></div>
  </section>
  <footer>Contact: 9822001122 | Pune</footer>
</body>
</html>`;

export interface DesignAdvisorPreset {
  id: string;
  label: string;
  category: string;
  rawHtml: string;
  response: DesignAdvisorResponse;
}

export const DESIGN_ADVISOR_PRESETS: DesignAdvisorPreset[] = [
  {
    id: 'basic_clinic_audit',
    label: 'Basic Clinic Site Sample',
    category: 'Hospital / Clinic',
    rawHtml: SAMPLE_BASIC_CLINIC_HTML,
    response: {
      sourceLabel: 'Local HTML (City Care Clinic)',
      category: 'Hospital / Clinic',
      referenceUrl: 'https://www.apollohospitals.com/',
      overallScore: 46,
      colorScore: 38,
      layoutScore: 52,
      issuesCount: 5,
      detectedSections: ['Header / Navigation', 'Hero Section', 'Main Content / Cards', 'Buttons & CTA', 'Footer'],
      currentColors: ['#0000FF', '#FFFF00', '#FF0000', '#EEEEEE', '#333333'],
      recommendedPalette: [
        { role: 'Primary', hex: '#0E7490', usage: 'Header accent, primary CTA, medical trust anchors' },
        { role: 'Secondary', hex: '#0F172A', usage: 'Headings, dark header/footer contrast surface' },
        { role: 'Background', hex: '#F8FAFC', usage: 'Clean clinical page canvas' },
        { role: 'Surface', hex: '#FFFFFF', usage: 'Service cards and booking containers' },
        { role: 'Accent', hex: '#10B981', usage: 'Available status, verified badges, hover highlights' },
      ],
      recommendedFonts: {
        heading: 'Plus Jakarta Sans',
        body: 'Inter',
      },
      sectionAdvice: [
        {
          section: 'Header / Navigation',
          selector: 'header, nav a',
          issue: 'Harsh pure blue background with low-contrast yellow links.',
          recommendedStyle: 'Sticky white/slate header, 64px height, flex space-between, subtle bottom border.',
          recommendedColors: ['#0F172A', '#FFFFFF', '#0E7490'],
          recommendedAnimation: '180ms smooth link underline slide + sticky shadow on scroll',
          priority: 'High',
          cssSnippet: `header { position: sticky; top: 0; background: #FFFFFF; color: #0F172A; border-bottom: 1px solid #E2E8F0; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; z-index: 20; }\nnav a { color: #334155; font-weight: 500; text-decoration: none; transition: color 180ms ease; }\nnav a:hover { color: #0E7490; }`,
        },
        {
          section: 'Hero Section',
          selector: '.hero',
          issue: 'Flat gray box with tight padding and weak typographic hierarchy.',
          recommendedStyle: 'Soft teal-tinted gradient canvas, 56px vertical padding, max-width 720px, clear 36px H1.',
          recommendedColors: ['#F0F9FF', '#0F172A', '#475569'],
          recommendedAnimation: 'fadeUp 380ms ease-out entrance on headline and CTA',
          priority: 'High',
          cssSnippet: `.hero { padding: 56px 24px; background: linear-gradient(135deg, #F0F9FF 0%, #ECFEFF 100%); border-bottom: 1px solid #E2E8F0; animation: fadeUp 380ms ease-out; }\n.hero h1 { font-size: 2.25rem; color: #0F172A; margin-bottom: 12px; }`,
        },
        {
          section: 'Services Cards',
          selector: '#services, .card',
          issue: 'Inline-block fixed widths break on mobile and dark gray borders feel dated.',
          recommendedStyle: 'Responsive CSS Grid (repeat(auto-fit, minmax(240px, 1fr))), 12px radius, soft elevation.',
          recommendedColors: ['#FFFFFF', '#E2E8F0', '#0E7490'],
          recommendedAnimation: 'translateY(-4px) + soft shadow hover lift (200ms ease)',
          priority: 'High',
          cssSnippet: `#services { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 20px; padding: 36px 24px; max-width: 1080px; margin: 0 auto; }\n.card { background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; padding: 20px; transition: transform 200ms ease, box-shadow 200ms ease; }\n.card:hover { transform: translateY(-4px); box-shadow: 0 12px 24px rgba(15, 23, 42, 0.08); }`,
        },
        {
          section: 'Buttons & CTA',
          selector: 'button',
          issue: 'Pure red button signals danger instead of calm medical appointment booking.',
          recommendedStyle: 'Medical teal primary button (#0E7490), 8px radius, 12px 22px padding, 600 weight.',
          recommendedColors: ['#0E7490', '#0891B2', '#FFFFFF'],
          recommendedAnimation: 'Scale 0.98 on active press + smooth background transition (160ms)',
          priority: 'Medium',
          cssSnippet: `button { background: #0E7490; color: #FFFFFF; padding: 12px 22px; border: none; border-radius: 8px; font-weight: 600; cursor: pointer; transition: background 160ms ease, transform 120ms ease; }\nbutton:hover { background: #0891B2; }\nbutton:active { transform: scale(0.98); }`,
        },
        {
          section: 'Footer',
          selector: 'footer',
          issue: 'Cramped single-line footer with low visual separation.',
          recommendedStyle: 'Deep slate (#0F172A) band, 28px padding, muted slate text with emerald phone highlight.',
          recommendedColors: ['#0F172A', '#94A3B8', '#10B981'],
          recommendedAnimation: 'Subtle link opacity fade (150ms)',
          priority: 'Low',
          cssSnippet: `footer { background: #0F172A; color: #CBD5E1; padding: 28px 24px; text-align: center; font-size: 0.875rem; }`,
        },
      ],
      upgradeCss: `:root {
  --primary: #0E7490;
  --primary-hover: #0891B2;
  --ink: #0F172A;
  --muted: #475569;
  --canvas: #F8FAFC;
  --surface: #FFFFFF;
  --border: #E2E8F0;
  --accent: #10B981;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Inter', system-ui, sans-serif; background: var(--canvas); color: var(--ink); line-height: 1.6; }
header { position: sticky; top: 0; background: var(--surface); border-bottom: 1px solid var(--border); padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; z-index: 20; }
header h2 { font-size: 1.15rem; font-weight: 700; color: var(--ink); }
nav { display: flex; gap: 20px; }
nav a { color: var(--muted); text-decoration: none; font-size: 0.92rem; font-weight: 500; transition: color 180ms ease; }
nav a:hover { color: var(--primary); }
.hero { padding: 56px 24px; background: linear-gradient(135deg, #F0F9FF 0%, #ECFEFF 100%); border-bottom: 1px solid var(--border); animation: fadeUp 380ms ease-out; }
.hero-inner { max-width: 1080px; margin: 0 auto; }
.hero h1 { font-size: clamp(1.75rem, 3vw, 2.4rem); font-weight: 800; color: var(--ink); margin-bottom: 10px; }
.hero p { color: var(--muted); max-width: 560px; margin-bottom: 20px; }
button { background: var(--primary); color: #FFFFFF; border: none; border-radius: 8px; padding: 12px 22px; font-weight: 600; cursor: pointer; transition: background 160ms ease, transform 120ms ease; }
button:hover { background: var(--primary-hover); }
button:active { transform: scale(0.98); }
#services { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 20px; max-width: 1080px; margin: 36px auto; padding: 0 24px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px; transition: transform 200ms ease, box-shadow 200ms ease; }
.card:hover { transform: translateY(-4px); box-shadow: 0 12px 24px rgba(15, 23, 42, 0.08); }
.card h3 { color: var(--primary); font-size: 1.05rem; margin-bottom: 6px; }
.card p { color: var(--muted); font-size: 0.9rem; }
footer { background: var(--ink); color: #CBD5E1; padding: 24px; text-align: center; font-size: 0.875rem; margin-top: 32px; }
@keyframes fadeUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }`,
      previewHtml: `<header>
  <h2>City Care Clinic</h2>
  <nav>
    <a href="#services">Services</a>
    <a href="#doctors">Doctors</a>
    <a href="#book">Book</a>
  </nav>
</header>
<section class="hero">
  <div class="hero-inner">
    <h1>City Care Clinic</h1>
    <p>General checkup, dental care, and fast pathology reports with same-day booking.</p>
    <button type="button">Book Appointment</button>
  </div>
</section>
<section id="services">
  <div class="card"><h3>OPD Checkup</h3><p>Daily 9 AM to 8 PM consultation.</p></div>
  <div class="card"><h3>Pathology Lab</h3><p>Same-day digital blood test reports.</p></div>
  <div class="card"><h3>Dental Care</h3><p>Modern pain-free dental treatments.</p></div>
</section>
<footer>Contact: 9822001122 · Pune</footer>`,
      modeNote: 'preset',
    },
  },
];
