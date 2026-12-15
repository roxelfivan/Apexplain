import { report, reportError, ApexError } from './errors.js';
import { doctor } from './doctor.js';
import { getDoc } from './docs.js';
import { initProject } from './init.js';
import { make } from './make.js';
import { packageVersion } from './paths.js';
import { previewProject } from './preview.js';

const HELP = `apexplain ${packageVersion()} — agent-run explainer videos

Usage:
  apexplain init <dir> [--title TEXT] [--lang en|zh-HK|zh-CN] [--size 16:9|9:16] [--theme studio|dark] [--target-seconds N]
  apexplain make <dir> [--draft] [--force] [--json]
  apexplain make <dir> --dry-run [--json]
  apexplain make <dir> --estimate [--json]
  apexplain make <dir> --voice-only [--force] [--json]
  apexplain export <dir> [--wav] [--exact-speech] [--force] [--json]
  apexplain preview <dir> [--json]
  apexplain ui [--port 3847]
  apexplain doctor [--lang en|zh-HK|zh-CN] [--json]
  apexplain docs [id] [--json]
  apexplain setup twemoji|hyperframes|hyperui
  apexplain help
  apexplain version

Full make: validate → voice (reuse on-disk / cache; --force to resynth) → layout-check → HyperFrames render → MP4.
Make/TTS are local-first (no Hugging Face unless APEXPLAIN_ALLOW_HF=1).
Video pixels: HyperFrames (HTML + local Chrome + FFmpeg). Run npm run setup:hyperframes once (offline after).
Autogenerate uses the UI Settings LLM (local Gemma or MiniMax API key).
Default engines: en→Kokoro, zh-HK→Vocello, zh-CN→Drama 3 MLX. Settings can select Drama for en/zh-HK.
Drama needs local MLX weights (npm run setup:drama) + mlx-audio (Python 3.12).
Optional Drama voice clone (e.g. MTR Cantonese / 林雪) is local ref_audio — see docs/settings.md.
TTS weights are not in git — download on demand (CLI or UI Settings).
Twemoji SVG art: npm run setup:twemoji (or apexplain setup twemoji) → use "image":"emoji:rocket".
HyperUI offline library: npm run setup:hyperui (or apexplain setup hyperui) → full Tailwind components for Creative html.
APEXPLAIN_TTS=mock skips models (tests). APEXPLAIN_HYPERFRAMES=mock skips Chrome (tests).
See: apexplain docs overview | apexplain docs settings | apexplain docs freeform-patterns | apexplain docs hyperui
`;

function parseArgs(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') flags.json = true;
    else if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--estimate') flags.estimate = true;
    else if (a === '--voice-only') flags.voiceOnly = true;
    else if (a === '--wav') flags.wav = true;
    else if (a === '--exact-speech') flags.exactSpeech = true;
    else if (a === '--force') flags.force = true;
    else if (a === '--draft') flags.draft = true;
    else if (a === '--title') flags.title = argv[++i];
    else if (a === '--lang') flags.lang = argv[++i];
    else if (a === '--size') flags.size = argv[++i];
    else if (a === '--theme') flags.theme = argv[++i];
    else if (a === '--target-seconds') flags.targetSeconds = argv[++i];
    else if (a === '--port') flags.port = argv[++i];
    else if (a === '--help' || a === '-h') flags.help = true;
    else if (a === '--version' || a === '-V') flags.version = true;
    else if (a.startsWith('-')) {
      throw new ApexError(`unknown flag ${a}`, {
        code: 'bad_flag',
        path: a,
        rule: 'known_flag',
        hint: 'Run apexplain help',
      });
    } else positionals.push(a);
  }
  return { flags, positionals };
}

