# -*- coding: utf-8 -*-
"""
PCS SUPER BOT — Web Data Extractor & Tech/Design X-Ray Studio
Stack: Python, Streamlit, Playwright (Stealth), Pandas, BeautifulSoup, OpenPyXL, google-genai
Models: gemini-4-hydrogen / gemini-3.8-flash (Auto-Fallback for Data, Voice, X-Ray & Design Advisor)
"""

from __future__ import annotations

import asyncio
import hashlib
import html as html_lib
import io
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import zipfile
from datetime import datetime
from typing import TYPE_CHECKING, Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import streamlit as st
import streamlit.components.v1 as components

if TYPE_CHECKING:
    import pandas as pd
    from google import genai
    from google.genai import types
    from playwright.sync_api import BrowserContext, Page

if sys.platform.startswith("win"):
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

BOT_VERSION = "v3.1"
REPO_API_BASE = "https://api.github.com/repos/padmakarshinde043-byte/PCS-BOT/contents"
REPO_RAW_BASE = "https://raw.githubusercontent.com/padmakarshinde043-byte/PCS-BOT/main"
SESSION_DIR = os.path.abspath("./pcs_browser_session")
CHECKPOINT_FILE = os.path.abspath("./pcs_checkpoints.json")
PROFILES_FILE = os.path.abspath("./pcs_profiles.json")
CDP_DEBUG_PORT = 9222


