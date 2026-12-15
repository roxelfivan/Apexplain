/**
 * HyperFrames-first kinetic anim plans (leap-creative style).
 * Visual motion is primary: each spoken sentence gets multiple GSAP beats
 * (reveal + punch + hold pulse). Voice timing only supplies cue anchors.
 * Composition patterns use HyperFrames `beat` (not SoftIn layout).
 */
import { resolveMotion } from '../motion.js';
import { resolveSceneBeat } from '../scenes.js';

/** Baseline fade used when authoring hardcoded preset durations. */
const PRESET_FADE_REF = 0.4;

function round3(n) {
  return Math.round(Number(n) * 1000) / 1000;
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function sentenceLocals(sc) {
  const lead = Number(sc?.lead) || 0.12;
  const list = Array.isArray(sc?.sentences) ? sc.sentences : [];
  return list.map((s) => {
    const abs = Number(s.start);
    const local = Number.isFinite(abs) ? Math.max(0, abs) : lead;
    return { start: local, dur: Number(s.dur) || 0.5 };
  });
}

function itemCueLocals(sc, layout, count) {
  if (count <= 0) return [];
  if (Array.isArray(sc?.itemCues) && sc.itemCues.length) {
    return Array.from({ length: count }, (_, i) => {
      const c = sc.itemCues[i] ?? sc.itemCues[sc.itemCues.length - 1];
      const local = Number(c?.at);
      return Number.isFinite(local) ? Math.max(0, local) : Number(sc.lead) || 0.12;
    });
  }

  const lead = Number(sc?.lead) || 0.12;
  const sents = sentenceLocals(sc);
  const marks = sc?.marks || {};
  const targets = Array.isArray(layout?.items)
    ? layout.items
    : layout?.layout === 'chart' && Array.isArray(layout.series)
      ? layout.series
      : layout?.layout === 'compare'
        ? [layout.left, layout.right].filter(Boolean)
        : [];

  return Array.from({ length: count }, (_, i) => {
    const it = targets[i];
    if (it?.marker != null && marks[it.marker] != null) {
      return Math.max(0, Number(marks[it.marker]));
    }
    if (it?.at != null && sents[it.at]) return sents[it.at].start;
    if ((layout?.cue === 'sentence' || !layout?.cue) && sents[i]) return sents[i].start;
    if (sents.length) {
      const t =
        sents[Math.min(i, sents.length - 1)].start +
        (i >= sents.length ? (i - sents.length + 1) * 0.45 : 0);
      return t;
    }
    return lead + i * 0.55;
  });
}

function pushAnim(plan, entry, motionCtx) {
  const e = { ...entry };
  if (motionCtx && e.dur != null && Number.isFinite(Number(e.dur))) {
    e.dur = Number(e.dur) * motionCtx.durScale;
  }
  if (
    motionCtx?.slidePx > 0 &&
    (e.kind === 'fade' || e.kind === 'hero' || e.kind === 'slide' || e.kind === 'stagger' || !e.kind)
  ) {
    e.slidePx = motionCtx.slidePx;
  }
  if (e.kind === 'stagger' && e.stagger == null && motionCtx?.stagger > 0) {
    e.stagger = motionCtx.stagger;
  }
  plan.push({
    ...e,
    at: round3(e.at),
    dur: e.dur != null ? round3(e.dur) : undefined,
    stagger: e.stagger != null ? round3(e.stagger) : undefined,
    slidePx: e.slidePx != null ? round3(e.slidePx) : undefined,
    repeat: e.repeat != null ? e.repeat : undefined,
  });
}

/** Extra HyperFrames life: pulse + kick around a primary reveal. */
function pushSentenceFlourish(plan, { sceneId, sel, at, abs, sceneDur, motionCtx }) {
  const local = Math.max(0, at);
  pushAnim(
    plan,
    {
      sceneId,
      sel,
      at: abs(local + 0.55),
      kind: 'pulse',
      dur: 0.45,
    },
    motionCtx,
  );
  if (sceneDur > 2.4) {
    pushAnim(
      plan,
      {
        sceneId,
        sel,
        at: abs(Math.min(sceneDur * 0.72, local + 1.35)),
        kind: 'kick',
        dur: 0.55,
        repeat: 1,
      },
      motionCtx,
    );
  }
}

/**
 * Build absolute-time GSAP plan for one creative scene.
 * HyperFrames motion first — denser than one-reveal-per-item.
 * @param {object} [opts]
 * @param {object} [opts.motion] resolved motion, or layers via videoMotion/sceneMotion
 * @param {object} [opts.videoMotion]
 * @param {object} [opts.sceneMotion]
 */
export function planCreativeSceneAnims(sc, layout, sceneDomId, opts = {}) {
  const plan = [];
  const L = layout || {};
  const beat = resolveSceneBeat(L);
  const motion =
    opts.motion ||
    resolveMotion(opts.videoMotion, opts.sceneMotion ?? L.motion);
  const fade = motion.enabled ? clamp(Number(motion.fade) || PRESET_FADE_REF, 0.05, 1.5) : 0.05;
  const motionCtx = {
    durScale: fade / PRESET_FADE_REF,
    slidePx: motion.enabled ? clamp(Number(motion.slidePx) || 0, 0, 80) : 0,
    stagger: motion.enabled ? clamp(Number(motion.stagger) || 0, 0, 1) : 0,
  };
  const add = (entry) => pushAnim(plan, entry, motionCtx);
  const lead = Number(sc?.lead) || 0.12;
  const start = Number(sc?.start) || 0;
  const dur = Math.max(0.5, Number(sc?.dur) || 4);
  const sents = sentenceLocals(sc);
  const root = `#${sceneDomId}`;
  const abs = (local) => start + Math.max(0, Math.min(local, Math.max(0.05, dur - 0.28)));

  const kickerAt = abs(sents[0]?.start ?? lead);
  const heroAt = abs((sents[0]?.start ?? lead) + 0.06);
  const subAt = abs(sents[1]?.start ?? (sents[0]?.start ?? lead) + 0.48);


  if (beat === 'hook') {
    add({ sceneId: sc.id, sel: `${root} [data-anim="kicker"]`, at: kickerAt, kind: 'fade', dur: 0.35 });
    add({ sceneId: sc.id, sel: `${root} [data-anim="hero"]`, at: heroAt, kind: 'hero', dur: 0.65 });
    add({ sceneId: sc.id, sel: `${root} .hero-media, ${root} .emoji.hero-emoji`, at: heroAt + 0.05, kind: 'pop', dur: 0.5 });
    add({ sceneId: sc.id, sel: `${root} [data-anim="sub"]`, at: subAt, kind: 'fade', dur: 0.45 });
    pushSentenceFlourish(plan, {
      sceneId: sc.id,
      sel: `${root} [data-anim="hero"]`,
      at: heroAt - start,
      abs,
      sceneDur: dur,
      motionCtx,
    });
    // Per later sentence: micro-kick so the frame stays alive with VO.
    for (let i = 1; i < sents.length; i++) {
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="hero"]`,
        at: abs(sents[i].start + 0.12),
        kind: 'pulse',
        dur: 0.4,
      });
    }
  } else if (beat === 'punch') {
    add({ sceneId: sc.id, sel: `${root} [data-anim="kicker"]`, at: kickerAt, kind: 'fade', dur: 0.3 });
    add({ sceneId: sc.id, sel: `${root} [data-anim="hero"]`, at: heroAt, kind: 'pop', dur: 0.55 });
    add({ sceneId: sc.id, sel: `${root} [data-anim="sub"]`, at: subAt, kind: 'fade', dur: 0.4 });
    pushSentenceFlourish(plan, {
      sceneId: sc.id,
      sel: `${root} [data-anim="hero"]`,
      at: heroAt - start,
      abs,
      sceneDur: dur,
      motionCtx,
    });
    for (let i = 1; i < sents.length; i++) {
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="hero"]`,
        at: abs(sents[i].start + 0.1),
        kind: 'kick',
        dur: 0.5,
        repeat: 1,
      });
    }
  } else if (beat === 'takeaway') {
    add({ sceneId: sc.id, sel: `${root} [data-anim="hero"]`, at: heroAt, kind: 'hero', dur: 0.7 });
    add({ sceneId: sc.id, sel: `${root} [data-anim="sub"]`, at: subAt, kind: 'fade', dur: 0.4 });
    pushSentenceFlourish(plan, {
      sceneId: sc.id,
      sel: `${root} [data-anim="hero"]`,
      at: heroAt - start,
      abs,
      sceneDur: dur,
      motionCtx,
    });
    for (let i = 1; i < sents.length; i++) {
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="hero"]`,
        at: abs(sents[i].start + 0.08),
        kind: 'pulse',
        dur: 0.42,
      });
    }
  } else if (beat === 'compare') {
    const cues = itemCueLocals(sc, L, 2);
    add({ sceneId: sc.id, sel: `${root} [data-anim="kicker"]`, at: kickerAt, kind: 'fade', dur: 0.3 });
    add({
      sceneId: sc.id,
      sel: `${root} [data-anim="item"][data-i="0"]`,
      at: abs(cues[0] ?? lead + 0.12),
      kind: 'slide',
      dur: 0.48,
    });
    add({
      sceneId: sc.id,
      sel: `${root} [data-anim="item"][data-i="0"] .emoji`,
      at: abs((cues[0] ?? lead) + 0.1),
      kind: 'pop',
      dur: 0.4,
    });
    add({
      sceneId: sc.id,
      sel: `${root} [data-anim="vs"]`,
      at: abs((cues[0] ?? lead) + 0.32),
      kind: 'pop',
      dur: 0.38,
    });
    add({
      sceneId: sc.id,
      sel: `${root} [data-anim="item"][data-i="1"]`,
      at: abs(cues[1] ?? (cues[0] ?? lead) + 0.65),
      kind: 'slide',
      dur: 0.48,
    });
    add({
      sceneId: sc.id,
      sel: `${root} [data-anim="item"][data-i="1"] .emoji`,
      at: abs((cues[1] ?? (cues[0] ?? lead) + 0.65) + 0.1),
      kind: 'pop',
      dur: 0.4,
    });
    pushSentenceFlourish(plan, {
      sceneId: sc.id,
      sel: `${root} [data-anim="item"]`,
      at: (cues[1] ?? cues[0] ?? lead) + 0.7,
      abs,
      sceneDur: dur,
      motionCtx,
    });
  } else if (beat === 'bars') {
    const series = Array.isArray(L.series) ? L.series : [];
    const cues = itemCueLocals(sc, L, series.length);
    add({ sceneId: sc.id, sel: `${root} [data-anim="kicker"]`, at: kickerAt, kind: 'fade', dur: 0.3 });
    series.forEach((_, i) => {
      const gap = 0.5 + motionCtx.stagger * 4;
      const at = abs(cues[i] ?? lead + 0.18 + i * gap);
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="item"][data-i="${i}"]`,
        at,
        kind: 'slide',
        dur: 0.38,
      });
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="item"][data-i="${i}"] .bar-fill`,
        at: at + 0.06,
        kind: 'bars',
        dur: 0.6,
      });
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="item"][data-i="${i}"]`,
        at: at + 0.55,
        kind: 'pulse',
        dur: 0.35,
      });
    });
  } else {
    // stack / funnel / flow (HyperFrames beats; SoftIn steps/cards/timeline map here)
    const items = Array.isArray(L.items) ? L.items : [];
    const cues = itemCueLocals(sc, L, items.length);
    add({ sceneId: sc.id, sel: `${root} [data-anim="kicker"]`, at: kickerAt, kind: 'fade', dur: 0.3 });
    items.forEach((_, i) => {
      const gap = 0.5 + motionCtx.stagger * 4;
      const local = cues[i] ?? lead + 0.18 + i * gap;
      const at = abs(local);
      const enter = beat === 'flow' ? 'pop' : 'slide';
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="item"][data-i="${i}"]`,
        at,
        kind: enter,
        dur: 0.46,
      });
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="item"][data-i="${i}"] .emoji`,
        at: at + 0.08,
        kind: 'pop',
        dur: 0.38,
      });
      // Second motion on the same sentence/item — HyperFrames energy.
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="item"][data-i="${i}"]`,
        at: abs(local + 0.55),
        kind: 'pulse',
        dur: 0.4,
      });
    });
    if (items.length && dur > 2.8) {
      const lastAt = cues[items.length - 1] ?? lead + items.length * 0.5;
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="item"]`,
        at: abs(lastAt + 0.75),
        kind: 'kick',
        dur: 0.5,
        repeat: 1,
      });
    }
    // Orphan sentences with no matching item still get a flourish on the last item / kicker.
    if (sents.length > items.length && items.length) {
      for (let i = items.length; i < sents.length; i++) {
        add({
          sceneId: sc.id,
          sel: `${root} [data-anim="item"][data-i="${items.length - 1}"]`,
          at: abs(sents[i].start + 0.1),
          kind: 'pulse',
          dur: 0.38,
        });
      }
    }
  }

  const chips = Array.isArray(L.chips) ? L.chips : Array.isArray(L.callouts) ? L.callouts : [];
  if (chips.length) {
    const base = sents[Math.min(1, Math.max(0, sents.length - 1))]?.start ?? lead + 1.0;
    chips.forEach((_, i) => {
      const at = abs(base + 0.28 + i * 0.45);
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="chip"][data-i="${i}"]`,
        at,
        kind: 'pop',
        dur: 0.38,
      });
      add({
        sceneId: sc.id,
        sel: `${root} [data-anim="chip"][data-i="${i}"]`,
        at: at + 0.55,
        kind: 'kick',
        dur: 0.5,
        repeat: 2,
      });
    });
  } else if (sents.length >= 2 && dur > 3.5 && beat !== 'bars') {
    // No chips authored — still add a late HyperFrames kick on the hero/items.
    add({
      sceneId: sc.id,
      sel: `${root} [data-anim="hero"], ${root} [data-anim="item"]`,
      at: abs(dur * 0.58),
      kind: 'pulse',
      dur: 0.45,
    });
  }


  return plan;
}