export async function run(argv) {
  let flags;
  let positionals;
  try {
    ({ flags, positionals } = parseArgs(argv));
  } catch (err) {
    reportError(err, { json: argv.includes('--json') });
    return;
  }

  const json = !!flags.json;
  const cmd = positionals[0];

  if (flags.help || !cmd || cmd === 'help') {
    report(HELP.trimEnd(), { json: false });
    if (json) report({ ok: true, help: true, version: packageVersion() }, { json: true });
    return;
  }
  if (flags.version || cmd === 'version') {
    report(json ? { ok: true, version: packageVersion() } : packageVersion(), { json });
    return;
  }

  try {
    if (cmd === 'init') {
      const dir = positionals[1];
      if (!dir) throw new ApexError('usage: apexplain init <dir>', { code: 'usage', rule: 'args' });
      const result = initProject(dir, {
        title: flags.title,
        lang: flags.lang,
        size: flags.size,
        theme: flags.theme,
        targetSeconds: flags.targetSeconds,
      });
      report(json ? result : result.message, { json });
      return;
    }

    if (cmd === 'ui') {
      const { startUi } = await import('./ui/server.js');
      const port = flags.port ? Number(flags.port) : 3847;
      await startUi({ port });
      return;
    }

    if (cmd === 'make') {
      const dir = positionals[1];
      if (!dir) {
        throw new ApexError('usage: apexplain make <dir> [--dry-run|--estimate|--voice-only]', {
          code: 'usage',
          rule: 'args',
        });
      }
      const result = await make(dir, {
        dryRun: !!flags.dryRun,
        estimate: !!flags.estimate,
        voiceOnly: !!flags.voiceOnly,
        force: !!flags.force,
        draft: !!flags.draft,
      });
      report(json ? result : result.message, { json });
      return;
    }

    if (cmd === 'doctor') {
      const result = doctor({ lang: flags.lang });
      report(json ? result : result.message, { json, exitCode: result.ok ? 0 : 1 });
      return;
    }

    if (cmd === 'docs') {
      const result = getDoc(positionals[1]);
      report(json ? result : result.message, { json });
      return;
    }

    if (cmd === 'export') {
      const dir = positionals[1];
      if (!dir) {
        throw new ApexError('usage: apexplain export <dir> [--wav]', {
          code: 'usage',
          rule: 'args',
        });
      }
      // Default (and only) export today is the narration WAV.
      if (flags.wav === false) {
        throw new ApexError('usage: apexplain export <dir> [--wav]', {
          code: 'usage',
          rule: 'args',
          hint: 'Pass --wav to write out/script.wav (synthesizes voice if needed).',
        });
      }
      const { exportScriptWav } = await import('./audio-export.js');
      const result = await exportScriptWav(dir, {
        force: !!flags.force,
        speechSource: flags.exactSpeech ? 'exact' : 'script',
        log: json ? () => {} : (line) => process.stderr.write(line + '\n'),
      });
      report(json ? result : result.message, { json });
      return;
    }

    if (cmd === 'preview') {
      const dir = positionals[1];
      if (!dir) throw new ApexError('usage: apexplain preview <dir>', { code: 'usage', rule: 'args' });
      const result = previewProject(dir);
      report(json ? result : result.message, { json });
      return;
    }

    if (cmd === 'setup') {
      const what = positionals[1];
      if (what === 'hyperframes' || what === 'hyperui') {
        const { spawnSync } = await import('node:child_process');
        const { fileURLToPath } = await import('node:url');
        const path = await import('node:path');
        const scriptName =
          what === 'hyperui' ? 'setup_hyperui.mjs' : 'setup_hyperframes.mjs';
        const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '../scripts', scriptName);
        const extra = what === 'hyperui' && flags.force ? ['--force'] : [];
        const r = spawnSync(process.execPath, [script, ...extra], {
          stdio: json ? 'pipe' : 'inherit',
          encoding: 'utf8',
        });
        if (r.status !== 0) {
          throw new ApexError(r.stderr || r.stdout || `setup:${what} failed`, {
            code: 'setup_failed',
            rule: what,
          });
        }
        report(
          json
            ? { ok: true, logs: String(r.stdout || '').split('\n').filter(Boolean) }
            : r.stdout || `ok: ${what}`,
          { json },
        );
        return;
      }
      if (what !== 'twemoji') {
        throw new ApexError('usage: apexplain setup twemoji|hyperframes|hyperui', {
          code: 'usage',
          rule: 'args',
          hint: 'setup twemoji → emoji SVG; setup hyperframes → Chrome; setup hyperui → offline HyperUI library',
        });
      }
      const { ensureTwemojiNotice, setupTwemoji } = await import('./twemoji.js');
      ensureTwemojiNotice();
      const logs = [];
      const probe = setupTwemoji({
        log: (m) => {
          logs.push(m);
          if (!json) process.stderr.write(`${m}\n`);
        },
      });
      report(
        json
          ? { ok: true, ...probe, logs }
          : `ok: ${probe.detail}\n${probe.notice}`,
        { json },
      );
      return;
    }

    throw new ApexError(`unknown command "${cmd}"`, {
      code: 'unknown_command',
      rule: 'known_command',
      hint: 'Run apexplain help',
    });
  } catch (err) {
    reportError(err, { json });
  }
}
