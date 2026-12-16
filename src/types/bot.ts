export type BotMode = 'data_extractor' | 'design_xray' | 'site_finder' | 'design_advisor';

export type WorkspaceView = 'workspace' | 'python_code' | 'setup_guide';

export type CodeOutputFormat = 'html_css_js' | 'tailwind' | 'react_tsx';

export type LiveStepStatus = 'pending' | 'running' | 'done' | 'error';

export type LiveTone = 'green' | 'blue' | 'red';

export interface LiveStepItem {
  id: string;
  label: string;
  detail?: string;
  status: LiveStepStatus;
  timestamp?: string;
}

export interface LiveFeedEntry {
  id: string;
  timestamp: string;
  tag: string;
  message: string;
  dataPreview?: string;
  tone: LiveTone;
}

export interface LiveCodeLine {
  id: string;
  lineNo: number;
  code: string;
  tone: LiveTone;
}

export interface ExtractionStepLog {
  timestamp: string;
  message: string;
}

export interface DataHygieneSummary {
  totalRaw: number;
  duplicatesRemoved: number;
  validRows: number;
  invalidUdise: number;
  invalidMobile: number;
}

export interface SavedPortalProfile {
  id: string;
  name: string;
  url: string;
  command: string;
  usePersistentSession: boolean;
  maxPages: number;
}

export interface ExtractionCheckpoint {
  url: string;
  command: string;
  savedAt: string;
  response: DataExtractResponse;
}

export interface DataExtractRequest {
  url: string;
  command: string;
  usePersistentSession: boolean;
  maxPages: number;
  enableJsonSniffer?: boolean;
  demoPresetId?: string;
}

export interface DataExtractResponse {
  sourceUrl: string;
  strategySummaryMarathi: string;
  columns: string[];
  rows: Record<string, string>[];
  hygiene: DataHygieneSummary;
  pdfLinks: string[];
  logs: ExtractionStepLog[];
  modeNote: 'live' | 'preset';
}

export interface TechStackItem {
  technology: string;
  category: string;
  roleMarathi: string;
}

export interface NetworkCallInfo {
  url: string;
  type: string;
  status: string;
}

export interface ColorSwatch {
  color: string;
  count: number;
}

export interface SeoHealthMetrics {
  titleLength: number;
  metaDescription: string;
  viewportMeta: string;
  ogTitle: string;
  h1Count: number;
  totalImages: number;
  missingAltCount: number;
  totalScripts: number;
  totalStylesheets: number;
}

export interface ReusableCodeBundle {
  html: string;
  css: string;
  js: string;
}

export interface DesignAnalysisResult {
  sourceUrl: string;
  pageTitle: string;
  codeFormat: CodeOutputFormat;
  overviewMarathi: string;
  techStack: TechStackItem[];
  jsLogicMarathi: string;
  apiNetworkMarathi: string;
  cssAnimationMarathi: string;
  responsiveMobileMarathi: string;
  seoPerformanceMarathi: string;
  seoMetrics: SeoHealthMetrics;
  colors: ColorSwatch[];
  fonts: string[];
  keyframes: string[];
  mediaQueries: string[];
  svgs: string[];
  networkCalls: NetworkCallInfo[];
  reusableCode: ReusableCodeBundle;
  modeNote: 'live' | 'preset';
}

export type SiteFinderRegion = 'india' | 'global';
export type SiteFinderStyle = 'any' | 'modern' | 'minimal' | 'bold';

export interface ReferenceSiteItem {
  name: string;
  url: string;
  styleTag: string;
  bestSection: string;
  primaryColors: string[];
  designScore: number;
  liveStatus: 'live' | 'unreachable' | 'unchecked';
  httpCode?: number;
  highlight: string;
}

export interface GroundedSourceLink {
  url: string;
  title?: string;
}

export interface SiteFinderResponse {
  query: string;
  normalizedCategory: string;
  region: SiteFinderRegion;
  style: SiteFinderStyle;
  sites: ReferenceSiteItem[];
  sources: GroundedSourceLink[];
  modeNote: 'live' | 'preset';
}

export interface AdvisorPaletteSwatch {
  role: string;
  hex: string;
  usage: string;
}

export interface SectionAdviceItem {
  section: string;
  selector: string;
  issue: string;
  recommendedStyle: string;
  recommendedColors: string[];
  recommendedAnimation: string;
  priority: 'High' | 'Medium' | 'Low';
  cssSnippet: string;
}

export interface DesignAdvisorResponse {
  sourceLabel: string;
  category: string;
  referenceUrl?: string;
  overallScore: number;
  colorScore: number;
  layoutScore: number;
  issuesCount: number;
  detectedSections: string[];
  currentColors: string[];
  recommendedPalette: AdvisorPaletteSwatch[];
  recommendedFonts: {
    heading: string;
    body: string;
  };
  sectionAdvice: SectionAdviceItem[];
  upgradeCss: string;
  previewHtml: string;
  modeNote: 'live' | 'preset';
}

export interface PythonBundleResponse {
  pythonCode: string;
  requirementsTxt: string;
  launcherBat?: string;
}
