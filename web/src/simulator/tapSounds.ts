import { useEffect, useRef, useState, type RefObject } from "react";
import type { Score } from "./score";

export function tapSounds(files: { path: string; id: number }[]) {
  const sounds: { id: number; name: string }[] = [];
  for (const { path, id } of files) {
    const match = /^05 [^/\\]+[/\\]tapfxsounds[/\\]tapfx_(?:\d+_)?(.+?)_tapfxsou\.(?:wav|ogg|flac)$/i.exec(path);
    if (!match) continue;
    const name = match[1]!.replaceAll("_", " ").replace(/\b[a-z]/g, c => c.toUpperCase());
    sounds.push({ id, name });
  }
  return sounds.sort((a, b) => Number(b.name === "Default") - Number(a.name === "Default") || a.name.localeCompare(b.name));
}

// Keep sample playback independent from the music element and its spectrum.
export function useTapSounds(audio: RefObject<HTMLAudioElement | null>, score: Score | undefined,
  offset: number, sounds: ReturnType<typeof tapSounds>) {
  const [enabled, enable] = useState(false);
  const [sample, select] = useState(sounds[0]?.id);
  const [volume, setVolume] = useState(40);
  const [failed, fail] = useState(false);
  const [buffer, load] = useState<AudioBuffer>();
  const engine = useRef<{ ctx: AudioContext; gain: GainNode } | null>(null);
  const preview = useRef<AudioBufferSourceNode | null>(null);

  function toggle() {
    if (!enabled && !engine.current) {
      try {
        const ctx = new AudioContext({ latencyHint: "interactive" });
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        engine.current = { ctx, gain };
      } catch { fail(true); return; }
    }
    if (!enabled) void engine.current?.ctx.resume().catch(() => fail(true));
    enable(!enabled);
  }
  useEffect(() => () => {
    void engine.current?.ctx.close();
    engine.current = null;
  }, []);
  useEffect(() => {
    const engineNow = engine.current;
    if (engineNow) engineNow.gain.gain.value = enabled ? volume / 100 : 0;
  }, [enabled, volume]);

  useEffect(() => {
    const ctx = engine.current?.ctx;
    if (!enabled || !ctx || sample === undefined) return;
    const ctrl = new AbortController();
    fail(false);
    void fetch("/library-data/file/" + sample, { signal: ctrl.signal })
      .then(r => { if (!r.ok) throw Error(); return r.arrayBuffer(); })
      .then(bytes => ctx.decodeAudioData(bytes))
      .then(b => { if (!ctrl.signal.aborted) load(b); })
      .catch(() => { if (!ctrl.signal.aborted) fail(true); });
    return () => {
      ctrl.abort();
      preview.current?.stop();
      load(undefined);
    };
  }, [enabled, sample]);

  function audition() {
    if (!engine.current || !buffer || !enabled) return;
    const { ctx, gain } = engine.current;
    void ctx.resume();
    preview.current?.stop();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start();
    preview.current = source;
  }

  useEffect(() => {
    const media = audio.current;
    if (!media || !score || !buffer || !enabled || !engine.current) return;
    const { ctx, gain } = engine.current;
    const active = new Set<AudioBufferSourceNode>();
    let next = -1;
    const reset = () => {
      next = -1;
      for (const source of active) source.stop();
      active.clear();
    };
    const schedule = () => {
      if (media.paused || media.ended || media.seeking || media.readyState < 3) return;
      const time = media.currentTime + offset / 1000;
      const rate = media.playbackRate;
      if (next < 0) next = score.position(time - 0.001).hit;
      // Schedule against the audio clock. A chord gets one transient.
      while (next < score.notes.length) {
        const at = score.notes[next]!.at;
        const delta = (at - time) / rate;
        if (delta > 0.055) break;
        do { next++; } while (score.notes[next]?.at === at);
        if (delta < -0.035) continue;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(gain);
        active.add(source);
        source.onended = () => active.delete(source);
        source.start(ctx.currentTime + Math.max(0, delta));
      }
    };
    const play = () => { void ctx.resume(); schedule(); };
    const interrupts = ["pause", "seeking", "waiting", "ratechange", "ended"];
    for (const event of interrupts) media.addEventListener(event, reset);
    media.addEventListener("playing", play);
    const timer = window.setInterval(schedule, 20);
    schedule();
    return () => {
      clearInterval(timer);
      for (const event of interrupts) media.removeEventListener(event, reset);
      media.removeEventListener("playing", play);
      reset();
    };
  }, [audio, score, enabled, buffer, offset]);
  return { enabled, toggle, sample, select, volume, setVolume, audition, ready: !!buffer, failed };
}
