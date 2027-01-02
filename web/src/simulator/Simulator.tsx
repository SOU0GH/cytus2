import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useI18n } from "../data/i18n";
import type { Database } from "../types";
import { MusicContext, type Track } from "../views/Music";
import {
  appearance,
  playback,
  clamp,
  clock,
  compileScore,
  noteKinds,
  loadCatalog,
  type Catalog,
  type Descriptor,
  type Options,
  type Score,
} from "./score";
import { drawStage, resizeStage } from "./draw";
import { names, targets } from "./performance";
import { spectrumFor, type Spectrum } from "./stage";
import { defaultLayers, loadUiLayers, type UiLayers } from "./uiLayers";
import { visualClock } from "./visualClock";
import { StoryFilm, StoryCaptions, useStoryFilm } from "./StoryFilm";
import { useTapSounds } from "./tapSounds";
import "./simulator.css";

const prefix = "cy.sim.v1.";
function readSettings<T extends object>(key: string, defaults: T): T {
  const result = { ...defaults };
  try {
    const data = JSON.parse(localStorage.getItem(prefix + key) || "{}");
    for (const k in result) {
      const v = data[k];
      if (
        Array.isArray(result[k])
          ? Array.isArray(v)
          : typeof v === typeof result[k] &&
            (typeof v !== "number" || Number.isFinite(v))
      ) {
        result[k] = v;
      }
    }
  } catch {
    /* Storage may be disabled. */
  }
  return result;
}

function useOptions(key: string) {
  const [opt, set] = useState<Options>(() => ({
    ...readSettings("global", appearance),
    ...readSettings(key, playback),
  }));
  function update(change: Partial<Options>) {
    const next = { ...opt, ...change };
    set(next);
    const { speed, preview, ids, pages, hidden, ...visuals } = next;
    try {
      localStorage.setItem(prefix + "global", JSON.stringify(visuals));
      localStorage.setItem(
        prefix + key,
        JSON.stringify({ speed, preview, ids, pages, hidden }),
      );
    } catch {
      /* The in-memory settings still apply. */
    }
  }
  function resetAll() {
    try {
      for (const k of Object.keys(localStorage))
        if (k.startsWith(prefix)) localStorage.removeItem(k);
    } catch {
      /* Browser storage is optional. */
    }
    set({ ...appearance, ...playback });
  }
  return { opt, update, resetAll };
}

const dataRoot = "/library-data/charts/";
async function fetchData(key: string, signal: AbortSignal) {
  const response = await fetch(dataRoot + key + ".json", { signal });
  if (!response.ok) throw Error("Missing " + key);
  return response.json();
}

function preferred(items: Descriptor[], diff?: string | null, track?: number) {
  const pool = items.filter((d) => track == null || d.track === track);
  const choices = pool.length ? pool : items;
  return (
    choices.find((d) => d.difficulty === diff) ??
    choices.find((d) => d.difficulty === "Chaos") ??
    choices[0]!
  );
}

type Choice = {
  song: string;
  name: string;
  track: Track;
  levels: Descriptor[];
};

