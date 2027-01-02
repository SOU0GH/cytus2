import { ArchiveArt } from "../components/ArchiveArt";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useLocation } from "react-router-dom";
import { useI18n } from "../data/i18n";
import { loadCatalog } from "../simulator/score";
import "./music.css";

export type Track = {
  id: number;
  path: string;
  src: string;
  title: string;
  artist: string;
  pack: string;
  seconds: number;
  extra: boolean;
  thumb: string;
};
type State = {
  tracks: Track[];
  queue: Track[];
  current?: Track;
  playing: boolean;
  failed: boolean;
  loaded: boolean;
  start: (list: Track[], index: number, mix?: boolean) => void;
  toggle: () => void;
  audio: React.RefObject<HTMLAudioElement | null>;
  cue: (track: Track) => void;
  error: boolean;
};
export const MusicContext = createContext<State>(null!);
function cover(f: Track) {
  return f.thumb ? (
    <img loading="lazy" src={f.thumb} alt="" />
  ) : (
    <span className="mu-note">♫</span>
  );
}
function shuffled(list: Track[]) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
export function Player({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const simulator = useLocation().pathname === "/simulator";
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loaded, ready] = useState(false);
  const [failed, fail] = useState(false);
  const [queue, setQueue] = useState<Track[]>([]);
  const [pos, setPos] = useState(0);
  const [playing, play] = useState(false);
  const [repeat, loop] = useState(false);
  const [error, setError] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const current = queue[pos];
  useEffect(() => {
    const c = new AbortController();
    fetch("/library-data/music", { signal: c.signal })
      .then((r) => r.json())
      .then((a: Track[]) => {
        if (!Array.isArray(a)) throw Error();
        ready(true);
        setTracks(a.sort((x, y) => x.src.localeCompare(y.src)));
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    function quiet(e: Event) {
      if (e.target instanceof HTMLVideoElement && e.target.muted && e.target.classList.contains('sim-film')) return;
      if (e.target instanceof HTMLMediaElement && e.target !== audio.current)
        audio.current?.pause();
    }
    document.addEventListener("play", quiet, true);
    return () => {
      c.abort();
      document.removeEventListener("play", quiet, true);
    };
  }, []);
  function resume() {
    const a = audio.current!;
    setError(false);
    a.play().catch((e) => {
      if (e.name !== "AbortError") setError(true);
    });
  }
  function start(list: Track[], index: number, mix = false) {
    if (!list.length) return;
    const next = mix ? shuffled(list) : list;
    setQueue(next);
    setPos(index);
    audio.current!.src = "/library-data/file/" + next[index]!.id;
    resume();
  }
  function skip(n: number) {
    start(queue, (pos + n + queue.length) % queue.length);
  }
  function cue(track: Track) {
    const a = audio.current!;
    if (current?.id === track.id && !a.error) return;
    const resumeAfter = !a.paused;
    setError(false);
    setQueue([track]);
    setPos(0);
    a.src = "/library-data/file/" + track.id;
    if (resumeAfter) resume();
  }
  function toggle() {
    if (audio.current!.paused) resume();
    else audio.current!.pause();
  }
  return (
    <MusicContext.Provider
      value={{
        tracks,
        queue,
        current,
        playing,
        failed,
        loaded,
        start,
        toggle,
        audio,
        cue,
        error,
      }}
    >
      {children}
      <div className="mu-dock" hidden={!current || simulator}>
        {current && (
          <Link to="/music" className="mu-name">
            {cover(current)}
            <span>
              <strong>{current.title}</strong>
              <small>
                {error ? t("music.fail") : current.artist || current.pack}
              </small>
            </span>
          </Link>
        )}
        <div className="mu-actions">
          <button onClick={() => skip(-1)} aria-label={t("lib.before")}>
            ◀Ⅰ
          </button>
          <button onClick={() => skip(1)} aria-label={t("lib.after")}>
            Ⅰ▶
          </button>
          <button
            aria-pressed={repeat}
            title={t("music.repeat")}
            aria-label={t("music.repeat")}
            onClick={() => loop(!repeat)}
          >
            ↻ 1
          </button>
        </div>
        <audio
          ref={audio}
          controls
          loop={!simulator && repeat}
          onPlay={() => play(true)}
          onPause={() => play(false)}
          onEnded={() => {
            if (!simulator) skip(1);
          }}
          onError={() => setError(true)}
        />
        <button
          aria-label={t("lib.close")}
          onClick={() => {
            const a = audio.current!;
            a.pause();
            a.removeAttribute("src");
            a.load();
            setQueue([]);
          }}
        >
          ×
        </button>
      </div>
    </MusicContext.Provider>
  );
}
export function SongPlay({ code }: { code: string }) {
  const state = useContext(MusicContext);
  const { t } = useI18n();
  const list = state?.tracks.filter(
    (f) => f.src.toLowerCase() === "songdata_" + code.toLowerCase() + ".ab",
  );
  return list?.length ? (
    <button className="mu-play" onClick={() => state.start(list, 0)}>
      ▶ {t("music.play")}
    </button>
  ) : null;
}
const time = (n: number) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
export function Music() {
  const { tracks, queue, current, playing, failed, loaded, start, toggle } =
    useContext(MusicContext);
  const { t } = useI18n();
  const [filter, choose] = useState("all");
  const [q, search] = useState("");
  const [pack, select] = useState("");
  const [favorites, save] = useState<string[]>([]);
  const [chartSongs, setChartSongs] = useState(new Map<number, string>());
  useEffect(() => {
    loadCatalog()
      .then((index) => {
        const pairs = new Map<number, string>();
        for (const [song, levels] of Object.entries(index.songs)) {
          for (const level of levels) pairs.set(level.track, song);
        }
        setChartSongs(pairs);
      })
      .catch(() => {
        /* The music library also works without charts. */
      });
  }, []);
  useEffect(() => {
    if (!tracks.length) return;
    try {
      const stored: unknown = JSON.parse(
        localStorage.getItem("cy-fav") || "[]",
      );
      if (Array.isArray(stored)) {
        const items = stored
          .map((x) =>
            typeof x === "number" ? tracks.find((f) => f.id === x)?.path : x,
          )
          .filter((x) => typeof x === "string");
        save(items);
        if (stored.some((x) => typeof x === "number"))
          localStorage.setItem("cy-fav", JSON.stringify(items));
      }
    } catch {
      /* Local storage is optional. */
    }
  }, [tracks]);
  const packs = useMemo(
    () => Array.from(new Set(tracks.map((f) => f.pack))).sort(),
    [tracks],
  );
  const tabs = [
    ["all", t("music.all"), tracks],
    ["extra", "AssetBundles", tracks.filter((f) => f.extra)],
    [
      "fav",
      "♥ " + t("music.fav"),
      tracks.filter((f) => favorites.includes(f.path)),
    ],
    ["queue", t("music.queue"), queue],
  ] as const;
  const source = tabs.find((a) => a[0] === filter)![2];
  const list = source.filter(
    (f) =>
      (!pack || pack === f.pack) &&
      (f.title + " " + f.artist + " " + f.src)
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  function star(id: string) {
    const next = favorites.includes(id)
      ? favorites.filter((x) => x !== id)
      : [...favorites, id];
    save(next);
    try {
      localStorage.setItem("cy-fav", JSON.stringify(next));
    } catch {
      /* Session only. */
    }
  }
  return (
    <main className="mu">
      <header>
        <ArchiveArt actor="neko001" cover="neko001_008" />
        <small>CYTUS II　/　SOUND ARCHIVE</small>
        <h1>{t("nav.music")}</h1>
        <div className="mu-tabs">
          {tabs.map(([id, label, a]) => (
            <button
              key={id}
              aria-pressed={filter === id}
              onClick={() => {
                choose(id);
                select("");
                search("");
              }}
            >
              {label} · {a.length}
            </button>
          ))}
        </div>
      </header>
      <div className="mu-tools">
        <input
          type="search"
          placeholder={t("music.find")}
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label={t("music.all")}
          value={pack}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">{t("music.all")}</option>
          {packs.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <button
          disabled={!list.length}
          className="mu-play"
          onClick={() => start(list, 0)}
        >
          ▶ {t("music.play")} · {list.length}
        </button>
        <button disabled={!list.length} onClick={() => start(list, 0, true)}>
          ⇄ {t("music.mix")}
        </button>
      </div>
      {!list.length && (
        <p>
          {t(
            failed
              ? "lib.error"
              : !loaded
                ? "app.loading"
                : !tracks.length
                  ? "lib.setup"
                  : "lib.empty",
          )}
        </p>
      )}
      {list.map((f, i) => {
        const active = current?.id === f.id;
        return (
          <div key={f.id} className={"mu-row" + (active ? " active" : "")}>
            <button
              className="mu-name"
              aria-label={
                t(active && playing ? "music.pause" : "music.play") +
                " " +
                f.title
              }
              title={f.title + " / " + f.src}
              onClick={() => (active ? toggle() : start(list, i))}
            >
              <b>{active && playing ? "Ⅱ" : "▶"}</b>
              {cover(f)}
              <span>
                <strong>{f.title}</strong>
                <small>{f.artist || f.pack}</small>
              </span>
            </button>
            <small>{f.pack}</small>
            <time>{time(f.seconds)}</time>
            {chartSongs.has(f.id) ? (
              <Link
                className="mu-score"
                title={t("nav.sim")}
                aria-label={t("nav.sim") + " " + f.title}
                to={
                  "/simulator?song=" +
                  encodeURIComponent(chartSongs.get(f.id)!) +
                  "&track=" +
                  f.id
                }
              >
                {t("sim.score")}
              </Link>
            ) : (
              <span />
            )}
            <button
              aria-label={t("music.fav") + " " + f.title}
              aria-pressed={favorites.includes(f.path)}
              onClick={() => star(f.path)}
            >
              {favorites.includes(f.path) ? "♥" : "♡"}
            </button>
            <a
              href={"/library-data/download/" + f.id}
              download
              title={t("lib.download")}
            >
              ↓
            </a>
          </div>
        );
      })}
    </main>
  );
}
