/**
 * Post-compile @hyperframes/lint gate for Make.
 * Default: log findings as non-fatal warnings.
 * Hard-fail only on structural blockers that break seek/render.
 */
import fs from 'node:fs';
import { lintHyperframeHtml } from '@hyperframes/lint';
import { ApexError } from '../errors.js';

/** Codes that should stop Make (when severity is error). */
export const HARD_FAIL_CODES = new Set([
  'missing_timeline_registry',
  'gsap_infinite_repeat',
]);

/**
 * Collapse many identical-code findings into one summary line each.
 * @param {import('@hyperframes/lint').HyperframeLintFinding[]} findings
 * @param {number} limit
 * @returns {string[]}
 */
export function summarizeLintFindings(findings, limit = 20) {
  const byCode = new Map();
  for (const f of findings || []) {
    if (!f?.code) continue;
    if (!byCode.has(f.code)) byCode.set(f.code, []);
    byCode.get(f.code).push(f);
  }
  const lines = [];
  for (const [code, list] of byCode) {
    const first = list[0];
    const sev = first.severity || 'warning';
    const msg = String(first.message || '')
      .replace(/\s+/g, ' ')
      .slice(0, 160);
    lines.push(
      list.length === 1
        ? `[${sev}] ${code}: ${msg}`
        : `[${sev}] ${code} ×${list.length}: ${msg}`,
    );
    if (lines.length >= limit) break;
  }
  return lines;
}

export function hardFailFindings(findings) {
  return (findings || []).filter(
    (f) => HARD_FAIL_CODES.has(f.code) && f.severity === 'error',
  );
}

/**
 * Lint compiled composition HTML. Warn by default; throw on hard structural errors.
 * @param {string} html
 * @param {{ filePath?: string, log?: Function, limit?: number, failHard?: boolean }} [opts]
 */
export async function lintCompiledHyperframe(
  html,
  { filePath = 'index.html', log = () => {}, limit = 20, failHard = true } = {},
) {
  const source = String(html || '');
  if (!source.trim()) {
    log('warn: hf-lint skipped (empty HTML)');
    return { ok: true, skipped: true, findings: [], errorCount: 0, warningCount: 0 };
  }

  let result;
  try {
    result = await lintHyperframeHtml(source, { filePath, host: 'cli' });
  } catch (e) {
    log(`warn: hf-lint failed to run (${e.message || e})`);
    return { ok: true, skipped: true, findings: [], errorCount: 0, warningCount: 0 };
  }

  const findings = result.findings || [];
  if (findings.length) {
    log(
      `hyperframes lint: ${result.errorCount} error(s), ${result.warningCount} warning(s), ${result.infoCount} info`,
    );
    for (const line of summarizeLintFindings(findings, limit)) {
      log(`warn: hf-lint ${line}`);
    }
  } else {
    log('hyperframes lint: clean');
  }

  const hard = hardFailFindings(findings);
  if (failHard && hard.length) {
    const first = hard[0];
    throw new ApexError(`hyperframes lint: ${first.code}`, {
      code: 'hf_lint',
      path: filePath,
      rule: first.code,
      hint: first.fixHint || first.message,
    });
  }

  return result;
}

/** Convenience: lint a written composition file. */
export async function lintCompiledHyperframeFile(htmlPath, opts = {}) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  return lintCompiledHyperframe(html, { ...opts, filePath: htmlPath });
}