export function Simulator({ db }: { db: Database }) {
  const { t } = useI18n();
  const { tracks, current, loaded, failed } = useContext(MusicContext);
  const [params, setParams] = useSearchParams();
  const [initialTrack] = useState(current);
  const [catalog, store] = useState<Catalog>();
  const [layers, setLayers] = useState<UiLayers>();
  useEffect(() => {
    if (!catalog) return;
    let current = true;
    void loadUiLayers(catalog).catch(() => defaultLayers).then((loaded) => {
      if (current) setLayers(loaded);
    });
    return () => { current = false; };
  }, [catalog]);
  const [bad, fail] = useState(false);
  const [lookup, search] = useState("");
  const [specialOnly, filter] = useState(false);
  const [panel, show] = useState(() => params.get("view") !== "wide");
  const [tab, choose] = useState<"display" | "debug">("display");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    loadCatalog()
      .then(store)
      .catch(() => fail(true));
  }, []);
  const byTrack = useMemo(
    () => new Map(tracks.map((f) => [f.id, f])),
    [tracks],
  );
  const songs = useMemo(() => {
    const list: Choice[] = [];
    for (const [song, levels] of Object.entries(catalog?.songs ?? {})) {
      const track = byTrack.get(levels[0]!.track);
      if (track)
        list.push({
          song,
          track,
          levels,
          name: track.title.replace(/ \[\d+\]$/, ""),
        });
    }
    return list;
  }, [byTrack, catalog]);
  const requested = params.get("song");
  const initial = initialTrack?.src.slice(9, -3).toLowerCase();
  const item =
    songs.find((s) => s.song === (requested || initial)) ??
    songs.find((s) => s.song === "vanessa001_012") ??
    songs[0];
  if (!item || !catalog) {
    return (
      <main className="sim sim-loading">
        <Link to="/music">← {t("nav.music")}</Link>
        <p>
          {bad || failed || (loaded && catalog)
            ? t("sim.empty")
            : t("sim.load")}
        </p>
      </main>
    );
  }
  const { song, levels, name } = item;
  const trackId = params.has("track")
    ? Number(params.get("track"))
    : !requested
      ? initialTrack?.id
      : undefined;
  const desc = preferred(levels, params.get("diff"), trackId);
  const track = byTrack.get(desc.track)!;
  const invalid =
    !!requested &&
    (requested !== song ||
      (!!params.get("diff") && desc.difficulty !== params.get("diff")));
  function select(song: string, diff: string) {
    dialog.current?.close();
    setParams({ song, diff }, { replace: true, preventScrollReset: true });
  }
  const q = lookup.trim().toLowerCase();
  const matches = songs
    .filter((s) => !specialOnly || s.levels.some((d) => d.special))
    .filter((s) =>
      (s.name + " " + s.track.artist + " " + s.song).toLowerCase().includes(q),
    )
    .sort(
      (a, b) =>
        Number(b.name.toLowerCase() === q) - Number(a.name.toLowerCase() === q),
    );
  return (
    <main className={"sim" + (panel ? " has-panel" : "")}>
      <header className="sim-head">
        <Link to="/music" aria-label={t("nav.music")} title={t("nav.music")}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
        </Link>
        <div>
          <small>CYTUS II　/　AUTO</small>
          <h1>{t("nav.sim")}</h1>
        </div>
        <div className="sim-tools">
          <button
            onClick={() => {
              search("");
              dialog.current?.showModal();
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17V6l11-2v11M9 17a3 3 0 1 1-3-3h3m11 1a3 3 0 1 1-3-3h3" /></svg>
            {t("sim.song")}
          </button>
          <button
            aria-label={t("sim.toggle")}
            aria-pressed={panel}
            onClick={() => show(!panel)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/></svg>
            {t("sim.settings")}
          </button>
        </div>
      </header>
      {(!requested || requested === song) && (
        <div className="sim-song">
          {track.thumb && <img src={track.thumb} alt="" />}
          <div className="sim-id">
            <strong title={name}>{name}</strong>
            <span>{track.artist || song}</span>
          </div>
          <div className="sim-diffs">
            {levels.map((d) => (
              <button
                key={d.key}
                data-diff={d.difficulty}
                className={d.special ? "has-show" : undefined}
                title={d.special ? t("sim.special") : d.difficulty}
                aria-pressed={!invalid && d.key === desc.key}
                onClick={() => select(song, d.difficulty)}
              >
                {d.difficulty} <b>{d.level}</b>
              </button>
            ))}
          </div>
        </div>
      )}
      {invalid ? (
        <p role="alert">{t("sim.missing")}</p>
      ) : !layers ? (
        <p role="status">{t("sim.load")}</p>
      ) : (
        <Session
          key={desc.key}
          desc={desc}
          track={track}
          name={name}
          character={db.characterById.get("character/" + track.pack)?.name}
          layers={layers}
          panel={panel}
          tab={tab}
          choose={choose}
        />
      )}
      <dialog
        className="sim-chooser"
        ref={dialog}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <div>
          <header>
            <strong>
              {t("sim.song")} · {matches.length}
            </strong>
            <button
              aria-pressed={specialOnly}
              onClick={() => filter(!specialOnly)}
            >
              ✦ {t("sim.special")}
            </button>
            <button
              onClick={() => dialog.current?.close()}
              aria-label={t("sim.close")}
            >
              ✕
            </button>
          </header>
          <input
            type="search"
            autoFocus
            value={lookup}
            onChange={(e) => search(e.target.value)}
            placeholder={t("music.find")}
            aria-label={t("music.find")}
          />
          <section>
            {!matches.length && <p>{t("lib.empty")}</p>}
            {matches.map((s) => (
              <button
                key={s.song}
                aria-pressed={s.song === song}
                onClick={() =>
                  select(
                    s.song,
                    preferred(
                      specialOnly
                        ? s.levels.filter((d) => d.special)
                        : s.levels,
                      desc.difficulty,
                    ).difficulty,
                  )
                }
              >
                {s.track.thumb && (
                  <img src={s.track.thumb} loading="lazy" alt="" />
                )}
                <span>
                  <strong>{s.name}</strong>
                  <small>
                    {s.track.artist} · {s.song}
                  </small>
                </span>
                <b>
                  {s.levels.some((d) => d.special) ? "✦ " : ""}
                  {s.levels.length}
                </b>
              </button>
            ))}
          </section>
        </div>
      </dialog>
    </main>
  );
}

type SessionProps = {
  desc: Descriptor;
  track: Track;
  name: string;
  character?: string;
  layers: UiLayers;
  panel: boolean;
  tab: "display" | "debug";
  choose: (tab: "display" | "debug") => void;
};

function Session({
  desc,
  track,
  name,
  character,
  layers,
  panel,
  tab,
  choose,
}: SessionProps) {
  const { t } = useI18n();
  const chaosLabel = t("sim.chaos");
  const { audio, cue, toggle, playing, error } = useContext(MusicContext);
  const { opt, update, resetAll } = useOptions(desc.key);
  const [query] = useSearchParams();
  const meter = useRef<ReturnType<typeof spectrumFor>>(undefined);
  const [score, load] = useState<Score>();
  const film = useStoryFilm(desc);
  const [filmFailed, setFilmFailed] = useState(false);
  const video = filmFailed ? undefined : film.video;
  const hits = useTapSounds(audio, score, opt.offset, layers.sounds);
  const [failed, fail] = useState(false);
  const [time, setTime] = useState(0);
  const [volume, setVolume] = useState(() => audio.current?.volume ?? 1);
  const [poster, setPoster] = useState(true);
  const [fullscreen, expand] = useState(false);
  const [idle, setIdle] = useState(false);
  const quietTimer = useRef<number>(0);
  function reveal() {
    window.clearTimeout(quietTimer.current);
    setIdle(false);
    if (fullscreen && playing)
      quietTimer.current = window.setTimeout(() => setIdle(true), 2200);
  }
  useEffect(() => {
    reveal();
    return () => window.clearTimeout(quietTimer.current);
  }, [fullscreen, playing]);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(opt);
  const invalidate = useRef<(target?: number) => void>(() => {});
  useLayoutEffect(() => {
    latest.current = opt;
    invalidate.current();
  }, [opt]);

  useLayoutEffect(() => {
    const a = audio.current!;
    cue(track);
    const startAt = Number(query.get("at"));
    if (query.has("at") && Number.isFinite(startAt))
      a.currentTime = clamp(startAt, track.seconds);
    setTime(a.currentTime);
    setPoster(a.paused && !a.currentTime);
    const started = () => setPoster(false);
    a.addEventListener("play", started);
    return () => {
      a.removeEventListener("play", started);
      a.defaultPlaybackRate = 1;
      a.playbackRate = 1;
    };
  }, [desc.key]);
  useEffect(() => {
    if (!opt.original) return;
    const a = audio.current!;
    // The meter and its short history belong to this recording.
    const connect = () => {
      if (!meter.current) {
        try {
          meter.current = spectrumFor(a);
        } catch {
          /* Web Audio is optional. */
        }
      }
    };
    if (!a.paused) connect();
    a.addEventListener("play", connect);
    return () => {
      a.removeEventListener("play", connect);
      meter.current?.close();
      meter.current = undefined;
    };
  }, [opt.original, audio, track.id]);
  useLayoutEffect(() => {
    const a = audio.current!;
    a.preservesPitch = true;
    a.defaultPlaybackRate = opt.speed;
    a.playbackRate = opt.speed;
  }, [opt.speed]);
  useEffect(() => {
    const ctrl = new AbortController();
    fetchData(desc.key, ctrl.signal)
      .then((data) => load(compileScore(data)))
      .catch(() => !ctrl.signal.aborted && fail(true));
    return () => ctrl.abort();
  }, [desc.key]);

  // Paused cover preview is explicitly separate from the audio playhead.
  const previewAt = useMemo(() => {
    if (!score) return 0;
    const text = score.show.hints.find(
      (h) => h.dense && h.text.trim().length >= 8,
    );
    if (text && desc.special) return text.at + 0.015;
    const first = score.notes[0]!.at;
    let best = first,
      density = 0;
    for (
      let i = 0;
      i < score.notes.length && score.notes[i]!.at < first + 18;
      i++
    ) {
      const note = score.notes[i]!;
      const total = score.position(note.at + 0.8).hit - i;
      if (total > density && total <= 12) {
        best = note.at;
        density = total;
      }
    }
    return best + 0.04;
  }, [score]);
  useEffect(() => {
    if (!score || !canvas.current) return;
    const c = canvas.current;
    const a = audio.current!;
    const clock = visualClock();
    let surface = resizeStage(c);
    let id: number | undefined;
    let previous = -1;
    let lastUpdate = 0;
    let lastPosition = -1;
    let dirty = true;
    let spectrum: Spectrum | undefined;
    let lastSpectrum = -Infinity;
    function schedule() {
      if (id === undefined) id = requestAnimationFrame(frame);
    }
    function mark() {
      dirty = true;
      schedule();
    }
    function sync() {
      clock.reset();
      mark();
    }
    function resized() {
      surface = resizeStage(c);
      mark();
    }
    function frame(now: number, target?: number) {
      id = undefined;
      const current = target ?? a.currentTime;
      const moving =
        !a.paused &&
        !a.ended &&
        !a.seeking &&
        a.readyState >= a.HAVE_FUTURE_DATA;
      const shown =
        target ??
        (poster ? previewAt : clock.read(now, current, a.playbackRate, moving));
      if (surface && (dirty || previous !== shown)) {
        const o = latest.current;
        if (!moving || target !== undefined || !o.original) {
          spectrum = o.original ? meter.current?.read(shown, false) : undefined;
          lastSpectrum = -Infinity;
        } else if (now - lastSpectrum >= 33) {
          spectrum = meter.current?.read(shown, true);
          lastSpectrum = now;
        }
        drawStage(surface, score!, shown + o.offset / 1000, o, {
          title: name,
          character,
          pack: track.pack,
          chaosLabel,
          difficulty: desc.difficulty,
          level: desc.level,
          duration: Number.isFinite(a.duration) && a.duration > 0 ? a.duration : track.seconds,
          mediaTime: shown,
          cover: !!track.thumb || !!video,
          layers,
          spectrum,
        });
        dirty = false;
        previous = shown;
      }
      if (current !== lastPosition && (now - lastUpdate >= 80 || !moving)) {
        lastPosition = current;
        setTime(current);
        lastUpdate = now;
      }
      if (moving) schedule();
    }
    const events = [
      "playing",
      "pause",
      "waiting",
      "canplay",
      "loadedmetadata",
      "seeking",
      "seeked",
      "ratechange",
      "emptied",
      "ended",
    ];
    for (const event of events) a.addEventListener(event, sync);
    const observer = new ResizeObserver(resized);
    observer.observe(c);
    c.addEventListener("webglcontextrestored", resized);
    window.addEventListener("resize", resized);
    invalidate.current = (target) => {
      if (target === undefined) {
        mark();
        return;
      }
      // Show the sought frame immediately, even with audio metadata pending.
      if (id !== undefined) cancelAnimationFrame(id);
      clock.reset();
      dirty = true;
      frame(performance.now(), target);
    };
    mark();
    return () => {
      if (id !== undefined) cancelAnimationFrame(id);
      invalidate.current = () => {};
      for (const event of events) a.removeEventListener(event, sync);
      observer.disconnect();
      c.removeEventListener("webglcontextrestored", resized);
      window.removeEventListener("resize", resized);
    };
  }, [audio, character, desc.difficulty, desc.level, chaosLabel, layers, name, poster, previewAt, score, track.pack, track.seconds, track.thumb, video]);

  function seek(value: number) {
    const target = clamp(value, track.seconds);
    setPoster(false);
    audio.current!.currentTime = target;
    setTime(target);
    invalidate.current(target);
  }
  function full() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (stage.current?.requestFullscreen)
      void stage.current.requestFullscreen().catch(() => expand(true));
    else expand(!fullscreen);
  }
  useEffect(() => {
    function sync() {
      expand(!!document.fullscreenElement);
    }
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        document.querySelector(".sim dialog[open]") ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        (e.target instanceof HTMLElement &&
          e.target.matches("input,textarea,select,a,button:focus-visible"))
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        toggle();
      }
      if (e.code === "ArrowRight" || e.code === "ArrowLeft") {
        e.preventDefault();
        seek(audio.current!.currentTime + (e.code === "ArrowRight" ? 5 : -5));
      }
      if (e.code === "Escape" && !document.fullscreenElement) expand(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const viewTime = (poster ? previewAt : time) + opt.offset / 1000;
  const pos = score?.position(viewTime, opt.original);
  const scene = score?.show.at(viewTime, opt.soft);
  const cueIndex = scene?.cursor ?? -1;
  const event = score?.show.events[cueIndex];
  let groupStart = cueIndex;
  while (
    groupStart > 0 &&
    score?.show.events[groupStart - 1]?.tick === event?.tick
  )
    groupStart--;
  const group = event ? score!.show.events.slice(groupStart, cueIndex + 1) : [];
  function goCue(i: number) {
    const cue = score?.show.events[i];
    if (cue) {
      audio.current?.pause();
      seek(cue.at - opt.offset / 1000 + 0.0005);
    }
  }
  const data = score?.notes[Math.min(pos?.hit ?? 0, score.notes.length - 1)];
  const histogram = useMemo(() => {
    const bins = Array<number>(180).fill(0);
    for (const n of score?.notes ?? []) {
      const i = clamp(
        Math.floor((n.at / track.seconds) * bins.length),
        bins.length - 1,
      );
      bins[i] = bins[i]! + 1;
    }
    const max = Math.max(1, ...bins);
    return bins.map((b, i) => (
      <rect
        key={i}
        x={i * 4}
        y={32 - (b / max) * 30}
        width="2.6"
        height={2 + (b / max) * 30}
        rx="1"
      />
    ));
  }, [score, track]);
  const timelineMarks = useMemo(() => {
    const x = (seconds: number) => (seconds / track.seconds) * 720;
    return {
      cues: score?.show.sections
        .map(({ time }) => "M" + x(time) + " 1v9")
        .join(" "),
      pages: score?.boundaries.map((time) => "M" + x(time) + " 0v7").join(" "),
    };
  }, [score, track.seconds]);
  const at = clamp(time / track.seconds) * 100;
  const slider = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    unit: string,
    onChange: (v: number) => void,
  ) => (
    <label className="sim-slider">
      <span>
        {label}
        <output>
          {Number(value.toFixed(2))}
          {unit}
        </output>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--ice) " +
            (100 * (value - min)) / (max - min) +
            "%, #2a3c4d 0)",
        }}
        onChange={(e) => onChange(+e.target.value)}
      />
    </label>
  );
  function check(text: ReactNode, value: boolean, onChange: () => void) {
    return (
      <label className="sim-check">
        <input type="checkbox" checked={value} onChange={onChange} />
        {text}
      </label>
    );
  }
  return (
    <div className="sim-layout">
      <div className="sim-main">
        <div
          className={
            "sim-player" +
            (fullscreen ? " is-full" : "") +
            (idle ? " idle" : "")
          }
          ref={stage}
          onPointerMove={fullscreen ? reveal : undefined}
          onPointerDown={fullscreen ? reveal : undefined}
        >
          <div className={"sim-field" + (opt.original ? " sim-performance" : "")}>
            {track.thumb && opt.original && (
              <img
                className="sim-ambient"
                src={track.thumb}
                alt=""
                style={{
                  filter: "blur(" + opt.blur * 0.55 + "cqh) saturate(0.54)",
                  opacity: clamp(opt.light / 150),
                }}
              />
            )}
            {track.thumb && (
              <img
                className="sim-bg"
                src={track.thumb}
                alt=""
                style={{
                  filter: opt.original
                    ? "blur(" + opt.blur * 0.38 + "cqh) saturate(0.45) brightness(1.13)"
                    : "blur(" + opt.blur + "px)",
                  opacity: opt.original
                    ? clamp((opt.light / 45) * layers.tuning.background.gain)
                    : opt.light / 100,
                }}
              />
            )}
            {video && <StoryFilm src={video} audio={audio} preview={poster ? previewAt : undefined}
              light={opt.light} onError={() => setFilmFailed(true)} />}
            <canvas
              ref={canvas}
              aria-label={t("nav.sim") + " " + name}
              onClick={() => score && toggle()}
            />
            {film.captions && <StoryCaptions key={film.captions} src={film.captions} time={poster ? previewAt : time} />}
            {opt.original && score && !error && (
              <button
                type="button"
                className="sim-stage-toggle"
                aria-label={t(playing ? "music.pause" : "music.play")}
                onClick={toggle}
              >
                {playing && layers.art.pauseUrl ? (
                  <span className="sim-pause-art" aria-hidden="true">
                    <img alt="" src={layers.art.pauseUrl} />
                    <img alt="" src={layers.art.pauseUrl} />
                  </span>
                ) : !playing && layers.art.playUrl ? (
                  <img className="sim-play-art" alt="" src={layers.art.playUrl} />
                ) : <span aria-hidden="true">{playing ? "\u2161" : "\u25b6"}</span>}
              </button>
            )}
            {!opt.original && (
              <>
                <div className="sim-hud">
                  <span>
                    <i /> AUTO
                    <b>
                      {desc.difficulty.toUpperCase()} {desc.level}
                    </b>
                  </span>
                  <span>{pos?.bpm.toFixed(1)} BPM</span>
                </div>
                <div className="sim-counter">
                  <b>{pos?.completed ?? 0}</b>COMBO
                </div>
              </>
            )}
            {opt.original && poster && score && (
              <small className="sim-poster">
                {t("sim.previewing")} · {clock(previewAt)}
              </small>
            )}
            {score && !opt.original && (
              <div className="sim-caption">
                <span>
                  {poster
                    ? t("sim.previewing") + " · " + clock(previewAt)
                    : name}
                </span>
                <span>
                  {pos!.page.scan_line_direction > 0 ? "↑" : "↓"}{" "}
                  {t("sim.page")} {pos!.index + 1} /{" "}
                  {score.raw.page_list.length}
                </span>
              </div>
            )}
            {(!score || error) && (
              <p role="status">
                {failed || error ? t("sim.missing") : t("sim.load")}
              </p>
            )}
          </div>
          <div className="sim-transport">
            <div className="sim-timeline">
              <svg
                preserveAspectRatio="none"
                viewBox="0 0 720 34"
                aria-hidden="true"
              >
                <g fill="#344758">{histogram}</g>
                <g
                  fill="#67e8f9"
                  style={{ clipPath: "inset(0 " + (100 - at) + "% 0 0)" }}
                >
                  {histogram}
                </g>
                <path
                  stroke="#eca3ff"
                  strokeWidth="1.5"
                  d={timelineMarks.cues}
                />
                {opt.pages && (
                  <path
                    stroke="#f7cf79"
                    strokeWidth=".6"
                    d={timelineMarks.pages}
                  />
                )}
              </svg>
              <i style={{ left: at + "%" }} />
              <input
                aria-label={t("sim.seek")}
                type="range"
                min="0"
                max={track.seconds}
                step=".001"
                value={clamp(time, track.seconds)}
                onChange={(e) => seek(+e.target.value)}
              />
            </div>
            <div className="sim-actions">
              <button
                aria-label={t("sim.restart")}
                title={t("sim.restart")}
                onClick={() => {
                  seek(0);
                  if (!playing) toggle();
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1 6M4 4v6h6"/></svg>
              </button>
              <button
                className="sim-play"
                disabled={!score}
                onClick={toggle}
                aria-label={t(playing ? "music.pause" : "music.play")}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="currentColor" stroke="none" d={playing ? "M5 4h5v16H5zm9 0h5v16h-5z" : "M6 3l15 9-15 9z"} />
                </svg>
              </button>
              <button
                title={t("sim.jump")}
                aria-label={t("sim.jump")}
                onClick={() =>
                  seek(Math.max(0, (score?.notes[0]?.at ?? 0) - 0.5))
                }
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l10 7-10 7zM19 5v14"/></svg>
              </button>
              <time>
                {clock(time)} <span>/ {clock(track.seconds)}</span>
              </time>
              {opt.original && (
                <span className="sim-bpm">{pos?.bpm.toFixed(1)} BPM</span>
              )}
              <span className="sim-rate">{opt.speed}×</span>
              <input
                type="range"
                aria-label={t("sim.volume")}
                min="0"
                max="1"
                step=".01"
                value={volume}
                onChange={(e) => {
                  audio.current!.volume = +e.target.value;
                  setVolume(+e.target.value);
                }}
              />
              <button
                title={t("sim.full")}
                aria-label={t("sim.full")}
                onClick={full}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={fullscreen ? "M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6" : "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"} />
                </svg>
              </button>
            </div>
          </div>
        </div>
        <div className="sim-rates">
          {slider(t("sim.speed"), opt.speed, 0.25, 2, 0.05, "×", (speed) =>
            update({ speed }),
          )}
          {slider(
            t("sim.preview"),
            opt.preview,
            0.2,
            3,
            0.05,
            " s",
            (preview) => update({ preview }),
          )}
        </div>
      </div>
      {panel && (
        <aside className="sim-panel">
          <div className="sim-tabs">
            {(["display", "debug"] as const).map((k) => (
              <button
                key={k}
                aria-pressed={tab === k}
                onClick={() => choose(k)}
              >
                {t(k === "display" ? "sim.display" : "sim.debug")}
              </button>
            ))}
          </div>
          <section className="sim-show-controls">
            {check(t("sim.original"), opt.original, () =>
              update({ original: !opt.original }),
            )}
            {check(t("sim.soft"), opt.soft, () => update({ soft: !opt.soft }))}
            {!!score?.show.sections.length && (
              <>
                <select
                  aria-label={t("sim.sections")}
                  value=""
                  onChange={(e) => {
                    if (e.target.value)
                      seek(+e.target.value - opt.offset / 1000 + 0.012);
                  }}
                >
                  <option value="">
                    {t("sim.sections")} · {score.show.sections.length}
                  </option>
                  {score.show.sections.map((s, i) => (
                    <option key={i} value={s.time}>
                      {clock(s.time)}　{s.label}
                    </option>
                  ))}
                </select>
              </>
            )}
          </section>
          {tab === "display" ? (
            <>
              <fieldset>
                <legend>{t("sim.notes")}</legend>
                {slider(t("sim.size"), opt.size, 50, 200, 5, "%", (size) =>
                  update({ size }),
                )}
                {slider(t("sim.alpha"), opt.alpha, 10, 100, 5, "%", (alpha) =>
                  update({ alpha }),
                )}
              </fieldset>
              <fieldset>
                <legend>{t("sim.line")}</legend>
                <label className="sim-color">
                  {t("sim.color")}
                  <input
                    type="color"
                    value={opt.color}
                    onChange={(e) => update({ color: e.target.value })}
                  />
                </label>
                {slider(t("sim.width"), opt.width, 1, 10, 0.5, " px", (width) =>
                  update({ width }),
                )}
                {slider(t("sim.glow"), opt.glow, 0, 100, 5, "%", (glow) =>
                  update({ glow }),
                )}
              </fieldset>
              <fieldset>
                <legend>{t("sim.bg")}</legend>
                {slider(t("sim.glow"), opt.light, 0, 100, 5, "%", (light) =>
                  update({ light }),
                )}
                {slider(t("sim.blur"), opt.blur, 0, 18, 1, " px", (blur) =>
                  update({ blur }),
                )}
                {check(t("sim.fx"), opt.effects, () =>
                  update({ effects: !opt.effects }),
                )}
                {slider(
                  t("sim.strength"),
                  opt.strength,
                  0,
                  100,
                  5,
                  "%",
                  (strength) => update({ strength }),
                )}
              </fieldset>
              {slider(
                t("sim.offset"),
                opt.offset,
                -500,
                500,
                5,
                " ms",
                (offset) => update({ offset }),
              )}
            </>
          ) : (
            <>
              <section className="sim-hits" data-on={hits.enabled}>
                <label>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 10v4m5-9v14m5-17v20m5-15v10m5-7v4"/></svg>
                  {t("sim.hits")}
                  <input type="checkbox" role="switch" checked={hits.enabled}
                    disabled={!layers.sounds.length} onChange={hits.toggle} />
                </label>
                {layers.sounds.length ? (
                  <div className="sim-samples">
                    <select aria-label={t("sim.sound")} value={hits.sample}
                      onChange={e => hits.select(Number(e.target.value))}>
                      {layers.sounds.map(sound => (
                        <option key={sound.id} value={sound.id}>
                          {sound.name === "Default" ? t("sim.standard") : sound.name}
                        </option>
                      ))}
                    </select>
                    <button disabled={!hits.enabled || !hits.ready} onClick={hits.audition}>
                      {t("sim.audition")}
                    </button>
                  </div>
                ) : <small>{t("sim.noSounds")}</small>}
                {hits.enabled && slider(t("sim.hitVolume"), hits.volume, 0, 100, 1, "%", hits.setVolume)}
                {hits.failed && <small role="alert">{t("sim.soundError")}</small>}
              </section>
              <fieldset className="sim-page-tools">
                <legend>
                  {t("sim.page")} {pos ? pos.index + 1 : 0} ·{" "}
                  {Math.floor(pos?.tick ?? 0)} TICKS
                </legend>
                {check(t("sim.ids"), opt.ids, () => update({ ids: !opt.ids }))}
                {check(t("sim.pages"), opt.pages, () =>
                  update({ pages: !opt.pages }),
                )}
              </fieldset>
              <fieldset>
                <legend>
                  {t("sim.events")} · {cueIndex + 1} /{" "}
                  {score?.show.events.length ?? 0}
                </legend>
                <div className="sim-events">
                  <button
                    disabled={groupStart <= 0}
                    title={t("sim.prev")}
                    aria-label={t("sim.prev")}
                    onClick={() => goCue(groupStart - 1)}
                  >
                    ‹
                  </button>
                  <output>
                    {event ? clock(event.at) + " · " + event.tick : "—"}
                  </output>
                  <button
                    disabled={!score?.show.events[cueIndex + 1]}
                    title={t("sim.next")}
                    aria-label={t("sim.next")}
                    onClick={() => goCue(cueIndex + 1)}
                  >
                    ›
                  </button>
                </div>
                {group.map((e, i) => (
                  <code key={i} className="sim-args" title={e.args}>
                    {names[e.type]}　{e.args || "∗"}
                  </code>
                ))}
                <div className="sim-layers">
                  {targets.map((k, i) => (
                    <span key={k} data-active={!!scene?.layers[k].alpha}>
                      {i} {k}
                    </span>
                  ))}
                </div>
                <code>
                  Y = {pos?.y.toFixed(3)} · [
                  {(pos?.page.PositionFunction?.Arguments ?? [1, 0])
                    .map((v) => +v.toFixed(3))
                    .join(", ")}
                  ]
                </code>
              </fieldset>
              <fieldset>
                <legend>{t("sim.filter")}</legend>
                <div className="sim-types">
                  {noteKinds.map((label, k) => (
                    <div key={label}>
                      {check(label, !opt.hidden.includes(k), () =>
                        update({
                          hidden: opt.hidden.includes(k)
                            ? opt.hidden.filter((i) => i !== k)
                            : [...opt.hidden, k],
                        }),
                      )}
                    </div>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend>
                  {t("sim.raw")} · {score?.notes.length} {t("sim.notes")}
                </legend>
                <a
                  download={desc.key + ".json"}
                  href={dataRoot + desc.key + ".json"}
                >
                  ↓ {desc.key}.json
                </a>
                <pre>{JSON.stringify(data, null, 2)}</pre>
              </fieldset>
            </>
          )}
          <footer>
            <button onClick={() => { update(playback); if (hits.enabled) hits.toggle(); }}>{t("sim.reset")}</button>
            <button
              onClick={() => {
                if (window.confirm(t("sim.confirm"))) { resetAll(); if (hits.enabled) hits.toggle(); }
              }}
            >
              {t("sim.all")}
            </button>
          </footer>
        </aside>
      )}
    </div>
  );
}