def _load_local_env_file(env_path: str) -> None:
    if not os.path.isfile(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k and k not in os.environ:
                    os.environ[k] = v
    except Exception:
        pass


_load_local_env_file(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
_load_local_env_file(os.path.abspath(".env"))


def _pd() -> Any:
    import pandas as _pandas
    return _pandas


def _bs4() -> Any:
    from bs4 import BeautifulSoup as _BeautifulSoup
    return _BeautifulSoup


def _genai_mod() -> Tuple[Any, Any]:
    from google import genai as _genai
    from google.genai import types as _types
    return _genai, _types


def _sync_playwright() -> Any:
    from playwright.sync_api import sync_playwright as _sp
    return _sp

FAST_CHROMIUM_ARGS = [
    "--disable-blink-features=AutomationControlled",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-features=TranslateUI,OptimizationHints,MediaRouter",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--no-sandbox",
]

STEALTH_INIT_JS = """
Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
window.chrome = window.chrome || { runtime: {} };
"""


def detect_local_chromium_path() -> str:
    local_app = os.environ.get("LOCALAPPDATA", "")
    prog_files = os.environ.get("PROGRAMFILES", "")
    prog_x86 = os.environ.get("PROGRAMFILES(X86)", "")
    user_prof = os.environ.get("USERPROFILE", "")
    candidates = [
        os.path.join(local_app, "Chromium", "Application", "chrome.exe"),
        os.path.join(prog_files, "Chromium", "Application", "chrome.exe"),
        os.path.join(prog_x86, "Chromium", "Application", "chrome.exe"),
        r"C:\Chromium\chrome.exe",
        os.path.join(user_prof, "Desktop", "chrome-win", "chrome.exe"),
        os.path.join(local_app, "Thorium", "Application", "thorium.exe"),
        os.path.join(prog_files, "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(prog_x86, "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(local_app, "Google", "Chrome", "Application", "chrome.exe"),
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
    ]
    for path_item in candidates:
        if path_item and os.path.isfile(path_item):
            return path_item
    # Fallback: Playwright's bundled Chromium binary
    pw_root = os.path.join(local_app, "ms-playwright")
    if os.path.isdir(pw_root):
        try:
            for d in sorted(os.listdir(pw_root), reverse=True):
                if d.startswith("chromium-"):
                    for sub in ("chrome-win64", "chrome-win"):
                        exe = os.path.join(pw_root, d, sub, "chrome.exe")
                        if os.path.isfile(exe):
                            return exe
        except Exception:
            pass
    return ""


def prune_browser_cache(session_dir: str) -> None:
    """Keep cookies and login session, remove heavy cache folders for fast boot."""
    default_dir = os.path.join(session_dir, "Default")
    for folder in ("Cache", "Code Cache", "GPUCache", "DawnCache", "GrShaderCache", "ShaderCache"):
        target = os.path.join(default_dir, folder)
        if os.path.isdir(target):
            shutil.rmtree(target, ignore_errors=True)
    for top_folder in ("GrShaderCache", "ShaderCache", "GraphiteDawnCache"):
        target = os.path.join(session_dir, top_folder)
        if os.path.isdir(target):
            shutil.rmtree(target, ignore_errors=True)


def _is_cdp_port_open(port: int = CDP_DEBUG_PORT) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.25):
            return True
    except Exception:
        return False


def ensure_warm_cdp_browser(port: int = CDP_DEBUG_PORT) -> bool:
    """Ensure a warm persistent Chromium window with remote debugging is running."""
    if _is_cdp_port_open(port):
        return True
    exe = detect_local_chromium_path()
    if not exe or not os.path.isfile(exe):
        return False
    os.makedirs(SESSION_DIR, exist_ok=True)
    prune_browser_cache(SESSION_DIR)
    cmd = [
        exe,
        f"--remote-debugging-port={port}",
        f"--user-data-dir={SESSION_DIR}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-sync",
        "--disable-background-networking",
        "--disable-gpu",
        "--start-maximized",
        "about:blank",
    ]
    if "ms-playwright" in exe.lower():
        cmd.append("--no-sandbox")
    flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
    try:
        subprocess.Popen(cmd, creationflags=flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        return False
    deadline = time.time() + 10.0
    while time.time() < deadline:
        if _is_cdp_port_open(port):
            return True
        time.sleep(0.15)
    return False


def _download_github_file(filename: str) -> bytes:
    """Download latest file directly from GitHub API (no CDN cache), fallback to raw."""
    ts = int(time.time())
    urls = [
        (
            f"{REPO_API_BASE}/{filename}?ref=main&t={ts}",
            {
                "User-Agent": "PCS-SUPER-BOT-Updater",
                "Accept": "application/vnd.github.raw",
                "Cache-Control": "no-cache",
            },
        ),
        (
            f"{REPO_RAW_BASE}/{filename}?t={ts}",
            {
                "User-Agent": "PCS-SUPER-BOT-Updater",
                "Cache-Control": "no-cache",
            },
        ),
    ]
    last_err: Optional[Exception] = None
    for url, headers in urls:
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = resp.read()
                if data:
                    return data
        except Exception as exc:
            last_err = exc
    raise RuntimeError(f"GitHub download failed for {filename}: {last_err}")


def check_and_update_bot() -> Tuple[bool, str]:
    """Check GitHub for latest pcs_super_bot.py and PCS_SUPER_BOT.bat updates."""
    bot_dir = os.path.dirname(os.path.abspath(__file__))
    py_path = os.path.abspath(__file__)
    bat_path = os.path.join(bot_dir, "PCS_SUPER_BOT.bat")
    desktop_bat = os.path.join(os.path.expanduser("~"), "Desktop", "PCS_SUPER_BOT.bat")

    updated_parts: List[str] = []

    new_py = _download_github_file("pcs_super_bot.py")
    if len(new_py) < 2000 or b"def main()" not in new_py:
        raise RuntimeError("Invalid update file received from GitHub.")

    old_py_hash = ""
    if os.path.isfile(py_path):
        with open(py_path, "rb") as fh:
            old_py_hash = hashlib.sha256(fh.read()).hexdigest()
    new_py_hash = hashlib.sha256(new_py).hexdigest()

    if old_py_hash != new_py_hash:
        tmp_py = py_path + ".tmp"
        with open(tmp_py, "wb") as fh:
            fh.write(new_py)
        os.replace(tmp_py, py_path)
        updated_parts.append("pcs_super_bot.py")

    try:
        new_bat_raw = _download_github_file("PCS_SUPER_BOT.bat")
        new_bat = new_bat_raw.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        if b"PCS SUPER BOT" in new_bat:
            old_bat = b""
            if os.path.isfile(bat_path):
                with open(bat_path, "rb") as fh:
                    old_bat = fh.read()
            if old_bat != new_bat:
                tmp_bat = bat_path + ".tmp"
                with open(tmp_bat, "wb") as fh:
                    fh.write(new_bat)
                os.replace(tmp_bat, bat_path)
                updated_parts.append("Launcher (.bat)")
                if os.path.isfile(desktop_bat):
                    tmp_desk = desktop_bat + ".tmp"
                    with open(tmp_desk, "wb") as fh:
                        fh.write(new_bat)
                    os.replace(tmp_desk, desktop_bat)
                cache_bat = os.path.join(bot_dir, ".fast_cache.bat")
                if os.path.isfile(cache_bat):
                    os.remove(cache_bat)
    except Exception:
        pass

    if updated_parts:
        return True, f"Updated: {', '.join(updated_parts)}"
    return False, "Already up to date."


def build_launch_kwargs(
    browser_mode: str = "Playwright Chromium (Fast)",
    custom_exe_path: str = "",
    headless: bool = False,
    maximize: bool = True,
) -> Dict[str, Any]:
    args = list(FAST_CHROMIUM_ARGS)
    if maximize and not headless:
        args.append("--start-maximized")
    kwargs: Dict[str, Any] = {
        "headless": headless,
        "args": args,
    }
    if browser_mode == "Custom Chromium (.exe Path)":
        exe = (custom_exe_path or "").strip().strip('"')
        if not exe or not os.path.isfile(exe):
            raise FileNotFoundError(
                f"Chromium executable not found: '{exe or 'empty'}'. Select a valid chrome.exe / chromium path."
            )
        kwargs["executable_path"] = exe
    elif browser_mode == "System Chrome":
        kwargs["channel"] = "chrome"
    return kwargs


def wait_until_browser_closed(context: BrowserContext, timeout_sec: int = 600) -> float:
    closed_flag = {"closed": False}

    def _on_close(*_args: Any) -> None:
        closed_flag["closed"] = True

    try:
        context.on("close", _on_close)
    except Exception:
        pass

    t_start = time.time()
    while not closed_flag["closed"] and (time.time() - t_start) < timeout_sec:
        try:
            open_pages = [pg for pg in context.pages if not pg.is_closed()]
        except Exception:
            break
        if not open_pages:
            break
        try:
            open_pages[0].wait_for_timeout(120)
        except Exception:
            break
    return round(time.time() - t_start, 2)


def test_browser_launch(
    browser_mode: str = "Playwright Chromium (Fast)",
    custom_exe_path: str = "",
) -> Tuple[int, float]:
    sync_playwright = _sync_playwright()
    t0 = time.time()
    launch_kw = build_launch_kwargs(browser_mode, custom_exe_path, headless=False, maximize=False)
    with sync_playwright() as p:
        browser = p.chromium.launch(**launch_kw)
        context = browser.new_context(viewport={"width": 1000, "height": 680})
        page = context.new_page()
        page.set_content(
            "<body style='margin:0;background:#070B14;color:#34D399;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh'>"
            "<div style='text-align:center'><h2>PCS SUPER BOT — Chromium Ready</h2>"
            "<p style='color:#94A3B8'>Close this browser window to test instant close detection.</p></div></body>"
        )
        open_ms = int((time.time() - t0) * 1000)
        held_sec = wait_until_browser_closed(context, timeout_sec=120)
        try:
            browser.close()
        except Exception:
            pass
    return open_ms, held_sec

st.set_page_config(
    page_title="PCS SUPER BOT",
    page_icon="🤖",
    layout="wide",
    initial_sidebar_state="expanded",
)

CUSTOM_CSS = """
<style>
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap');

:root {
    color-scheme: dark !important;
}

.stApp, [data-testid="stAppViewContainer"] {
    background-color: #070B14 !important;
    color: #E2E8F0 !important;
    font-family: 'Plus Jakarta Sans', sans-serif !important;
}

[data-testid="stHeader"] {
    background-color: #070B14 !important;
}

#MainMenu,
[data-testid="stMainMenu"],
[data-testid="stAppDeployButton"],
[data-testid="stToolbarActions"],
footer {
    display: none !important;
    visibility: hidden !important;
}

[data-testid="stSidebar"] {
    background-color: #0B1220 !important;
    border-right: 1px solid #1E293B !important;
}

html, body, [class*="css"] {
    font-family: 'Plus Jakarta Sans', sans-serif;
    color: #E2E8F0;
}

code, pre {
    font-family: 'JetBrains Mono', monospace !important;
}

.pcs-header {
    padding: 0.9rem 1.25rem;
    border: 1px solid #1E293B;
    border-radius: 10px;
    background: #0F172A;
    margin-bottom: 1rem;
}

.pcs-title {
    font-size: 1.5rem;
    font-weight: 700;
    color: #F8FAFC;
    margin: 0;
}

.pcs-kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin: 12px 0 16px 0;
}

.pcs-kpi-card {
    background: #0F172A;
    border: 1px solid #1E293B;
    border-radius: 10px;
    padding: 12px 14px;
}

.pcs-kpi-label {
    font-size: 0.78rem;
    color: #94A3B8;
    margin-bottom: 4px;
}

.pcs-kpi-value {
    font-family: 'JetBrains Mono', monospace;
    font-size: 1.45rem;
    font-weight: 700;
}

.pcs-green { color: #34D399 !important; }
.pcs-blue { color: #38BDF8 !important; }
.pcs-red { color: #FB7185 !important; }

.pcs-terminal {
    position: relative;
    overflow: hidden;
    background: #050911;
    border: 1px solid #1E293B;
    border-radius: 12px;
    padding: 14px 16px;
    margin: 12px 0 16px 0;
    font-family: 'JetBrains Mono', monospace;
}

.pcs-terminal::after {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    height: 2px;
    background: linear-gradient(90deg, transparent, rgba(52, 211, 153, 0.45), rgba(56, 189, 248, 0.45), transparent);
    animation: pcsScanline 3.2s linear infinite;
    pointer-events: none;
}

@keyframes pcsScanline {
    0% { top: 0%; opacity: 0.15; }
    50% { opacity: 0.5; }
    100% { top: 100%; opacity: 0.15; }
}

@keyframes pcsBlink {
    0%, 49% { opacity: 1; }
    50%, 100% { opacity: 0; }
}

.pcs-cursor {
    display: inline-block;
    width: 8px;
    height: 14px;
    background: #34D399;
    margin-left: 6px;
    vertical-align: middle;
    animation: pcsBlink 1s steps(2, start) infinite;
}

.pcs-term-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid #1E293B;
    padding-bottom: 8px;
    margin-bottom: 10px;
    font-size: 0.8rem;
}

.pcs-term-grid {
    display: grid;
    grid-template-columns: 1fr 1.35fr;
    gap: 12px;
}

.pcs-term-panel {
    background: #0B1220;
    border: 1px solid #1E293B;
    border-radius: 8px;
    padding: 10px 12px;
    font-size: 0.78rem;
}

.pcs-step-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 5px 4px;
    border-bottom: 1px solid rgba(30, 41, 59, 0.65);
    gap: 8px;
}

.pcs-step-row:last-child {
    border-bottom: none;
}

.pcs-code-line {
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
}
</style>
"""
st.markdown(CUSTOM_CSS, unsafe_allow_html=True)

DEVANAGARI_DIGIT_TABLE = str.maketrans({chr(0x0966 + i): str(i) for i in range(10)})


def to_english_digits(value: Any) -> str:
    return str(value if value is not None else "").translate(DEVANAGARI_DIGIT_TABLE)


def normalize_digits_deep(obj: Any) -> Any:
    if isinstance(obj, str):
        return to_english_digits(obj)
    if isinstance(obj, list):
        return [normalize_digits_deep(item) for item in obj]
    if isinstance(obj, dict):
        return {to_english_digits(k): normalize_digits_deep(v) for k, v in obj.items()}
    return obj


class LiveHackerConsole:
    """Real-time Dark Mode coding stream, step tracker, and live data feed."""

    def __init__(self, title: str, step_defs: List[Tuple[str, str]]) -> None:
        self.title = to_english_digits(title)
        self.placeholder = st.empty()
        self.steps: List[Dict[str, str]] = [
            {"id": sid, "label": to_english_digits(label), "status": "pending", "time": "--:--:--"}
            for sid, label in step_defs
        ]
        self.code_lines: List[Tuple[str, str]] = []
        self.feed_lines: List[Tuple[str, str, str, str]] = []
        self.render()

    def _now(self) -> str:
        return datetime.now().strftime("%H:%M:%S")

    def set_step(self, step_id: str, status: str, detail: Optional[str] = None) -> None:
        for step in self.steps:
            if step["id"] == step_id:
                step["status"] = status
                step["time"] = self._now()
                if detail:
                    step["label"] = to_english_digits(detail)
                break
        self.render()

    def push_code(self, code: str, tone: str = "green") -> None:
        self.code_lines.append((to_english_digits(code), tone))
        self.code_lines = self.code_lines[-10:]
        self.render()

    def push_feed(self, tag: str, message: str, tone: str = "blue") -> None:
        self.feed_lines.append((self._now(), to_english_digits(tag), to_english_digits(message), tone))
        self.feed_lines = self.feed_lines[-10:]
        self.render()

    def render(self) -> None:
        done_count = sum(1 for s in self.steps if s["status"] == "done")
        total = max(len(self.steps), 1)
        pct = int((done_count / total) * 100)
        is_running = any(s["status"] == "running" for s in self.steps)

        step_html_parts: List[str] = []
        for idx, s in enumerate(self.steps, start=1):
            st_val = s["status"]
            if st_val == "done":
                badge = '<span class="pcs-green">[DONE]</span>'
                cls = "pcs-green"
            elif st_val == "running":
                badge = '<span class="pcs-blue">[LIVE]</span>'
                cls = "pcs-blue"
            elif st_val == "error":
                badge = '<span class="pcs-red">[ERR ]</span>'
                cls = "pcs-red"
            else:
                badge = '<span style="color:#64748B">[WAIT]</span>'
                cls = ""
            safe_lbl = html_lib.escape(s["label"])
            step_html_parts.append(
                f'<div class="pcs-step-row">'
                f'<span class="{cls}">{idx}. {badge} {safe_lbl}</span>'
                f'<span style="color:#64748B;font-size:0.72rem;">{s["time"]}</span>'
                f"</div>"
            )

        code_html_parts: List[str] = []
        for line_txt, tone in self.code_lines:
            cls = f"pcs-{tone}" if tone in ("green", "blue", "red") else "pcs-green"
            code_html_parts.append(
                f'<div class="pcs-code-line {cls}">&gt; {html_lib.escape(line_txt)}</div>'
            )
        if is_running:
            code_html_parts.append(
                '<div class="pcs-code-line pcs-green">&gt; running...<span class="pcs-cursor"></span></div>'
            )

        feed_html_parts: List[str] = []
        for ts, tag, msg, tone in self.feed_lines:
            cls = f"pcs-{tone}" if tone in ("green", "blue", "red") else "pcs-blue"
            feed_html_parts.append(
                f'<div class="pcs-code-line">'
                f'<span style="color:#64748B">[{ts}]</span> '
                f'<span class="{cls}">[{html_lib.escape(tag)}]</span> '
                f'<span style="color:#E2E8F0">{html_lib.escape(msg)}</span>'
                f"</div>"
            )

        html_out = f"""
        <div class="pcs-terminal">
            <div class="pcs-term-head">
                <span class="pcs-green">● {html_lib.escape(self.title)}</span>
                <span class="pcs-blue">STEPS {done_count}/{total} ({pct}%)</span>
            </div>
            <div class="pcs-term-grid">
                <div class="pcs-term-panel">
                    <div class="pcs-blue" style="margin-bottom:6px;font-weight:600;">LIVE STEPS</div>
                    {"".join(step_html_parts)}
                </div>
                <div style="display:flex;flex-direction:column;gap:10px;">
                    <div class="pcs-term-panel">
                        <div class="pcs-green" style="margin-bottom:6px;font-weight:600;">CODE STREAM (pcs_engine.py)</div>
                        {"".join(code_html_parts) or '<div style="color:#64748B">Starting...</div>'}
                    </div>
                    <div class="pcs-term-panel">
                        <div class="pcs-blue" style="margin-bottom:6px;font-weight:600;">LIVE DATA FEED</div>
                        {"".join(feed_html_parts) or '<div style="color:#64748B">Waiting...</div>'}
                    </div>
                </div>
            </div>
        </div>
        """
        self.placeholder.markdown(html_out, unsafe_allow_html=True)


def apply_stealth(page: Page) -> None:
    page.add_init_script(STEALTH_INIT_JS)
    try:
        from playwright_stealth import stealth_sync  # type: ignore
        stealth_sync(page)
        return
    except Exception:
        pass
    try:
        from playwright_stealth import Stealth  # type: ignore
        Stealth().apply_stealth_sync(page)
    except Exception:
        pass


def human_delay(min_sec: float = 0.8, max_sec: float = 2.0) -> None:
    time.sleep(random.uniform(min_sec, max_sec))


def get_gemini_client(api_key: str) -> Any:
    clean_key = (api_key or "").strip()
    if not clean_key:
        raise ValueError("Set GEMINI_API_KEY in root .env file.")
    genai, _ = _genai_mod()
    return genai.Client(api_key=clean_key)


def normalize_url(raw_url: str) -> str:
    url = (raw_url or "").strip()
    if not url:
        return ""
    if not urlparse(url).scheme:
        url = "https://" + url
    return url


TEXT_MODEL_CANDIDATES: Tuple[str, ...] = ("gemini-4-hydrogen", "gemini-3.8-flash", "gemini-2.5-flash")
_RESOLVED_TEXT_MODEL: Optional[str] = None


def gemini_generate_content(
    client: Any,
    contents: Any,
    *,
    response_mime_type: Optional[str] = None,
    system_instruction: Optional[str] = None,
    tools: Optional[List[Any]] = None,
) -> Any:
    """Call Gemini with automatic 404 model fallback & session caching for the active API key."""
    global _RESOLVED_TEXT_MODEL
    _, types = _genai_mod()
    cfg_kwargs: Dict[str, Any] = {}
    if response_mime_type:
        cfg_kwargs["response_mime_type"] = response_mime_type
    if system_instruction:
        cfg_kwargs["system_instruction"] = system_instruction
    if tools:
        cfg_kwargs["tools"] = tools
    cfg = types.GenerateContentConfig(**cfg_kwargs) if cfg_kwargs else None

    ordered_models: List[str] = []
    if _RESOLVED_TEXT_MODEL:
        ordered_models.append(_RESOLVED_TEXT_MODEL)
    for m in TEXT_MODEL_CANDIDATES:
        if m not in ordered_models:
            ordered_models.append(m)

    last_exc: Optional[Exception] = None
    for model_name in ordered_models:
        try:
            resp = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=cfg,
            )
            _RESOLVED_TEXT_MODEL = model_name
            return resp
        except Exception as exc:
            err_txt = str(exc).upper()
            if "404" in err_txt or "NOT_FOUND" in err_txt or "NO LONGER AVAILABLE" in err_txt:
                last_exc = exc
                continue
            raise
    if last_exc is not None:
        raise last_exc
    raise RuntimeError("No working Gemini model available for this API key.")


def extract_json_block(text: str) -> Dict[str, Any]:
    cleaned = (text or "").strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    try:
        return json.loads(cleaned)
    except Exception:
        brace_match = re.search(r"\{[\s\S]*\}", cleaned)
        if brace_match:
            return json.loads(brace_match.group(0))
        raise


def transcribe_voice_command(api_key: str, audio_bytes: bytes) -> str:
    client = get_gemini_client(api_key)
    _, types = _genai_mod()
    audio_part = types.Part.from_bytes(data=audio_bytes, mime_type="audio/wav")
    response = gemini_generate_content(
        client,
        [
            "Transcribe this spoken command accurately into clear English text using ASCII digits (0-9). Return only the text.",
            audio_part,
        ],
    )
    return to_english_digits((response.text or "").strip())


def load_profiles() -> List[Dict[str, Any]]:
    if not os.path.exists(PROFILES_FILE):
        return []
    try:
        with open(PROFILES_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, list) else []
    except Exception:
        return []


def save_profile(profile: Dict[str, Any]) -> None:
    profiles = [p for p in load_profiles() if p.get("name") != profile.get("name")]
    profiles.insert(0, profile)
    with open(PROFILES_FILE, "w", encoding="utf-8") as f:
        json.dump(profiles, f, ensure_ascii=False, indent=2)


def delete_profile(name: str) -> None:
    profiles = [p for p in load_profiles() if p.get("name") != name]
    with open(PROFILES_FILE, "w", encoding="utf-8") as f:
        json.dump(profiles, f, ensure_ascii=False, indent=2)


def checkpoint_key(url: str) -> str:
    return hashlib.sha256(normalize_url(url).encode("utf-8")).hexdigest()[:16]


def load_checkpoint(url: str) -> Optional[Dict[str, Any]]:
    if not os.path.exists(CHECKPOINT_FILE):
        return None
    try:
        with open(CHECKPOINT_FILE, "r", encoding="utf-8") as f:
            store = json.load(f)
        return store.get(checkpoint_key(url))
    except Exception:
        return None


def save_checkpoint(url: str, completed_paths: List[str], records: List[Dict[str, Any]]) -> None:
    store: Dict[str, Any] = {}
    if os.path.exists(CHECKPOINT_FILE):
        try:
            with open(CHECKPOINT_FILE, "r", encoding="utf-8") as f:
                store = json.load(f)
        except Exception:
            store = {}
    store[checkpoint_key(url)] = {
        "url": normalize_url(url),
        "updated_at": datetime.now().isoformat(),
        "completed_paths": completed_paths,
        "records": records,
    }
    with open(CHECKPOINT_FILE, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False)


def clear_checkpoint(url: str) -> None:
    if not os.path.exists(CHECKPOINT_FILE):
        return
    try:
        with open(CHECKPOINT_FILE, "r", encoding="utf-8") as f:
            store = json.load(f)
        store.pop(checkpoint_key(url), None)
        with open(CHECKPOINT_FILE, "w", encoding="utf-8") as f:
            json.dump(store, f, ensure_ascii=False)
    except Exception:
        pass


def run_data_hygiene(df: pd.DataFrame) -> Tuple[pd.DataFrame, Dict[str, int]]:
    if df.empty:
        return df, {
            "total_raw": 0,
            "duplicates_removed": 0,
            "valid_rows": 0,
            "invalid_udise": 0,
            "invalid_mobile": 0,
        }

    total_raw = len(df)
    cleaned_df = df.drop_duplicates().reset_index(drop=True)
    duplicates_removed = total_raw - len(cleaned_df)

    udise_cols = [c for c in cleaned_df.columns if "udise" in str(c).lower()]
    mobile_cols = [
        c for c in cleaned_df.columns
        if any(k in str(c).lower() for k in ["mobile", "phone", "contact"])
    ]

    invalid_udise = 0
    invalid_mobile = 0
    flags: List[str] = []

    for _, row in cleaned_df.iterrows():
        row_issues: List[str] = []
        for uc in udise_cols:
            digits = re.sub(r"\D", "", str(row.get(uc, "")))
            if digits and not re.fullmatch(r"\d{11}", digits):
                invalid_udise += 1
                row_issues.append("Invalid UDISE")
        for mc in mobile_cols:
            digits = re.sub(r"\D", "", str(row.get(mc, "")))
            if digits.startswith("91") and len(digits) == 12:
                digits = digits[2:]
            if digits and not re.fullmatch(r"[6-9]\d{9}", digits):
                invalid_mobile += 1
                row_issues.append("Invalid Mobile")
        flags.append(", ".join(row_issues) if row_issues else "Valid")

    if udise_cols or mobile_cols:
        cleaned_df["Status"] = flags

    return cleaned_df, {
        "total_raw": total_raw,
        "duplicates_removed": duplicates_removed,
        "valid_rows": len(cleaned_df),
        "invalid_udise": invalid_udise,
        "invalid_mobile": invalid_mobile,
    }


def safe_sheet_name(raw_name: str, existing: set) -> str:
    cleaned = re.sub(r"[\\/*?:\[\]]", "_", str(raw_name)).strip() or "Sheet"
    base = cleaned[:28]
    candidate = cleaned[:31]
    idx = 1
    while candidate in existing:
        candidate = f"{base}_{idx}"[:31]
        idx += 1
    existing.add(candidate)
    return candidate


def _auto_fit_worksheet(ws: Any, df: pd.DataFrame) -> None:
    for idx, col in enumerate(df.columns, start=1):
        col_values = df[col].astype(str).tolist() if not df.empty else []
        max_len = max([len(str(col))] + [len(v) for v in col_values], default=12)
        col_letter = ws.cell(row=1, column=idx).column_letter
        ws.column_dimensions[col_letter].width = min(max_len + 4, 48)


def dataframe_to_multisheet_excel(
    df: pd.DataFrame,
    hygiene: Dict[str, int],
) -> bytes:
    pd = _pd()
    output = io.BytesIO()
    used_names: set = set()

    summary_rows = [
        {"Metric": "Raw Rows", "Value": hygiene.get("total_raw", len(df))},
        {"Metric": "Duplicates Removed", "Value": hygiene.get("duplicates_removed", 0)},
        {"Metric": "Valid Rows", "Value": hygiene.get("valid_rows", len(df))},
        {"Metric": "Invalid UDISE", "Value": hygiene.get("invalid_udise", 0)},
        {"Metric": "Invalid Mobile", "Value": hygiene.get("invalid_mobile", 0)},
        {"Metric": "Created At", "Value": datetime.now().strftime("%Y-%m-%d %H:%M:%S")},
    ]
    summary_df = pd.DataFrame(summary_rows)

    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        summary_name = safe_sheet_name("Summary", used_names)
        summary_df.to_excel(writer, index=False, sheet_name=summary_name)
        _auto_fit_worksheet(writer.sheets[summary_name], summary_df)

        all_name = safe_sheet_name("All_Data", used_names)
        df.to_excel(writer, index=False, sheet_name=all_name)
        _auto_fit_worksheet(writer.sheets[all_name], df)

        group_col = next(
            (c for c in ["Taluka", "Department", "District", "Level_1"] if c in df.columns),
            None,
        )
        if group_col:
            for grp_val, grp_df in df.groupby(group_col, sort=False):
                if len(used_names) >= 25:
                    break
                sname = safe_sheet_name(str(grp_val), used_names)
                grp_df.to_excel(writer, index=False, sheet_name=sname)
                _auto_fit_worksheet(writer.sheets[sname], grp_df)

    output.seek(0)
    return output.getvalue()


def push_to_google_apps_script(webhook_url: str, df: pd.DataFrame) -> Tuple[bool, str]:
    payload = json.dumps(
        {
            "columns": df.columns.tolist(),
            "rows": df.fillna("").to_dict(orient="records"),
            "uploaded_at": datetime.now().isoformat(),
        },
        ensure_ascii=False,
    ).encode("utf-8")

    req = urllib.request.Request(
        webhook_url.strip(),
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return 200 <= resp.status < 300, f"HTTP {resp.status}"


def _is_apps_script_banner(text: str) -> bool:
    low = (text or "").strip().lower()
    if not low:
        return False
    return (
        "created by a google apps script user" in low
        or ("report abuse" in low and "learn more" in low and len(low) < 220)
    )


def wait_for_app_frames(page: Page, max_wait_sec: float = 8.0) -> None:
    """Wait for nested iframes (e.g. Google Apps Script userHtmlFrame) to populate."""
    deadline = time.time() + max_wait_sec
    while time.time() < deadline and not page.is_closed():
        try:
            frames = list(page.frames)
            if len(frames) > 1:
                for fr in frames:
                    if fr == page.main_frame:
                        continue
                    try:
                        cnt = fr.locator("select, table, form, input, button").count()
                        if cnt > 0:
                            return
                    except Exception:
                        pass
            else:
                cnt_main = page.locator("select, table, input").count()
                if cnt_main > 0:
                    # Wait briefly in case an iframe is still mounting
                    page.wait_for_timeout(500)
                    if len(page.frames) == 1:
                        return
        except Exception:
            pass
        try:
            page.wait_for_timeout(250)
        except Exception:
            break


def get_active_content_frame(page: Page) -> Any:
    """Return the richest frame (handles Google Apps Script sandbox/userHtmlFrame)."""
    best_frame = page.main_frame
    best_score = -999
    try:
        for fr in page.frames:
            score = 0
            try:
                f_name = (fr.name or "").lower()
                f_url = (fr.url or "").lower()
                if "userhtmlframe" in f_name or "googleusercontent.com" in f_url:
                    score += 40
                sel_cnt = fr.locator("select").count()
                tbl_cnt = fr.locator("table").count()
                btn_cnt = fr.locator("button, input, a").count()
                score += sel_cnt * 50 + tbl_cnt * 12 + min(btn_cnt, 10) * 3
                if fr == page.main_frame:
                    body_txt = (fr.inner_text("body") or "")[:300]
                    if _is_apps_script_banner(body_txt):
                        score -= 80
            except Exception:
                score = -500
            if score > best_score:
                best_score = score
                best_frame = fr
    except Exception:
        return page.main_frame
    return best_frame


def get_combined_page_html(page: Optional[Page]) -> str:
    if not page or page.is_closed():
        return ""
    parts: List[str] = []
    # Put active child frames FIRST so AI strategy sees real app DOM before outer shell scripts
    try:
        active_fr = get_active_content_frame(page)
        if active_fr and active_fr != page.main_frame:
            parts.append(active_fr.content())
    except Exception:
        pass
    try:
        for fr in page.frames:
            if fr == page.main_frame:
                continue
            try:
                f_html = fr.content()
                if f_html and len(f_html) > 80 and f_html not in parts:
                    parts.append(f_html)
            except Exception:
                pass
    except Exception:
        pass
    try:
        main_html = page.content()
        if main_html and main_html not in parts:
            parts.append(main_html)
    except Exception:
        pass
    return "\n".join(parts)


def get_combined_page_text(page: Optional[Page]) -> str:
    if not page or page.is_closed():
        return ""
    parts: List[str] = []
    try:
        for fr in page.frames:
            if fr == page.main_frame:
                continue
            try:
                t_fr = fr.inner_text("body")
                if t_fr and len(t_fr.strip()) > 20 and not _is_apps_script_banner(t_fr):
                    parts.append(t_fr)
            except Exception:
                pass
    except Exception:
        pass
    try:
        t_main = page.inner_text("body")
        if t_main and (not parts or not _is_apps_script_banner(t_main)):
            parts.append(t_main)
    except Exception:
        pass
    return "\n\n".join(parts)


def open_login_browser_session(
    url: str,
    browser_mode: str = "Playwright Chromium (Fast)",
    custom_exe_path: str = "",
) -> Tuple[int, float]:
    sync_playwright = _sync_playwright()
    target_url = normalize_url(url)
    if not target_url:
        raise ValueError("Enter a valid URL.")
    os.makedirs(SESSION_DIR, exist_ok=True)
    prune_browser_cache(SESSION_DIR)

    t0 = time.time()
    used_cdp = ensure_warm_cdp_browser(CDP_DEBUG_PORT)
    if used_cdp:
        with sync_playwright() as p:
            browser = p.chromium.connect_over_cdp(f"http://127.0.0.1:{CDP_DEBUG_PORT}")
            context = browser.contexts[0] if browser.contexts else browser.new_context(no_viewport=True)
            reusable = next(
                (pg for pg in context.pages if not pg.is_closed() and pg.url in ("about:blank", "")),
                None,
            )
            page = reusable if reusable is not None else context.new_page()
            apply_stealth(page)
            open_ms = int((time.time() - t0) * 1000)
            try:
                page.bring_to_front()
                page.goto(target_url, wait_until="commit", timeout=30000)
            except Exception:
                pass

            t_wait = time.time()
            while (time.time() - t_wait) < 600:
                try:
                    if page.is_closed() or not browser.is_connected():
                        break
                    page.wait_for_timeout(120)
                except Exception:
                    break
            held_sec = round(time.time() - t_wait, 2)
            try:
                browser.close()
            except Exception:
                pass
        return open_ms, held_sec

    launch_kw = build_launch_kwargs(browser_mode, custom_exe_path, headless=False, maximize=True)
    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=SESSION_DIR,
            no_viewport=True,
            ignore_https_errors=True,
            **launch_kw,
        )
        page = context.pages[0] if context.pages else context.new_page()
        apply_stealth(page)
        open_ms = int((time.time() - t0) * 1000)
        try:
            page.goto(target_url, wait_until="commit", timeout=30000)
        except Exception:
            pass

        held_sec = wait_until_browser_closed(context, timeout_sec=600)
        try:
            context.close()
        except Exception:
            pass
    return open_ms, held_sec


def plan_extraction_strategy(
    client: genai.Client,
    html_snippet: str,
    user_command: str,
) -> Dict[str, Any]:
    _, types = _genai_mod()
    prompt = f"""
You are a Playwright automation engineer.
Command: "{user_command}"

Analyze this HTML and return valid JSON only:
{{
  "dropdown_selectors": ["ordered CSS selectors e.g. select#district, select#taluka"],
  "submit_button_selector": "CSS selector or empty string",
  "next_page_selector": "Next page CSS selector or empty string",
  "target_columns": ["column names"],
  "strategy_summary": "short 1-line plan in English"
}}

HTML:
{html_snippet[:14000]}
"""
    try:
        response = gemini_generate_content(
            client,
            prompt,
            response_mime_type="application/json",
        )
        return extract_json_block(response.text or "{}")
    except Exception:
        return {
            "dropdown_selectors": [],
            "submit_button_selector": "",
            "next_page_selector": "",
            "target_columns": [],
            "strategy_summary": "Auto table, JSON sniffer, and dropdown scan.",
        }


def parse_tables_with_bs4(
    html: str,
    context_meta: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    BeautifulSoup = _bs4()
    soup = BeautifulSoup(html, "html.parser")
    rows_out: List[Dict[str, Any]] = []
    meta = context_meta or {}

    for table in soup.find_all("table"):
        if _is_apps_script_banner(table.get_text(" ", strip=True)):
            continue
        headers: List[str] = []
        thead = table.find("thead")
        if thead:
            headers = [th.get_text(" ", strip=True) for th in thead.find_all(["th", "td"])]

        for r_idx, tr in enumerate(table.find_all("tr")):
            cells = tr.find_all(["td", "th"])
            if not cells:
                continue
            cell_texts = [c.get_text(" ", strip=True) for c in cells]

            if r_idx == 0 and not headers and all(c.name == "th" for c in cells):
                headers = cell_texts
                continue
            if not any(cell_texts):
                continue
            if _is_apps_script_banner(" ".join(cell_texts)):
                continue
            if not headers:
                headers = [f"Column_{i + 1}" for i in range(len(cell_texts))]

            record: Dict[str, Any] = dict(meta)
            for idx, val in enumerate(cell_texts):
                col_name = headers[idx] if idx < len(headers) and headers[idx] else f"Column_{idx + 1}"
                record[col_name] = val
            rows_out.append(record)

    return rows_out


def _flatten_nested_hierarchy(
    node: Any,
    context_meta: Dict[str, str],
    prefix_cols: Optional[List[str]] = None,
    max_rows: int = 400,
) -> List[Dict[str, Any]]:
    """Flatten nested JSON dicts/lists (e.g. District -> Taluka -> Cluster -> Schools) into tabular rows."""
    rows: List[Dict[str, Any]] = []
    cols = list(prefix_cols or [])

    if isinstance(node, list):
        if (len(node) >= 2 and all(isinstance(x, dict) for x in node[:5])) or (
            len(node) == 1 and isinstance(node[0], dict) and len(node[0]) >= 2
        ):
            for item in node[:max_rows]:
                flat: Dict[str, Any] = dict(context_meta)
                for k, v in item.items():
                    flat[str(k)] = json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v)
                rows.append(flat)
            return rows
        if len(node) >= 2 and all(isinstance(x, (str, int, float)) for x in node[:5]):
            for item in node[:max_rows]:
                rec: Dict[str, Any] = dict(context_meta)
                for idx, pval in enumerate(cols, start=1):
                    rec[f"Level_{idx}"] = pval
                rec["Item"] = str(item)
                rows.append(rec)
            return rows

    if isinstance(node, dict):
        # Search for direct object list first
        for val in node.values():
            if isinstance(val, list) and (
                (len(val) >= 2 and all(isinstance(x, dict) for x in val[:5]))
                or (len(val) == 1 and isinstance(val[0], dict) and len(val[0]) >= 2)
            ):
                return _flatten_nested_hierarchy(val, context_meta, cols, max_rows)
        # Try flattening nested dictionary hierarchy (depth >= 2)
        if len(cols) < 4:
            for k, val in node.items():
                if len(rows) >= max_rows:
                    break
                if isinstance(val, (dict, list)):
                    sub_rows = _flatten_nested_hierarchy(val, context_meta, [*cols, str(k)], max_rows - len(rows))
                    rows.extend(sub_rows)
    return rows[:max_rows]


def extract_records_from_json_payload(payload: Any, context_meta: Dict[str, str]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []

    def inspect(node: Any) -> Optional[List[Dict[str, Any]]]:
        if isinstance(node, list) and (
            (len(node) >= 2 and all(isinstance(x, dict) for x in node[:5]))
            or (len(node) == 1 and isinstance(node[0], dict) and len(node[0]) >= 2)
        ):
            return node
        if isinstance(node, dict):
            for val in node.values():
                found = inspect(val)
                if found:
                    return found
        return None

    arr = inspect(payload)
    if arr:
        for item in arr[:250]:
            flat: Dict[str, Any] = dict(context_meta)
            for k, v in item.items():
                flat[str(k)] = json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v)
            rows.append(flat)
        return rows

    # Fallback: flatten nested district/taluka/school style JSON dictionaries
    return _flatten_nested_hierarchy(payload, context_meta, max_rows=250)


def extract_records_from_text_payload(raw_text: str, context_meta: Dict[str, str]) -> List[Dict[str, Any]]:
    """Decode JSON, JSONP, or Google Apps Script RPC/batchexecute text payloads."""
    txt = (raw_text or "").strip()
    if not txt or len(txt) < 15:
        return []
    if txt.startswith(")]}'"):
        txt = txt.split("\n", 1)[1].strip() if "\n" in txt else txt[4:].strip()
    try:
        parsed = json.loads(txt)
        if isinstance(parsed, (dict, list)):
            recs = extract_records_from_json_payload(parsed, context_meta)
            if recs:
                return recs
    except Exception:
        pass
    # Look for embedded JSON array of objects inside text/JS wrapper
    m = re.search(r"\[\s*\{[\s\S]{10,40000}?\}\s*\]", txt)
    if m:
        try:
            arr = json.loads(m.group(0))
            if isinstance(arr, list) and len(arr) >= 1:
                return extract_records_from_json_payload(arr, context_meta)
        except Exception:
            pass
    return []


def extract_embedded_script_records(html_text: str, context_meta: Dict[str, str]) -> List[Dict[str, Any]]:
    """Layer 3: Scan <script> blocks for embedded JSON arrays, __NEXT_DATA__, or lookup maps."""
    if not html_text or len(html_text) < 60:
        return []
    BeautifulSoup = _bs4()
    soup = BeautifulSoup(html_text, "html.parser")
    collected: List[Dict[str, Any]] = []

    for script_tag in soup.find_all("script"):
        src = (script_tag.get("src") or "").lower()
        if src:
            continue
        body = (script_tag.string or script_tag.get_text() or "").strip()
        if not body or len(body) < 40:
            continue
        if len(body) > 400000:
            body = body[:400000]

        # 1. Direct JSON script tags (Next.js / Nuxt / JSON-LD)
        if (script_tag.get("type") or "").lower() in ("application/json", "application/ld+json"):
            recs = extract_records_from_text_payload(body, {**context_meta, "Source": "Script_JSON"})
            if recs:
                collected.extend(recs)
                continue

        # 2. Inline JS object/array literals like `var data = [{...}, {...}]` or nested hierarchy
        for match in re.finditer(r"(\[\s*\{[^\[\]]{10,8000}\}(?:\s*,\s*\{[^\[\]]{10,8000}\}){1,}\s*\])", body):
            try:
                parsed_arr = json.loads(match.group(1))
                recs = extract_records_from_json_payload(parsed_arr, {**context_meta, "Source": "Inline_JS"})
                if recs:
                    collected.extend(recs)
                    break
            except Exception:
                continue

        if len(collected) >= 250:
            break

        # 3. JSON.parse('...') patterns inside Google Apps Script / SPA hydration
        for jp_match in re.finditer(r"JSON\.parse\(\s*(['\"])([\s\S]{30,80000}?)\1\s*\)", body):
            try:
                raw_escaped = jp_match.group(2)
                decoded = bytes(raw_escaped, "utf-8").decode("unicode_escape")
                recs = extract_records_from_text_payload(decoded, {**context_meta, "Source": "Hydrated_State"})
                if recs:
                    collected.extend(recs)
                    break
            except Exception:
                continue

    return collected[:300]


def extract_universal_dom_rows(fr_obj: Any, page_html: str, context_meta: Dict[str, str]) -> Tuple[List[Dict[str, Any]], str]:
    """Layer 5: Try Table -> ARIA Grid -> Repeated Cards -> Select Options."""
    # 5A: Standard HTML <table> (filtering banners & form-wrapper tables)
    table_rows = parse_tables_with_bs4(page_html, context_meta=context_meta)
    clean_tables: List[Dict[str, Any]] = []
    for row in table_rows:
        joined = " ".join(str(v) for k, v in row.items() if k not in context_meta).strip()
        if joined and not _is_apps_script_banner(joined):
            clean_tables.append(row)
    if clean_tables:
        return clean_tables, "HTML Table"

    # 5B: ARIA Grid / MUI DataGrid / AG-Grid
    try:
        grid_rows = fr_obj.evaluate(
            """() => {
                const grids = document.querySelectorAll('[role="grid"], [role="table"]');
                const out = [];
                grids.forEach((g) => {
                    const headers = Array.from(g.querySelectorAll('[role="columnheader"]')).map(h => h.innerText.trim());
                    const rEls = g.querySelectorAll('[role="row"]');
                    rEls.forEach((r, idx) => {
                        const cells = Array.from(r.querySelectorAll('[role="gridcell"], [role="cell"]')).map(c => c.innerText.trim());
                        if (!cells.length || !cells.some(Boolean)) return;
                        const rec = {};
                        cells.forEach((val, ci) => {
                            const key = headers[ci] || ('Column_' + (ci + 1));
                            rec[key] = val;
                        });
                        out.push(rec);
                    });
                });
                return out.slice(0, 200);
            }"""
        )
        if isinstance(grid_rows, list) and grid_rows:
            return [{**context_meta, **r} for r in grid_rows if isinstance(r, dict)], "ARIA Grid"
    except Exception:
        pass

    # 5C: Repeated Cards / List Items (3+ structured siblings)
    try:
        card_rows = fr_obj.evaluate(
            """() => {
                const candidates = [];
                document.querySelectorAll('div, ul, section, main').forEach((parent) => {
                    const kids = Array.from(parent.children).filter(el => {
                        const tag = el.tagName;
                        if (['SCRIPT','STYLE','HEADER','NAV','FOOTER'].includes(tag)) return false;
                        const txt = (el.innerText || '').trim();
                        return txt.length >= 12 && txt.length <= 600 && txt.split('\\n').filter(Boolean).length >= 2;
                    });
                    if (kids.length >= 3) {
                        const firstClass = kids[0].className || kids[0].tagName;
                        const sameKind = kids.filter(k => (k.className || k.tagName) === firstClass);
                        if (sameKind.length >= 3 && sameKind.length > candidates.length) {
                            candidates.length = 0;
                            sameKind.slice(0, 120).forEach(k => candidates.push(k));
                        }
                    }
                });
                return candidates.map((card) => {
                    const lines = (card.innerText || '').split('\\n').map(s => s.trim()).filter(Boolean);
                    const rec = {};
                    lines.slice(0, 8).forEach((ln, idx) => {
                        if (ln.includes(':') && ln.indexOf(':') < 30) {
                            const parts = ln.split(':');
                            const k = parts[0].trim();
                            const v = parts.slice(1).join(':').trim();
                            if (k && v) { rec[k] = v; return; }
                        }
                        rec['Field_' + (idx + 1)] = ln;
                    });
                    return rec;
                });
            }"""
        )
        if isinstance(card_rows, list) and len(card_rows) >= 3:
            return [{**context_meta, **r} for r in card_rows if isinstance(r, dict)], "Repeated Cards"
    except Exception:
        pass

    return [], "None"


def verify_rows_against_command(
    client: Any,
    user_command: str,
    rows: List[Dict[str, Any]],
    context_hint: str = "",
) -> Tuple[bool, str]:
    """Layer 6: Quality Gate — verify captured rows actually answer user_command (not boilerplate/banner)."""
    if not rows:
        return False, "No rows captured."

    sample_clean: List[Dict[str, Any]] = []
    for r in rows[:5]:
        joined = " ".join(str(v) for v in r.values()).strip()
        if _is_apps_script_banner(joined):
            continue
        sample_clean.append({k: str(v)[:100] for k, v in list(r.items())[:8]})
    if not sample_clean:
        return False, "Only boilerplate/banner text found."

    _, types = _genai_mod()
    prompt = f"""
You are a strict Data Extraction Quality Auditor.
User Command: "{user_command}"
Page Context: {context_hint}
Total Extracted Rows: {len(rows)}
Sample Rows: {json.dumps(sample_clean, ensure_ascii=False)}

Check: Are these rows real, relevant target data matching the user's command (OR are they just a welcome/guidelines notice, cookie banner, navbar links, or fake/unrelated text)?
Note: If total rows >= 5 or rows contain names/codes/numbers/selected dropdown records matching the page, return is_real_data: true.
If total rows <= 4 and they look like instructions/guidelines/rules on a welcome step before entering dropdowns/filters, return is_real_data: false.

Return JSON only:
{{"is_real_data": true, "reason": "short 1-line reason"}}
"""
    try:
        resp = gemini_generate_content(
            client,
            prompt,
            response_mime_type="application/json",
        )
        verdict = extract_json_block(resp.text or '{"is_real_data": true}')
        return bool(verdict.get("is_real_data", True)), str(verdict.get("reason", "Verified"))
    except Exception:
        return True, "Heuristic pass"


def ai_vision_extract_or_navigate(
    client: Any,
    page: Page,
    user_command: str,
    context_meta: Dict[str, str],
) -> Dict[str, Any]:
    """Layer 8: Multimodal Screenshot Fallback when DOM layers yield no verified data."""
    _, types = _genai_mod()
    try:
        png_bytes = page.screenshot(full_page=False)
        img_part = types.Part.from_bytes(data=png_bytes, mime_type="image/png")
        prompt = f"""
You are inspecting a live browser screenshot because DOM extraction did not find verified data yet.
User Command: "{user_command}"

Look at the screenshot carefully:
- If the target data is visible on screen (tables, cards, school names, fields, list items), extract them into "rows".
- If the screen is an intro/menu/tab/form and you see a clear button or tab that opens the real data, set "action": "click" and put the exact visible button/link text in "click_text".

Return JSON only:
{{
  "action": "extract" | "click",
  "click_text": "",
  "rows": [ {{...}} ]
}}
"""
        resp = gemini_generate_content(
            client,
            [prompt, img_part],
            response_mime_type="application/json",
        )
        parsed = normalize_digits_deep(extract_json_block(resp.text or "{}"))
        if isinstance(parsed, dict):
            raw_rows = parsed.get("rows", [])
            if isinstance(raw_rows, list) and raw_rows:
                parsed["rows"] = [{**context_meta, **r} for r in raw_rows if isinstance(r, dict)]
            return parsed
    except Exception:
        pass
    return {"action": "extract", "click_text": "", "rows": []}


def collect_pdf_links(html: str, base_url: str) -> List[str]:
    BeautifulSoup = _bs4()
    soup = BeautifulSoup(html, "html.parser")
    pdfs: List[str] = []
    for a in soup.find_all("a", href=True):
        href = str(a["href"]).strip()
        if ".pdf" in href.lower():
            if href.startswith("http"):
                pdfs.append(href)
            else:
                parsed = urlparse(base_url)
                pdfs.append(f"{parsed.scheme}://{parsed.netloc}/{href.lstrip('/')}")
    return list(dict.fromkeys(pdfs))[:25]


def ai_fallback_extract_rows(
    client: genai.Client,
    page_text: str,
    user_command: str,
    context_meta: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    prompt = f"""
Extract structured rows from the text below based on the command.
Command: "{user_command}"
Return JSON only: {{"rows": [ {{...}}, {{...}} ]}}

Text:
{page_text[:15000]}
"""
    try:
        response = gemini_generate_content(
            client,
            prompt,
            response_mime_type="application/json",
        )
        parsed = extract_json_block(response.text or '{"rows": []}')
        rows = parsed.get("rows", [])
        if isinstance(rows, list):
            return [{**(context_meta or {}), **r} for r in rows if isinstance(r, dict)]
    except Exception:
        pass
    return []


def run_data_extractor(
    url: str,
    user_command: str,
    api_key: str,
    use_persistent_session: bool,
    wait_for_login_sec: int,
    max_options_per_level: int,
    max_pages: int,
    resume_from_checkpoint: bool,
    enable_json_sniffer: bool,
    console: LiveHackerConsole,
    progress_cb: Callable[[float, str], None],
    browser_mode: str = "Playwright Chromium (Fast)",
    custom_exe_path: str = "",
) -> Dict[str, Any]:
    client = get_gemini_client(api_key)
    target_url = normalize_url(url)
    if not target_url:
        raise ValueError("Enter a valid portal URL.")

    checkpoint = load_checkpoint(target_url) if resume_from_checkpoint else None
    completed_paths: List[str] = list(checkpoint.get("completed_paths", [])) if checkpoint else []
    records: List[Dict[str, Any]] = list(checkpoint.get("records", [])) if checkpoint else []
    sniffed_json_queue: List[Any] = []
    pdf_links: List[str] = []
    error_screenshot: Optional[bytes] = None
    strategy_note = ""

    sync_playwright = _sync_playwright()
    launch_kw = build_launch_kwargs(browser_mode, custom_exe_path, headless=False, maximize=True)
    with sync_playwright() as p:
        user_agent = (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        )
        context: Optional[BrowserContext] = None
        browser = None
        page: Optional[Page] = None
        attached_cdp = False

        try:
            console.set_step("launch", "running", "Launching Fast Chromium")
            if use_persistent_session:
                os.makedirs(SESSION_DIR, exist_ok=True)
                prune_browser_cache(SESSION_DIR)
                if ensure_warm_cdp_browser(CDP_DEBUG_PORT):
                    console.push_code("browser = p.chromium.connect_over_cdp('http://127.0.0.1:9222')", "green")
                    console.push_feed("SESSION", "Attached to warm Chromium (<0.5s)", "green")
                    browser = p.chromium.connect_over_cdp(f"http://127.0.0.1:{CDP_DEBUG_PORT}")
                    context = browser.contexts[0] if browser.contexts else browser.new_context(no_viewport=True)
                    reusable = next(
                        (pg for pg in context.pages if not pg.is_closed() and pg.url in ("about:blank", "")),
                        None,
                    )
                    page = reusable if reusable is not None else context.new_page()
                    attached_cdp = True
                else:
                    console.push_code("context = p.chromium.launch_persistent_context(SESSION_DIR, headless=False)", "green")
                    console.push_feed("SESSION", f"Opening {browser_mode} session", "blue")
                    context = p.chromium.launch_persistent_context(
                        user_data_dir=SESSION_DIR,
                        user_agent=user_agent,
                        no_viewport=True,
                        ignore_https_errors=True,
                        **launch_kw,
                    )
                    page = context.pages[0] if context.pages else context.new_page()
            else:
                console.push_code("browser = p.chromium.launch(headless=False)", "green")
                browser = p.chromium.launch(**launch_kw)
                context = browser.new_context(
                    user_agent=user_agent,
                    no_viewport=True,
                    ignore_https_errors=True,
                )
                page = context.new_page()

            apply_stealth(page)
            console.push_code("apply_stealth(page)", "blue")

            if enable_json_sniffer:
                def on_json_response(resp: Any) -> None:
                    try:
                        if resp.status != 200:
                            return
                        ct = (resp.headers.get("content-type") or "").lower()
                        rtype = ""
                        try:
                            rtype = (resp.request.resource_type or "").lower()
                        except Exception:
                            pass
                        if "application/json" in ct or (
                            rtype in ("xhr", "fetch")
                            and any(t in ct for t in ("json", "text/plain", "javascript"))
                        ):
                            raw_body = resp.text()
                            if raw_body and len(raw_body) > 20:
                                sniffed_json_queue.append(raw_body)
                    except Exception:
                        pass

                page.on("response", on_json_response)
                console.push_code("page.on('response', sniff_xhr_json_and_rpc)", "blue")

            progress_cb(0.1, "L1: Scanning frames & portal...")
            console.push_code(f"page.goto('{target_url}', wait_until='domcontentloaded')", "green")
            console.push_feed("L1:CONNECT", target_url, "blue")
            page.goto(target_url, wait_until="domcontentloaded", timeout=45000)
            wait_for_app_frames(page, max_wait_sec=8.0)

            active_frame = get_active_content_frame(page)
            frame_count = len(page.frames)
            console.push_feed("L1:FRAMES", f"{frame_count} frame(s) scanned | Locked active frame", "green")

            if wait_for_login_sec > 0 and not page.is_closed():
                has_password = active_frame.locator("input[type='password']").count() > 0
                if has_password:
                    console.push_feed("AUTH", f"Login form detected ({wait_for_login_sec}s wait)", "blue")
                    t_wait = time.time()
                    while (time.time() - t_wait) < wait_for_login_sec:
                        if page.is_closed():
                            raise RuntimeError("Browser window was closed by user.")
                        active_frame = get_active_content_frame(page)
                        if active_frame.locator("input[type='password']").count() == 0:
                            console.push_feed("AUTH", "Login complete", "green")
                            break
                        page.wait_for_timeout(250)
                else:
                    page.wait_for_timeout(min(wait_for_login_sec, 1) * 600)

            wait_for_app_frames(page, max_wait_sec=4.0)
            active_frame = get_active_content_frame(page)
            console.set_step("launch", "done", f"L1 Complete ({frame_count} frames)")

            # Layer 2-4: Check Network, Script State & Wizard Gate
            console.set_step("plan", "running", "L2-L4: Network, Script & Wizard Scan")

            # Layer 4: Auto-advance welcome / instruction screens (e.g. "मार्गदर्शक तत्त्वे" -> click "पुढे")
            clicked_wizard_btns: set = set()
            for _step_try in range(3):
                try:
                    if active_frame.locator("select").count() > 0:
                        console.push_feed("L4:WIZARD", "Interactive dropdowns detected", "green")
                        break
                    advanced = False
                    for intro_btn_sel in [
                        "button:has-text('पुढे')",
                        "button:has-text('सुरू करा')",
                        "button:has-text('पुढे जा')",
                        "button:has-text('Continue')",
                        "button:has-text('Start')",
                        "button:has-text('Proceed')",
                        "button:has-text('Next')",
                        "button:has-text('View Report')",
                        "button:has-text('Accept')",
                    ]:
                        if intro_btn_sel in clicked_wizard_btns:
                            continue
                        intro_btn = active_frame.locator(intro_btn_sel).first  # type: ignore
                        if intro_btn.count() > 0 and intro_btn.is_visible() and intro_btn.is_enabled():
                            clicked_wizard_btns.add(intro_btn_sel)
                            console.push_code(f"frame.locator(\"{intro_btn_sel}\").click()  # Layer 4 Wizard", "blue")
                            console.push_feed("L4:WIZARD", f"Advancing gate ({intro_btn_sel})", "blue")
                            intro_btn.click(timeout=4000)
                            page.wait_for_timeout(900)
                            wait_for_app_frames(page, max_wait_sec=4.0)
                            active_frame = get_active_content_frame(page)
                            advanced = True
                            break
                    if not advanced:
                        break
                except Exception:
                    break

            html_content = get_combined_page_html(page)
            pdf_links = collect_pdf_links(html_content, target_url)

            # Layer 2: Drain initial network XHR/RPC sniffed records
            def drain_sniffed_records(meta: Dict[str, str]) -> List[Dict[str, Any]]:
                out_net: List[Dict[str, Any]] = []
                while sniffed_json_queue:
                    raw_item = sniffed_json_queue.pop(0)
                    if isinstance(raw_item, str):
                        recs = extract_records_from_text_payload(raw_item, {**meta, "Source": "L2_Network"})
                    else:
                        recs = extract_records_from_json_payload(raw_item, {**meta, "Source": "L2_Network"})
                    if recs:
                        out_net.extend(recs)
                return out_net

            l2_records = drain_sniffed_records({})
            if l2_records:
                console.push_feed("L2:NETWORK", f"Captured +{len(l2_records)} XHR/RPC rows", "green")
            else:
                console.push_feed("L2:NETWORK", "Checked (no initial bulk JSON)", "blue")

            # Layer 3: Scan inline <script> state & hydration payloads
            l3_records = extract_embedded_script_records(html_content, {})
            if l3_records:
                console.push_feed("L3:SCRIPT", f"Decoded +{len(l3_records)} rows from <script>", "green")
            else:
                console.push_feed("L3:SCRIPT", "Checked (no embedded JSON array)", "blue")

            progress_cb(0.25, "L4: Planning extraction checklist...")
            console.push_code("strategy = plan_extraction_strategy(gemini_ai, active_frame_html)", "blue")
            strategy = normalize_digits_deep(plan_extraction_strategy(client, html_content, user_command))
            strategy_note = to_english_digits(strategy.get("strategy_summary", ""))
            console.push_feed("PLAN", strategy_note or "Multi-layer checklist ready", "green")
            console.set_step("plan", "done", "L2-L4 Checklist Ready")

            console.set_step("extract", "running", "L5-L7: Multi-Layer Extraction")

            def _resolve_target_frame() -> Any:
                return get_active_content_frame(page) if page and not page.is_closed() else active_frame

            raw_selectors: List[str] = [s for s in strategy.get("dropdown_selectors", []) if s]
            selectors: List[str] = []
            cur_frame = _resolve_target_frame()
            for s in raw_selectors:
                try:
                    if cur_frame.locator(s).count() > 0:
                        selectors.append(s)
                except Exception:
                    pass
            if not selectors:
                sel_count = cur_frame.locator("select").count()
                selectors = [f"select >> nth={i}" for i in range(min(sel_count, 6))]

            submit_sel = strategy.get("submit_button_selector", "") or ""
            next_sel = strategy.get("next_page_selector", "") or ""

            def extract_form_inputs_text(fr_obj: Any) -> str:
                try:
                    pairs = fr_obj.evaluate(
                        """() => {
                            const out = [];
                            document.querySelectorAll('input, textarea, select').forEach((el) => {
                                const type = (el.type || '').toLowerCase();
                                if (type === 'hidden' || type === 'submit' || type === 'button') return;
                                let val = '';
                                if (el.tagName === 'SELECT') {
                                    const opt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
                                    val = opt ? opt.textContent.trim() : el.value;
                                } else {
                                    val = (el.value || '').trim();
                                }
                                if (!val) return;
                                const lblEl = el.id ? document.querySelector(`label[for="${el.id}"]`) : null;
                                const nearLbl = lblEl ? lblEl.textContent.trim() : (el.closest('div,td,tr,label')?.querySelector('label')?.textContent.trim() || el.placeholder || el.name || el.id || 'Field');
                                out.push(`${nearLbl.replace(/\\s+/g, ' ')}: ${val}`);
                            });
                            return out.slice(0, 60);
                        }"""
                    )
                    if isinstance(pairs, list) and pairs:
                        return "\n".join(str(x) for x in pairs)
                except Exception:
                    pass
                return ""

            def collect_current_pages(meta: Dict[str, str]) -> List[Dict[str, Any]]:
                out_rows: List[Dict[str, Any]] = []
                for p_idx in range(1, max_pages + 1):
                    human_delay(0.4, 0.8)
                    fr_now = _resolve_target_frame()

                    # Trigger lazy-loaded content via bottom scroll
                    try:
                        fr_now.evaluate("window.scrollTo(0, document.body.scrollHeight)")
                        page.wait_for_timeout(350)
                    except Exception:
                        pass

                    net_batch = drain_sniffed_records({**meta, "Page": str(p_idx)})
                    if net_batch:
                        out_rows.extend(net_batch)
                        console.push_code(f"l2_network_rows += {len(net_batch)}  # page={p_idx}", "green")
                        console.push_feed("L2:JSON", f"Page {p_idx}: +{len(net_batch)} rows", "green")

                    page_html = get_combined_page_html(page)
                    pdf_links.extend(collect_pdf_links(page_html, target_url))

                    # Layer 5: Universal DOM Extractor (Table / ARIA Grid / Cards)
                    dom_rows, dom_kind = extract_universal_dom_rows(
                        fr_now, page_html, context_meta={**meta, "Page": str(p_idx)}
                    )
                    if dom_rows:
                        out_rows.extend(dom_rows)
                        console.push_code(f"extract_{dom_kind.lower().replace(' ', '_')}(page={p_idx}) -> {len(dom_rows)} rows", "green")
                        sample_vals = " | ".join(list(str(v) for v in dom_rows[0].values())[:3])
                        console.push_feed(f"L5:{dom_kind.upper()}", f"Page {p_idx} (+{len(dom_rows)}): {sample_vals[:85]}", "green")
                    elif not out_rows:
                        txt = get_combined_page_text(page)
                        form_vals_txt = extract_form_inputs_text(fr_now)
                        combined_txt = f"{txt}\n\n[FORM FIELDS]\n{form_vals_txt}".strip() if form_vals_txt else txt
                        if combined_txt.strip():
                            ai_rows = ai_fallback_extract_rows(
                                client, combined_txt, user_command, context_meta={**meta, "Page": str(p_idx)}
                            )
                            if ai_rows:
                                out_rows.extend(ai_rows)
                                console.push_feed("L5:AI_DOM", f"Extracted {len(ai_rows)} structured rows", "blue")
                            elif meta:
                                out_rows.append({**meta, "Page": str(p_idx), "Captured_Text": to_english_digits(combined_txt[:300])})

                    moved = False
                    for n_sel in [s for s in [
                        next_sel,
                        "a:has-text('Next')",
                        "button:has-text('Next')",
                        "button:has-text('Load More')",
                        "button:has-text('पुढे')",
                        "a:has-text('पुढे')",
                        "li.next:not(.disabled) a",
                    ] if s]:
                        try:
                            loc = fr_now.locator(n_sel).first  # type: ignore
                            if loc.count() > 0 and loc.is_visible() and loc.is_enabled():
                                console.push_code(f"frame.locator(\"{n_sel}\").click()", "blue")
                                loc.click(timeout=4000)
                                page.wait_for_timeout(1000)
                                moved = True
                                break
                        except Exception:
                            continue
                    if not moved:
                        break
                return out_rows

            def get_opts(sel: str) -> List[Tuple[str, str]]:
                opts: List[Tuple[str, str]] = []
                try:
                    fr_now = _resolve_target_frame()
                    for _ in range(8):
                        opt_loc = fr_now.locator(f"{sel} option")
                        if opt_loc.count() > 1:
                            break
                        page.wait_for_timeout(250)
                    opt_loc = fr_now.locator(f"{sel} option")
                    for i in range(opt_loc.count()):
                        val = (opt_loc.nth(i).get_attribute("value") or "").strip()
                        lbl = (opt_loc.nth(i).inner_text() or "").strip()
                        low = lbl.lower()
                        if (not val and not lbl) or any(
                            w in low for w in ["--select", "select ", "choose", "निवडा", "-- निवडा"]
                        ):
                            continue
                        if not val and low.startswith("--"):
                            continue
                        opts.append((val, lbl))
                except Exception:
                    pass
                return opts[:max_options_per_level]

            def walk(level: int, meta: Dict[str, str], path_parts: List[str]) -> None:
                if level >= len(selectors):
                    path_key = " > ".join(path_parts)
                    if path_key and path_key in completed_paths:
                        console.push_feed("RESUME", f"Skipped: {path_key}", "blue")
                        return

                    fr_now = _resolve_target_frame()
                    clicked_next_step = False
                    for btn_sel in [s for s in [
                        submit_sel,
                        "button[type='submit']",
                        "input[type='submit']",
                        "button:has-text('पुढे')",
                        "button:has-text('शोधा')",
                        "button:has-text('Search')",
                        "button:has-text('Submit')",
                        "button:has-text('Next')",
                    ] if s]:
                        try:
                            btn = fr_now.locator(btn_sel).first  # type: ignore
                            if btn.count() > 0 and btn.is_visible() and btn.is_enabled():
                                btn.click(timeout=4000)
                                page.wait_for_timeout(1200)
                                clicked_next_step = True
                                break
                        except Exception:
                            continue

                    found_rows = collect_current_pages(meta)
                    records.extend(found_rows)
                    if path_key:
                        completed_paths.append(path_key)
                        save_checkpoint(target_url, completed_paths, records)
                        console.push_feed("SAVE", f"Checkpoint ({len(records)} rows): {path_key}", "blue")

                    if clicked_next_step and selectors:
                        for _back_try in range(3):
                            try:
                                fr_after = _resolve_target_frame()
                                if fr_after.locator(selectors[0]).count() > 0:
                                    break
                                back_clicked = False
                                for back_sel in [
                                    "button:has-text('मागे')",
                                    "button:has-text('Back')",
                                    "button:has-text('Previous')",
                                ]:
                                    back_btn = fr_after.locator(back_sel).first  # type: ignore
                                    if back_btn.count() > 0 and back_btn.is_visible() and back_btn.is_enabled():
                                        back_btn.click(timeout=3000)
                                        page.wait_for_timeout(700)
                                        back_clicked = True
                                        break
                                if not back_clicked:
                                    break
                            except Exception:
                                break
                    return

                sel = selectors[level]
                opts = get_opts(sel)
                if not opts:
                    walk(level + 1, meta, path_parts)
                    return

                for idx, (val, lbl) in enumerate(opts):
                    if level == 0:
                        pct = 0.25 + 0.65 * ((idx + 1) / max(len(opts), 1))
                        progress_cb(min(pct, 0.92), f"Step {idx + 1}/{len(opts)}: {lbl}")
                    console.push_code(f"frame.select_option('{sel}', value='{val}')  # {lbl}", "blue")
                    console.push_feed(f"L7:D{level + 1}", f"{lbl} ({idx + 1}/{len(opts)})", "blue")
                    try:
                        fr_now = _resolve_target_frame()
                        fr_now.locator(sel).first.select_option(value=val, timeout=5000)
                        page.wait_for_timeout(600)
                        try:
                            page.wait_for_load_state("networkidle", timeout=3500)  # type: ignore
                        except Exception:
                            pass
                        walk(level + 1, {**meta, f"Level_{level + 1}": lbl}, [*path_parts, lbl])
                    except Exception as exc:
                        console.push_feed("WARN", f"{lbl}: {exc}", "red")

            # Layer 6 + Self-Healing Checklist Priority:
            # 1) Check if L2 (Network) or L3 (Script) already captured verified bulk data
            pre_candidates = l2_records or l3_records
            used_bulk_layer = False
            if pre_candidates and len(pre_candidates) >= 5 and not selectors:
                ok_pre, why_pre = verify_rows_against_command(client, user_command, pre_candidates, f"selects={len(selectors)}")
                if ok_pre:
                    records.extend(pre_candidates)
                    used_bulk_layer = True
                    console.push_feed("L6:VERIFY", f"Approved bulk layer ({len(records)} rows): {why_pre}", "green")

            if not used_bulk_layer:
                if selectors:
                    console.push_feed("L7:CASCADE", f"Traversing {len(selectors)} dropdown level(s)", "blue")
                    walk(0, {}, [])
                if not records:
                    progress_cb(0.75, "L5: Scanning DOM, Grids & Cards...")
                    records.extend(collect_current_pages({}))

            # Layer 6 Quality Gate on extracted records — reject boilerplate & trigger fallback layers!
            sel_cnt_now = 0
            try:
                sel_cnt_now = _resolve_target_frame().locator("select").count()
            except Exception:
                pass
            is_ok, ver_reason = verify_rows_against_command(
                client, user_command, records, f"selects={sel_cnt_now}, url={target_url}"
            )
            if is_ok:
                console.push_feed("L6:VERIFY", f"PASS -> {ver_reason}", "green")
            else:
                console.push_feed("L6:VERIFY", f"Rejected ({ver_reason}) -> Escalating fallbacks", "red")
                records = []
                # Try L2/L3 bulk records if available
                if pre_candidates:
                    ok_b, why_b = verify_rows_against_command(client, user_command, pre_candidates, "bulk_fallback")
                    if ok_b:
                        records.extend(pre_candidates)
                        console.push_feed("L3:CRACKED", f"Recovered {len(records)} rows: {why_b}", "green")

                # Layer 8: Gemini Vision Screenshot Fallback
                if not records and page is not None and not page.is_closed():
                    console.push_feed("L8:VISION", "Inspecting live screenshot via Gemini Vision", "blue")
                    vis = ai_vision_extract_or_navigate(client, page, user_command, {})
                    if vis.get("action") == "click" and vis.get("click_text"):
                        btn_txt = str(vis["click_text"]).strip()
                        try:
                            fr_v = _resolve_target_frame()
                            target_btn = fr_v.get_by_text(btn_txt, exact=False).first
                            if target_btn.count() > 0:
                                console.push_feed("L8:CLICK", f"Clicking '{btn_txt}' from Vision", "blue")
                                target_btn.click(timeout=4000)
                                page.wait_for_timeout(1000)
                                records.extend(collect_current_pages({}))
                        except Exception:
                            pass
                    elif isinstance(vis.get("rows"), list) and vis["rows"]:
                        records.extend(vis["rows"])
                        console.push_feed("L8:CRACKED", f"Extracted {len(vis['rows'])} rows via Vision", "green")

                if records:
                    save_checkpoint(target_url, completed_paths, records)

            console.set_step("extract", "done", f"{len(records)} Verified Rows")
            console.set_step("hygiene", "running", "L10: Validating & Normalizing Data")
            console.push_code("clean_df, hygiene = run_data_hygiene(pd.DataFrame(records))", "green")
            progress_cb(1.0, "Completed")

        except Exception as exc:
            console.set_step("extract", "error", str(exc))
            console.push_feed("ERROR", str(exc), "red")
            if page is not None:
                try:
                    error_screenshot = page.screenshot(full_page=False)
                except Exception:
                    pass
            raise RuntimeError(f"{exc}") from exc
        finally:
            if attached_cdp:
                if page is not None and not page.is_closed():
                    try:
                        page.close()
                    except Exception:
                        pass
                if browser is not None:
                    try:
                        browser.close()
                    except Exception:
                        pass
            else:
                if context is not None:
                    try:
                        context.close()
                    except Exception:
                        pass
                if browser is not None:
                    try:
                        browser.close()
                    except Exception:
                        pass

    pd = _pd()
    normalized_records = normalize_digits_deep(records)
    raw_df = pd.DataFrame(normalized_records)
    clean_df, hygiene = run_data_hygiene(raw_df)
    console.push_feed(
        "HYGIENE",
        f"Valid: {hygiene['valid_rows']} | Dupes: {hygiene['duplicates_removed']} | Bad UDISE: {hygiene['invalid_udise']} | Bad Mobile: {hygiene['invalid_mobile']}",
        "green" if hygiene["invalid_udise"] == 0 and hygiene["invalid_mobile"] == 0 else "red",
    )
    console.set_step("hygiene", "done", f"{hygiene['valid_rows']} Valid Rows Ready")
    return {
        "df": clean_df,
        "hygiene": hygiene,
        "strategy_note": strategy_note,
        "pdf_links": list(dict.fromkeys(pdf_links)),
        "error_screenshot": error_screenshot,
    }


def collect_xray_artifacts(
    url: str,
    console: LiveHackerConsole,
    browser_mode: str = "Playwright Chromium (Fast)",
    custom_exe_path: str = "",
) -> Dict[str, Any]:
    sync_playwright = _sync_playwright()
    target_url = normalize_url(url)
    if not target_url:
        raise ValueError("Enter a valid website URL.")

    network_calls: List[Dict[str, Any]] = []
    launch_kw = build_launch_kwargs(browser_mode, custom_exe_path, headless=True, maximize=False)

    with sync_playwright() as p:
        console.set_step("desktop", "running", "Desktop (1440x900)")
        console.push_code(f"page.goto('{target_url}', viewport=1440x900)", "green")
        browser = p.chromium.launch(**launch_kw)
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()
        apply_stealth(page)

        def on_response(resp: Any) -> None:
            try:
                req = resp.request
                if req.resource_type in ("xhr", "fetch", "script", "stylesheet"):
                    network_calls.append({
                        "url": resp.url,
                        "type": req.resource_type,
                        "method": req.method,
                        "status": resp.status,
                    })
            except Exception:
                pass

        page.on("response", on_response)

        try:
            console.push_feed("DESKTOP", target_url, "blue")
            t0 = time.time()
            page.goto(target_url, wait_until="networkidle", timeout=45000)
            load_ms = int((time.time() - t0) * 1000)
            human_delay(0.8, 1.4)
            console.push_feed("LOAD", f"{load_ms} ms | {len(network_calls)} requests", "green")
            console.set_step("desktop", "done", f"Desktop ({load_ms} ms)")

            console.set_step("dom", "running", "Scanning CSS, SVG & SEO")
            console.push_code("dom_metrics = page.evaluate(extract_css_svg_seo)", "blue")

            dom_metrics = page.evaluate(
                """() => {
                    const scripts = Array.from(document.querySelectorAll('script')).map(s => ({
                        src: s.src || 'inline',
                        defer: Boolean(s.defer || s.async),
                        snippet: s.src ? '' : (s.textContent || '').slice(0, 500)
                    }));

                    const stylesheets = [];
                    const keyframes = [];
                    const mediaQueries = [];
                    for (const sheet of Array.from(document.styleSheets)) {
                        try {
                            stylesheets.push({
                                href: sheet.href || 'inline-style',
                                rulesCount: sheet.cssRules ? sheet.cssRules.length : 0
                            });
                            if (sheet.cssRules) {
                                for (const rule of Array.from(sheet.cssRules)) {
                                    if (rule.type === CSSRule.KEYFRAMES_RULE) {
                                        keyframes.push(rule.cssText.slice(0, 450));
                                    } else if (rule.type === CSSRule.MEDIA_RULE) {
                                        mediaQueries.push(rule.conditionText || '');
                                    }
                                }
                            }
                        } catch (e) {
                            stylesheets.push({ href: sheet.href || 'cross-origin', rulesCount: -1 });
                        }
                    }

                    const colorCounts = {};
                    const fontSet = new Set();
                    for (const el of Array.from(document.querySelectorAll('*')).slice(0, 220)) {
                        const cs = getComputedStyle(el);
                        [cs.color, cs.backgroundColor].forEach(c => {
                            if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') {
                                colorCounts[c] = (colorCounts[c] || 0) + 1;
                            }
                        });
                        if (cs.fontFamily) fontSet.add(cs.fontFamily.split(',')[0].replace(/['"]/g, '').trim());
                    }

                    const topColors = Object.entries(colorCounts)
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 10)
                        .map(([color, count]) => ({ color, count }));

                    const imgs = Array.from(document.querySelectorAll('img'));
                    const missingAltCount = imgs.filter(img => !(img.getAttribute('alt') || '').trim()).length;
                    const svgs = Array.from(document.querySelectorAll('svg'))
                        .slice(0, 10)
                        .map(s => s.outerHTML.slice(0, 2500));

                    const seo = {
                        titleLength: (document.title || '').length,
                        metaDescription: document.querySelector('meta[name="description"]')?.getAttribute('content') || '',
                        viewportMeta: document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '',
                        ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '',
                        h1Count: document.querySelectorAll('h1').length,
                        totalImages: imgs.length,
                        missingAltCount,
                        totalScripts: scripts.length,
                        totalStylesheets: stylesheets.length,
                    };

                    const headerEl = document.querySelector('header, nav');
                    return {
                        title: document.title,
                        seo,
                        scripts: scripts.slice(0, 30),
                        stylesheets: stylesheets.slice(0, 20),
                        keyframes: keyframes.slice(0, 12),
                        mediaQueries: Array.from(new Set(mediaQueries)).slice(0, 12),
                        topColors,
                        fonts: Array.from(fontSet).slice(0, 8),
                        svgs,
                        headerHtml: headerEl ? headerEl.outerHTML.slice(0, 4500) : '',
                        bodySnippet: document.body ? document.body.innerHTML.slice(0, 7000) : ''
                    };
                }"""
            )

            desktop_png = page.screenshot(full_page=True)
            seo_d = dom_metrics.get("seo", {})
            console.push_feed(
                "DOM / SEO",
                f"JS: {seo_d.get('totalScripts', 0)} | CSS: {seo_d.get('totalStylesheets', 0)} | Missing Alt: {seo_d.get('missingAltCount', 0)} | SVG: {len(dom_metrics.get('svgs', []))}",
                "green" if seo_d.get("missingAltCount", 0) == 0 else "red",
            )
            console.set_step("dom", "done", "Assets & SEO Scanned")

            console.set_step("mobile", "running", "Mobile (390x844)")
            console.push_code("page.set_viewport_size({'width': 390, 'height': 844})", "blue")
            page.set_viewport_size({"width": 390, "height": 844})
            human_delay(0.5, 0.9)
            mobile_overflow = page.evaluate(
                "() => document.documentElement.scrollWidth > window.innerWidth"
            )
            mobile_png = page.screenshot(full_page=False)
            console.push_feed(
                "MOBILE",
                "Overflow detected" if mobile_overflow else "Clean 390px layout",
                "red" if mobile_overflow else "green",
            )
            console.set_step("mobile", "done", "Mobile Checked")
        finally:
            context.close()
            browser.close()

    return {
        "url": target_url,
        "load_ms": load_ms,
        "mobile_overflow": mobile_overflow,
        "network_calls": network_calls[:60],
        "dom_metrics": dom_metrics,
        "desktop_screenshot": desktop_png,
        "mobile_screenshot": mobile_png,
    }


def analyze_design_with_gemini_pro(
    api_key: str,
    artifacts: Dict[str, Any],
    user_command: str,
    code_format: str,
) -> Dict[str, Any]:
    client = get_gemini_client(api_key)
    dom = artifacts["dom_metrics"]

    payload_summary = json.dumps(
        {
            "url": artifacts["url"],
            "load_ms": artifacts["load_ms"],
            "mobile_overflow": artifacts["mobile_overflow"],
            "title": dom.get("title"),
            "seo": dom.get("seo"),
            "scripts": dom.get("scripts"),
            "stylesheets": dom.get("stylesheets"),
            "keyframes": dom.get("keyframes"),
            "mediaQueries": dom.get("mediaQueries"),
            "topColors": dom.get("topColors"),
            "fonts": dom.get("fonts"),
            "network_calls": artifacts.get("network_calls"),
            "headerHtml": dom.get("headerHtml"),
            "bodySnippet": dom.get("bodySnippet"),
        },
        ensure_ascii=False,
    )

    system_instruction = (
        "You are a senior Web Architect, CSS Design Expert, and SEO Auditor. "
        "Reply in concise, clear English using ASCII digits (0-9) only. "
        f"Code format: {code_format}."
    )

    prompt = f"""
Command: "{user_command}"
Target Code Format: "{code_format}"

Website data:
{payload_summary[:26000]}

Desktop (first image) and Mobile (second image) screenshots attached.
Return valid JSON only:
{{
  "overview": "concise 1-2 line overview",
  "tech_stack": [
    {{
      "technology": "name",
      "category": "type",
      "role": "short role"
    }}
  ],
  "js_logic": "concise JS logic summary",
  "api_network": "concise API/network summary",
  "css_animation": "concise CSS & animation summary",
  "responsive_mobile": "concise desktop vs mobile summary",
  "seo_performance": "concise speed & SEO summary",
  "reusable_code": {{
    "html": "clean HTML/JSX ({code_format})",
    "css": "clean CSS",
    "js": "clean JS"
  }}
}}
"""
    _, types = _genai_mod()
    desktop_part = types.Part.from_bytes(data=artifacts["desktop_screenshot"], mime_type="image/png")
    mobile_part = types.Part.from_bytes(data=artifacts["mobile_screenshot"], mime_type="image/png")

    response = gemini_generate_content(
        client,
        [prompt, desktop_part, mobile_part],
        system_instruction=system_instruction,
        response_mime_type="application/json",
    )
    return normalize_digits_deep(extract_json_block(response.text or "{}"))


def build_report_md(url: str, analysis: Dict[str, Any]) -> str:
    lines = [
        "# PCS SUPER BOT — X-Ray Report",
        f"**URL:** {url}",
        f"**Date:** {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        "",
        "## 1. Overview",
        analysis.get("overview", ""),
        "",
        "## 2. Tech Stack",
        "| Technology | Category | Role |",
        "|---|---|---|",
    ]
    for item in analysis.get("tech_stack", []):
        lines.append(
            f"| {item.get('technology', '')} | {item.get('category', '')} | {item.get('role', '')} |"
        )
    code = analysis.get("reusable_code", {})
    lines.extend([
        "",
        "## 3. JavaScript Logic",
        analysis.get("js_logic", ""),
        "",
        "## 4. Network & API",
        analysis.get("api_network", ""),
        "",
        "## 5. CSS & Animations",
        analysis.get("css_animation", ""),
        "",
        "## 6. Desktop vs Mobile",
        analysis.get("responsive_mobile", ""),
        "",
        "## 7. Speed & SEO",
        analysis.get("seo_performance", ""),
        "",
        "## 8. Code",
        f"```html\n{code.get('html', '')}\n```",
        f"```css\n{code.get('css', '')}\n```",
        f"```javascript\n{code.get('js', '')}\n```",
    ])
    return to_english_digits("\n".join(lines))


def build_design_zip_bytes(
    url: str,
    artifacts: Dict[str, Any],
    analysis: Dict[str, Any],
) -> bytes:
    buf = io.BytesIO()
    code = analysis.get("reusable_code", {})
    dom = artifacts.get("dom_metrics", {})
    colors = dom.get("topColors", [])
    fonts = dom.get("fonts", [])

    tokens_lines = [":root {"]
    for idx, c in enumerate(colors, start=1):
        tokens_lines.append(f"  --pcs-color-{idx}: {c['color']};")
    if fonts:
        tokens_lines.append(f"  --pcs-font-primary: '{fonts[0]}', sans-serif;")
    tokens_lines.append("}")
    tokens_css = "\n".join(tokens_lines)

    index_html = (
        f"<!DOCTYPE html>\n<html lang='en'>\n<head>\n<meta charset='UTF-8' />\n"
        f"<meta name='viewport' content='width=device-width, initial-scale=1.0' />\n"
        f"<link rel='stylesheet' href='tokens.css' />\n"
        f"<link rel='stylesheet' href='styles.css' />\n</head>\n<body>\n"
        f"{code.get('html', '')}\n<script src='script.js'></script>\n</body>\n</html>"
    )

    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("index.html", index_html)
        zf.writestr("tokens.css", tokens_css)
        zf.writestr("styles.css", code.get("css", ""))
        zf.writestr("script.js", code.get("js", ""))
        zf.writestr("xray_report.md", build_report_md(url, analysis))
        for idx, svg in enumerate(dom.get("svgs", []), start=1):
            zf.writestr(f"assets/icon_{idx}.svg", svg)

    buf.seek(0)
    return buf.getvalue()


def check_url_live(url: str) -> Tuple[bool, int]:
    try:
        req = urllib.request.Request(
            url,
            method="HEAD",
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            return 200 <= resp.status < 405, int(resp.status)
    except Exception:
        try:
            req = urllib.request.Request(
                url,
                method="GET",
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0"},
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                return 200 <= resp.status < 430, int(resp.status)
        except Exception:
            return False, 0


def find_reference_sites_live(
    api_key: str,
    query: str,
    region: str,
    style: str,
    console: LiveHackerConsole,
) -> Dict[str, Any]:
    client = get_gemini_client(api_key)
    console.set_step("search", "running", f"Searching: {query}")
    console.push_code("gemini_generate_content(model='auto', tools=[GoogleSearch])", "blue")
    console.push_feed("SEARCH", f"Query: {query} ({region})", "blue")

    prompt = f"""
You are a Web Design Curator. The category may be in Marathi, Hindi, or English (e.g. 'दवाखाना' = Hospital/Clinic).
Find 6 to 8 real, live, well-designed websites for category: "{query}".
Region focus: {region}. Design style: {style}.
Return ONLY valid JSON in concise English with ASCII digits (0-9):
{{
  "normalized_category": "Short English category",
  "sites": [
    {{
      "name": "Official Website Name",
      "url": "https://official-domain.com/",
      "style_tag": "2-word style",
      "best_section": "Best section to inspect",
      "primary_colors": ["#0E7490", "#0F172A"],
      "design_score": 92,
      "highlight": "Short 1-line summary of what makes the design strong."
    }}
  ]
}}
"""
    _, types = _genai_mod()
    resp = gemini_generate_content(
        client,
        prompt,
        tools=[types.Tool(google_search=types.GoogleSearch())],
    )
    parsed = normalize_digits_deep(extract_json_block(resp.text or "{}"))
    sites = parsed.get("sites", []) if isinstance(parsed, dict) else []
    console.set_step("search", "done", f"{len(sites)} sites found")

    console.set_step("verify", "running", "Verifying live HTTP status")
    console.push_code("results = [check_url_live(s['url']) for s in sites]", "green")
    verified: List[Dict[str, Any]] = []
    for item in sites[:8]:
        url = normalize_url(str(item.get("url", "")))
        if not url:
            continue
        is_live, code = check_url_live(url)
        item["url"] = url
        item["live_status"] = "LIVE" if is_live else "CHECK"
        item["http_code"] = code
        console.push_feed(
            f"HTTP {code}" if is_live else "CHECK",
            f"{item.get('name', url)} -> {'Live' if is_live else 'Unreachable'}",
            "green" if is_live else "red",
        )
        verified.append(item)
    console.set_step("verify", "done", f"{sum(1 for s in verified if s['live_status'] == 'LIVE')}/{len(verified)} live")
    return {
        "normalized_category": parsed.get("normalized_category", query) if isinstance(parsed, dict) else query,
        "sites": verified,
    }


def audit_my_site_design(
    api_key: str,
    input_mode: str,
    site_url: str,
    raw_html: str,
    category: str,
    reference_url: str,
    console: LiveHackerConsole,
    browser_mode: str = "Playwright Chromium (Fast)",
    custom_exe_path: str = "",
) -> Dict[str, Any]:
    client = get_gemini_client(api_key)
    console.set_step("load", "running", site_url if input_mode == "URL" else "Local HTML")
    html_content = raw_html
    source_label = "Local HTML"

    if input_mode == "URL":
        sync_playwright = _sync_playwright()
        target = normalize_url(site_url)
        if not target:
            raise ValueError("Enter a valid URL (including http://localhost:... if local).")
        source_label = target
        console.push_code(f"page.goto('{target}', wait_until='domcontentloaded')", "blue")
        console.push_feed("VISIT", f"Visiting {target} via {browser_mode}", "blue")
        launch_kw = build_launch_kwargs(browser_mode, custom_exe_path, headless=True, maximize=False)
        with sync_playwright() as p:
            browser = p.chromium.launch(**launch_kw)
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.route(
                "**/*",
                lambda route: route.abort()
                if route.request.resource_type in ("image", "media", "font")
                else route.continue_(),
            )
            page.goto(target, wait_until="domcontentloaded", timeout=35000)
            page.wait_for_timeout(400)
            html_content = page.content()
            browser.close()
    console.set_step("load", "done", f"{len(html_content)} bytes loaded")

    console.set_step("inspect", "running", "Scanning DOM sections & styles")
    BeautifulSoup = _bs4()
    soup = BeautifulSoup(html_content or "", "html.parser")
    sections = []
    for tag, label in [("header", "Header"), ("nav", "Navigation"), ("main", "Main"), ("section", "Sections"), ("form", "Forms"), ("footer", "Footer")]:
        if soup.find(tag):
            sections.append(label)
    console.push_feed("DOM", f"Detected sections: {', '.join(sections) or 'body'}", "green")
    console.set_step("inspect", "done", f"{len(sections)} sections")

    console.set_step("advise", "running", "Generating Style, Color & Animation Plan")
    console.push_code("gemini_generate_content(model='auto', schema='design_audit')", "blue")
    prompt = f"""
You are a Senior UI/UX Designer & CSS Architect.
Target: {source_label}
Category: {category}
Reference URL: {reference_url or 'None'}
Detected sections: {sections}

HTML snippet:
{(html_content or '')[:14000]}

Return valid JSON in concise English using ASCII digits (0-9):
{{
  "overall_score": 55,
  "color_score": 50,
  "layout_score": 60,
  "issues_count": 4,
  "recommended_palette": [
    {{"role": "Primary", "hex": "#0E7490", "usage": "Header & CTA"}}
  ],
  "recommended_fonts": {{"heading": "Plus Jakarta Sans", "body": "Inter"}},
  "section_advice": [
    {{
      "section": "Header",
      "selector": "header, nav",
      "priority": "High",
      "issue": "Short issue",
      "recommended_style": "Exact layout/spacing style",
      "recommended_colors": ["#0F172A", "#0E7490"],
      "recommended_animation": "Exact transition or @keyframes",
      "css_snippet": "header {{ ... }}"
    }}
  ],
  "upgrade_css": "Complete drop-in CSS with :root variables and @keyframes",
  "preview_html": "Clean semantic body HTML showcasing the upgraded design"
}}
"""
    resp = gemini_generate_content(
        client,
        prompt,
        response_mime_type="application/json",
    )
    result = normalize_digits_deep(extract_json_block(resp.text or "{}"))
    result["source_label"] = source_label
    result["category"] = category
    console.push_feed("SCORE", f"Overall: {result.get('overall_score', 0)}/100", "green")
    console.set_step("advise", "done", "Upgrade CSS & Preview Ready")
    return result


def main_mode_options() -> List[str]:
    return [
        "1. Data & Excel Extractor",
        "2. Tech & Design X-Ray",
        "3. Reference Site Finder",
        "4. My Site Design Advisor",
    ]


def build_advisor_md(report: Dict[str, Any]) -> str:
    lines = [
        "# PCS SUPER BOT — Design Upgrade Report",
        f"**Target:** {report.get('source_label', '')}",
        f"**Category:** {report.get('category', '')}",
        f"**Overall Score:** {report.get('overall_score', 0)}/100",
        "",
        "## Section Plan",
        "| Section | Selector | Priority | Style | Animation |",
        "|---|---|---|---|---|",
    ]
    for item in report.get("section_advice", []):
        lines.append(
            f"| {item.get('section', '')} | `{item.get('selector', '')}` | {item.get('priority', '')} | {item.get('recommended_style', '')} | {item.get('recommended_animation', '')} |"
        )
    lines.extend(["", "## Upgrade CSS", "```css", report.get("upgrade_css", ""), "```"])
    return to_english_digits("\n".join(lines))


def main() -> None:
    st.markdown(
        """
        <div class="pcs-header">
            <div class="pcs-title">PCS <span class="pcs-green">SUPER</span> BOT</div>
        </div>
        """,
        unsafe_allow_html=True,
    )

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    browser_mode = "Playwright Chromium (Fast)"
    custom_exe_path = ""

    with st.sidebar:
        st.subheader("Updates")
        st.caption(f"Version: {BOT_VERSION}")
        if st.button("Check & Update", type="primary", use_container_width=True):
            with st.spinner("Checking GitHub..."):
                try:
                    did_update, msg = check_and_update_bot()
                    if did_update:
                        st.session_state["update_notice"] = ("ok", msg)
                        st.rerun()
                    else:
                        st.session_state["update_notice"] = ("same", msg)
                except Exception as exc:
                    st.session_state["update_notice"] = ("err", str(exc))

        if "update_notice" in st.session_state:
            u_kind, u_msg = st.session_state.pop("update_notice")
            if u_kind == "ok":
                st.success(u_msg)
            elif u_kind == "same":
                st.info(u_msg)
            else:
                st.error(u_msg)

        st.divider()
        st.subheader("Profiles")
        profiles = load_profiles()
        if profiles:
            prof_names = ["Select Profile"] + [p["name"] for p in profiles]
            chosen = st.selectbox("Load Profile", prof_names)
            if chosen != "Select Profile":
                matched = next((p for p in profiles if p["name"] == chosen), None)
                if matched:
                    st.session_state["portal_url_input"] = matched.get("url", "")
                    st.session_state["extractor_cmd_input"] = matched.get("command", "")
                    if st.button("Delete Profile", use_container_width=True):
                        delete_profile(chosen)
                        st.rerun()
        else:
            st.caption("None")

    mode_options = main_mode_options()
    default_mode_idx = st.session_state.get("selected_mode_idx", 0)
    mode = st.selectbox(
        "Mode",
        options=mode_options,
        index=default_mode_idx,
    )

    if mode.startswith("1."):
        st.subheader("Data & Excel Extractor")

        col1, col2 = st.columns([2, 1])
        with col1:
            portal_url = st.text_input(
                "Portal URL / JSON API",
                key="portal_url_input",
                placeholder="https://src.udiseplus.gov.in/",
            )
        with col2:
            use_persistent = st.checkbox("Save Login Session", value=True)

        voice_col, save_col = st.columns([2, 1])
        with voice_col:
            voice_audio = st.audio_input("Voice Command")
            if voice_audio is not None and api_key.strip():
                if st.button("Transcribe Voice"):
                    try:
                        transcribed = transcribe_voice_command(api_key, voice_audio.getvalue())
                        if transcribed:
                            st.session_state["extractor_cmd_input"] = transcribed
                            st.rerun()
                    except Exception as exc:
                        st.error(f"Error: {exc}")

        marathi_command = st.text_area(
            "Command",
            key="extractor_cmd_input",
            value=st.session_state.get(
                "extractor_cmd_input",
                "Extract school names, UDISE codes, and mobile numbers from all blocks and clusters",
            ),
            height=80,
        )

        with save_col:
            new_prof_name = st.text_input("Profile Name", placeholder="SARAL Pune")
            if st.button("Save Profile", use_container_width=True):
                if new_prof_name.strip() and portal_url.strip():
                    save_profile({
                        "name": new_prof_name.strip(),
                        "url": portal_url.strip(),
                        "command": marathi_command.strip(),
                    })
                    st.success("Profile saved.")
                    st.rerun()

        c1, c2, c3, c4 = st.columns(4)
        with c1:
            login_wait = st.number_input("Login Wait (sec)", min_value=0, max_value=180, value=20, step=5)
        with c2:
            max_opts = st.number_input("Max Dropdown Options", min_value=1, max_value=100, value=5)
        with c3:
            max_pages = st.number_input("Max Pages", min_value=1, max_value=100, value=5)
        with c4:
            enable_sniffer = st.checkbox("JSON Sniffer", value=True)

        existing_cp = load_checkpoint(portal_url) if portal_url.strip() else None
        resume_cp = False
        if existing_cp:
            st.info(f"Checkpoint found ({len(existing_cp.get('records', []))} rows).")
            cp_c1, cp_c2 = st.columns(2)
            with cp_c1:
                resume_cp = st.checkbox("Auto-Resume", value=True)
            with cp_c2:
                if st.button("Clear Checkpoint"):
                    clear_checkpoint(portal_url)
                    st.rerun()

        btn_l, btn_r = st.columns(2)
        with btn_l:
            if st.button("1. Open Login Browser", use_container_width=True):
                if not portal_url.strip():
                    st.warning("Enter a URL.")
                else:
                    with st.spinner("Waiting for browser close..."):
                        try:
                            open_ms, held_sec = open_login_browser_session(
                                portal_url, browser_mode, custom_exe_path
                            )
                            st.success(f"Session saved (opened {open_ms} ms, closed in {held_sec}s).")
                        except Exception as exc:
                            st.error(f"Error: {exc}")

        with btn_r:
            start_extract = st.button("2. Extract Data", type="primary", use_container_width=True)

        if start_extract:
            if not api_key.strip():
                st.error("Set GEMINI_API_KEY in root .env file.")
            elif not portal_url.strip():
                st.warning("Enter a URL.")
            else:
                prog_bar = st.progress(0.0, text="Starting...")
                live_console = LiveHackerConsole(
                    "DATA EXTRACTOR TERMINAL",
                    [
                        ("launch", "L1: Frames & Stealth"),
                        ("plan", "L2-L4: Network, Script & Wizard"),
                        ("extract", "L5-L7: DOM, Dropdowns & Scroll"),
                        ("hygiene", "L8-L10: Verify & Build Excel"),
                    ],
                )

                def update_prog(val: float, label: str) -> None:
                    prog_bar.progress(min(max(val, 0.0), 1.0), text=to_english_digits(label))

                try:
                    outcome = run_data_extractor(
                        url=portal_url,
                        user_command=marathi_command,
                        api_key=api_key,
                        use_persistent_session=use_persistent,
                        wait_for_login_sec=int(login_wait),
                        max_options_per_level=int(max_opts),
                        max_pages=int(max_pages),
                        resume_from_checkpoint=resume_cp,
                        enable_json_sniffer=enable_sniffer,
                        console=live_console,
                        progress_cb=update_prog,
                        browser_mode=browser_mode,
                        custom_exe_path=custom_exe_path,
                    )
                    st.session_state["extracted_outcome"] = outcome
                except Exception as exc:
                    st.error(f"Error: {exc}")

        if "extracted_outcome" in st.session_state:
            outcome = st.session_state["extracted_outcome"]
            df_result: pd.DataFrame = outcome["df"]
            hygiene: Dict[str, int] = outcome["hygiene"]

            udise_cls = "pcs-red" if hygiene.get("invalid_udise", 0) > 0 else "pcs-green"
            mob_cls = "pcs-red" if hygiene.get("invalid_mobile", 0) > 0 else "pcs-green"
            st.markdown(
                f"""
                <div class="pcs-kpi-grid">
                    <div class="pcs-kpi-card">
                        <div class="pcs-kpi-label">Valid Rows</div>
                        <div class="pcs-kpi-value pcs-green">{hygiene.get('valid_rows', 0)}</div>
                    </div>
                    <div class="pcs-kpi-card">
                        <div class="pcs-kpi-label">Duplicates Removed</div>
                        <div class="pcs-kpi-value pcs-blue">{hygiene.get('duplicates_removed', 0)}</div>
                    </div>
                    <div class="pcs-kpi-card">
                        <div class="pcs-kpi-label">Invalid UDISE</div>
                        <div class="pcs-kpi-value {udise_cls}">{hygiene.get('invalid_udise', 0)}</div>
                    </div>
                    <div class="pcs-kpi-card">
                        <div class="pcs-kpi-label">Invalid Mobile</div>
                        <div class="pcs-kpi-value {mob_cls}">{hygiene.get('invalid_mobile', 0)}</div>
                    </div>
                </div>
                """,
                unsafe_allow_html=True,
            )

            if df_result.empty:
                st.warning("No rows found.")
            else:
                st.dataframe(df_result, use_container_width=True)

                excel_bytes = dataframe_to_multisheet_excel(df_result, hygiene)
                tsv_text = df_result.to_csv(sep="\t", index=False)

                dl1, dl2 = st.columns(2)
                with dl1:
                    st.download_button(
                        label="Download Excel (.xlsx)",
                        data=excel_bytes,
                        file_name=f"pcs_multisheet_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx",
                        mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        type="primary",
                        use_container_width=True,
                    )
                with dl2:
                    st.download_button(
                        label="Download TSV (.tsv)",
                        data=tsv_text.encode("utf-8"),
                        file_name="pcs_google_sheets.tsv",
                        mime="text/tab-separated-values",
                        use_container_width=True,
                    )

                with st.expander("Google Sheets Webhook"):
                    webhook_url = st.text_input("Webhook URL")
                    if st.button("Push to Sheets") and webhook_url.strip():
                        try:
                            ok, msg = push_to_google_apps_script(webhook_url, df_result)
                            if ok:
                                st.success(f"Uploaded ({msg}).")
                            else:
                                st.error(f"Failed: {msg}")
                        except Exception as exc:
                            st.error(f"Error: {exc}")

            if outcome.get("pdf_links"):
                with st.expander(f"PDF Links ({len(outcome['pdf_links'])})"):
                    for link in outcome["pdf_links"]:
                        st.write(link)

    elif mode.startswith("2."):
        st.subheader("Tech & Design X-Ray")

        u_col, fmt_col = st.columns([2, 1])
        with u_col:
            target_site_url = st.text_input(
                "Website URL",
                value=st.session_state.get("xray_prefill_url", ""),
                placeholder="https://example.com",
            )
        with fmt_col:
            code_format = st.selectbox(
                "Code Format",
                options=["HTML + CSS + JS", "Tailwind CSS", "React (.tsx)"],
            )

        voice_xray = st.audio_input("Voice Command")
        if voice_xray is not None and api_key.strip():
            if st.button("Transcribe Voice"):
                try:
                    txt = transcribe_voice_command(api_key, voice_xray.getvalue())
                    if txt:
                        st.session_state["xray_cmd_input"] = txt
                        st.rerun()
                except Exception as exc:
                    st.error(f"Error: {exc}")

        design_command = st.text_area(
            "Command",
            key="xray_cmd_input",
            value=st.session_state.get(
                "xray_cmd_input",
                "Analyze tech stack, JS logic, API calls, CSS animations, and extract header code",
            ),
            height=80,
        )

        if st.button("Run X-Ray", type="primary", use_container_width=True):
            if not api_key.strip():
                st.error("Set GEMINI_API_KEY in root .env file.")
            elif not target_site_url.strip():
                st.warning("Enter a URL.")
            else:
                prog = st.progress(0.15, text="Scanning...")
                xray_console = LiveHackerConsole(
                    "DESIGN X-RAY TERMINAL",
                    [
                        ("desktop", "Desktop (1440x900)"),
                        ("dom", "CSS, SVG & SEO"),
                        ("mobile", "Mobile (390x844)"),
                        ("ai", "AI Analysis & Code"),
                    ],
                )

                try:
                    artifacts = collect_xray_artifacts(
                        target_site_url, xray_console, browser_mode, custom_exe_path
                    )
                    prog.progress(0.6, text="Analyzing...")
                    xray_console.set_step("ai", "running", "Running Gemini AI Analysis")
                    xray_console.push_code(f"analysis = gemini_generate_content(fmt='{code_format}')", "blue")
                    analysis = analyze_design_with_gemini_pro(api_key, artifacts, design_command, code_format)
                    tech_count = len(analysis.get("tech_stack", []))
                    xray_console.push_feed("AI", f"{tech_count} items + {code_format} ready", "green")
                    xray_console.set_step("ai", "done", "Ready")
                    st.session_state["xray_artifacts"] = artifacts
                    st.session_state["xray_analysis"] = analysis
                    st.session_state["xray_url"] = target_site_url
                    prog.progress(1.0, text="Completed")
                except Exception as exc:
                    xray_console.set_step("ai", "error", str(exc))
                    xray_console.push_feed("ERROR", str(exc), "red")
                    st.error(f"Error: {exc}")

        if "xray_analysis" in st.session_state:
            analysis = st.session_state["xray_analysis"]
            artifacts = st.session_state["xray_artifacts"]
            dom_metrics = artifacts["dom_metrics"]
            seo = dom_metrics.get("seo", {})

            alt_cls = "pcs-red" if seo.get("missingAltCount", 0) > 0 else "pcs-green"
            ovf_cls = "pcs-red" if artifacts.get("mobile_overflow") else "pcs-green"
            ovf_txt = "Yes" if artifacts.get("mobile_overflow") else "No"
            st.markdown(
                f"""
                <div class="pcs-kpi-grid">
                    <div class="pcs-kpi-card">
                        <div class="pcs-kpi-label">Load Time</div>
                        <div class="pcs-kpi-value pcs-green">{artifacts.get('load_ms', 0)} ms</div>
                    </div>
                    <div class="pcs-kpi-card">
                        <div class="pcs-kpi-label">Scripts</div>
                        <div class="pcs-kpi-value pcs-blue">{seo.get('totalScripts', 0)}</div>
                    </div>
                    <div class="pcs-kpi-card">
                        <div class="pcs-kpi-label">Missing Alt</div>
                        <div class="pcs-kpi-value {alt_cls}">{seo.get('missingAltCount', 0)}</div>
                    </div>
                    <div class="pcs-kpi-card">
                        <div class="pcs-kpi-label">Mobile Overflow</div>
                        <div class="pcs-kpi-value {ovf_cls}">{ovf_txt}</div>
                    </div>
                </div>
                """,
                unsafe_allow_html=True,
            )

            tab_tech, tab_logic, tab_design, tab_seo, tab_code, tab_preview = st.tabs([
                "Tech Stack",
                "JS & API",
                "Design",
                "SEO",
                "Code",
                "Preview",
            ])

            with tab_tech:
                tech_df = _pd().DataFrame(analysis.get("tech_stack", []))
                if not tech_df.empty:
                    st.dataframe(tech_df, use_container_width=True)

            with tab_logic:
                st.write(analysis.get("js_logic", ""))
                st.write(analysis.get("api_network", ""))

            with tab_design:
                st.write(analysis.get("css_animation", ""))
                st.write(analysis.get("responsive_mobile", ""))
                sc1, sc2 = st.columns(2)
                with sc1:
                    st.image(artifacts["desktop_screenshot"], caption="Desktop (1440x900)", use_container_width=True)
                with sc2:
                    st.image(artifacts["mobile_screenshot"], caption="Mobile (390x844)", use_container_width=True)

            with tab_seo:
                st.write(analysis.get("seo_performance", ""))

            code_obj = analysis.get("reusable_code", {})
            html_code = code_obj.get("html", "")
            css_code = code_obj.get("css", "")
            js_code = code_obj.get("js", "")

            with tab_code:
                st.code(html_code, language="html")
                st.code(css_code, language="css")
                st.code(js_code, language="javascript")

            with tab_preview:
                combined_html = (
                    f"<!DOCTYPE html><html lang='en'><head><meta charset='UTF-8'>"
                    f"<style>{css_code}</style></head><body>{html_code}<script>{js_code}</script></body></html>"
                )
                components.html(combined_html, height=460, scrolling=True)

            zip_bytes = build_design_zip_bytes(st.session_state.get("xray_url", ""), artifacts, analysis)
            report_md = build_report_md(st.session_state.get("xray_url", ""), analysis)

            dl1, dl2 = st.columns(2)
            with dl1:
                st.download_button(
                    label="Design Kit (.zip)",
                    data=zip_bytes,
                    file_name="pcs_design_kit.zip",
                    mime="application/zip",
                    type="primary",
                    use_container_width=True,
                )
            with dl2:
                st.download_button(
                    label="Report (.md)",
                    data=report_md.encode("utf-8"),
                    file_name="pcs_xray_report.md",
                    mime="text/markdown",
                    use_container_width=True,
                )

    elif mode.startswith("3."):
        st.subheader("Reference Site Finder")
        f1, f2, f3 = st.columns([2, 1, 1])
        with f1:
            finder_query = st.text_input(
                "Website Type (English / Marathi)",
                placeholder="Hospital, Clinic, School, Hotel...",
            )
        with f2:
            finder_region = st.selectbox("Region", ["India + Top Global", "Global Only"])
        with f3:
            finder_style = st.selectbox("Style", ["All Styles", "Modern", "Minimal", "Bold"])

        if st.button("Find Sites", type="primary", use_container_width=True):
            if not api_key.strip():
                st.error("Set GEMINI_API_KEY in root .env file.")
            elif not finder_query.strip():
                st.warning("Enter a website type.")
            else:
                f_console = LiveHackerConsole(
                    "REFERENCE SITE FINDER TERMINAL",
                    [("search", "Live Web Search"), ("verify", "Check Live HTTP Status")],
                )
                try:
                    found = find_reference_sites_live(
                        api_key, finder_query, finder_region, finder_style, f_console
                    )
                    st.session_state["finder_result"] = found
                except Exception as exc:
                    f_console.push_feed("ERROR", str(exc), "red")
                    st.error(f"Error: {exc}")

        if "finder_result" in st.session_state:
            found = st.session_state["finder_result"]
            sites = found.get("sites", [])
            for idx, s in enumerate(sites):
                with st.container(border=True):
                    c1, c2 = st.columns([3, 1])
                    with c1:
                        st.markdown(f"**{s.get('name', '')}** · `{s.get('style_tag', '')}` · **{s.get('design_score', 90)}/100**")
                        st.write(f"{s.get('url', '')} — {s.get('highlight', '')}")
                        st.caption(f"Best Section: {s.get('best_section', '')} | Status: {s.get('live_status', 'CHECK')}")
                    with c2:
                        if st.button("X-Ray", key=f"xray_jump_{idx}", use_container_width=True):
                            st.session_state["xray_prefill_url"] = s.get("url", "")
                            st.session_state["selected_mode_idx"] = 1
                            st.rerun()
                        if st.button("Use as Ref", key=f"adv_jump_{idx}", use_container_width=True):
                            st.session_state["advisor_prefill_ref"] = s.get("url", "")
                            st.session_state["advisor_prefill_cat"] = found.get("normalized_category", "")
                            st.session_state["selected_mode_idx"] = 3
                            st.rerun()

    else:
        st.subheader("My Site Design Advisor")
        input_mode = st.radio("Source", ["URL", "Paste / Upload HTML"], horizontal=True)
        site_url = ""
        raw_html = ""
        if input_mode == "URL":
            site_url = st.text_input("My Website URL (Live or http://localhost:...)", placeholder="http://localhost:5500")
        else:
            uploaded = st.file_uploader("Upload .html", type=["html", "htm"])
            default_html = uploaded.getvalue().decode("utf-8", errors="ignore") if uploaded else ""
            raw_html = st.text_area("HTML / CSS Code", value=default_html, height=160)

        a1, a2 = st.columns(2)
        with a1:
            adv_cat = st.text_input(
                "Site Category",
                value=st.session_state.get("advisor_prefill_cat", "Hospital / Clinic"),
            )
        with a2:
            adv_ref = st.text_input(
                "Reference Site URL (Optional)",
                value=st.session_state.get("advisor_prefill_ref", ""),
            )

        if st.button("Analyze My Site", type="primary", use_container_width=True):
            if not api_key.strip():
                st.error("Set GEMINI_API_KEY in root .env file.")
            else:
                a_console = LiveHackerConsole(
                    "DESIGN ADVISOR TERMINAL",
                    [
                        ("load", "Load Website / HTML"),
                        ("inspect", "Scan Sections & Styles"),
                        ("advise", "Generate Style, Color & Animation Plan"),
                    ],
                )
                try:
                    audit_res = audit_my_site_design(
                        api_key,
                        input_mode,
                        site_url,
                        raw_html,
                        adv_cat,
                        adv_ref,
                        a_console,
                        browser_mode,
                        custom_exe_path,
                    )
                    st.session_state["advisor_result"] = audit_res
                except Exception as exc:
                    a_console.push_feed("ERROR", str(exc), "red")
                    st.error(f"Error: {exc}")

        if "advisor_result" in st.session_state:
            rep = st.session_state["advisor_result"]
            st.markdown(
                f"""
                <div class="pcs-kpi-grid">
                    <div class="pcs-kpi-card"><div class="pcs-kpi-label">Design Score</div><div class="pcs-kpi-value pcs-blue">{rep.get('overall_score', 0)}/100</div></div>
                    <div class="pcs-kpi-card"><div class="pcs-kpi-label">Color Score</div><div class="pcs-kpi-value pcs-green">{rep.get('color_score', 0)}/100</div></div>
                    <div class="pcs-kpi-card"><div class="pcs-kpi-label">Layout Score</div><div class="pcs-kpi-value pcs-blue">{rep.get('layout_score', 0)}/100</div></div>
                    <div class="pcs-kpi-card"><div class="pcs-kpi-label">Issues</div><div class="pcs-kpi-value pcs-red">{rep.get('issues_count', 0)}</div></div>
                </div>
                """,
                unsafe_allow_html=True,
            )

            t_sec, t_pal, t_css, t_prev = st.tabs(["Section Plan", "Colors & Fonts", "Upgrade CSS", "Live Preview"])
            with t_sec:
                sec_df = _pd().DataFrame(rep.get("section_advice", []))
                if not sec_df.empty:
                    st.dataframe(sec_df, use_container_width=True)
            with t_pal:
                pal_df = _pd().DataFrame(rep.get("recommended_palette", []))
                if not pal_df.empty:
                    st.dataframe(pal_df, use_container_width=True)
                st.write(rep.get("recommended_fonts", {}))
            with t_css:
                st.code(rep.get("upgrade_css", ""), language="css")
            with t_prev:
                prev_doc = f"<!DOCTYPE html><html><head><meta charset='UTF-8'><style>{rep.get('upgrade_css', '')}</style></head><body>{rep.get('preview_html', '')}</body></html>"
                components.html(prev_doc, height=440, scrolling=True)

            d1, d2 = st.columns(2)
            with d1:
                st.download_button(
                    "Upgrade (.css)",
                    data=rep.get("upgrade_css", "").encode("utf-8"),
                    file_name="pcs_upgrade.css",
                    mime="text/css",
                    type="primary",
                    use_container_width=True,
                )
            with d2:
                st.download_button(
                    "Report (.md)",
                    data=build_advisor_md(rep).encode("utf-8"),
                    file_name="pcs_design_audit.md",
                    mime="text/markdown",
                    use_container_width=True,
                )


if __name__ == "__main__":
    main()
