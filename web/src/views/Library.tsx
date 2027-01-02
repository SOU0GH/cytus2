import { ArchiveArt } from "../components/ArchiveArt";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useI18n } from "../data/i18n";
import "./library.css";

type Item = {
  id: number;
  path: string;
  storage?: string;
  src: string;
  ext: string;
  size: number;
  thumb: string;
};
const video = (item: Item) => item.ext === "mp4" || item.ext === "webm";

function LibraryThumb({ item }: { item: Item }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      element.src = "/library-data/file/" + item.id;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [item.id]);
  if (!video(item)) return <img loading="lazy" src={item.thumb} alt="" />;
  return <video ref={ref} muted playsInline preload="metadata" aria-hidden="true"
    onLoadedMetadata={({ currentTarget: el }) => {
      el.currentTime = Math.min(0.8, el.duration / 2) || 0;
    }} />;
}

const bytes = (n: number) => {
  const k = Math.min(3, Math.floor(Math.log10(Math.max(1, n)) / 3));
  return (
    (n / 1000 ** k).toFixed(k === 0 ? 0 : k === 3 ? 2 : 1) +
    " " +
    ["B", "KB", "MB", "GB"][k]
  );
};
const file = (f: Item) => f.path.split("/").pop()!;
const folder = (f: Item) => f.path.split("/").slice(1, -1).join("/");
const pageSize = 36;
const artwork: Record<string, RegExp> = {
  "01": /paff001_00[123]|ivy001_00[123]|neko001_00[123]/i,
  "02": /ivy001_00[123]|vanessa001_00[123]|xenon001_00[123]/i,
  "03": /aesir001.*512|ivy001.*512|neko001.*512/i,
  "04": /Ending|entrance|Purple/i,
  "12": /sharedassets11\/05_00/i,
};
const visual = ["01", "02", "03", "04", "06", "12"];
const glyphs: Record<string, string> = {
  "05": "WAV",
  "07": "{ }",
  "08": "XML",
  "09": "BIN",
  "10": "Aa",
  "11": "OBJ",
  "13": "ZIP",
};
function Preview({
  item,
  move,
  close,
}: {
  item: Item;
  move: (n: number) => void;
  close: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  const [text, setText] = useState("");
  const url = "/library-data/file/" + item.id;
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    setText("");
    setCopied(false);
    if (["txt", "json", "obj", "config"].includes(item.ext)) {
      fetch(url, { signal: ctrl.signal, headers: { Range: "bytes=0-65535" } })
        .then((r) => r.text())
        .then((s) => {
          if (!ctrl.signal.aborted) setText(s + (item.size > 65536 ? "…" : ""));
        })
        .catch(() => {});
    }
    return () => ctrl.abort();
  }, [url, item]);
  const audio = ["flac", "wav"].includes(item.ext);
  return (
    <dialog
      ref={ref}
      className="lb-dialog"
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLMediaElement) return;
        if (e.key === "ArrowLeft") move(-1);
        if (e.key === "ArrowRight") move(1);
      }}
    >
      <section>
        <header>
          <strong>{file(item)}</strong>
          <button aria-label={t("lib.close")} onClick={close}>
            ×
          </button>
        </header>
        <div className="lb-stage" key={url}>
          {audio ? (
            <>
              {item.thumb && <img src={item.thumb} alt="" />}
              <audio controls autoPlay src={url} />
            </>
          ) : ["mp4", "webm"].includes(item.ext) ? (
            <video controls playsInline autoPlay src={url} />
          ) : ["png", "gif"].includes(item.ext) ? (
            <img src={url} alt={file(item)} />
          ) : text ? (
            <pre>{text}</pre>
          ) : (
            <span>{t("lib.unavailable")}</span>
          )}
        </div>
        <p>{item.storage ?? item.path}</p>
        <small>
          {item.src} · {bytes(item.size)}
        </small>
        <footer>
          <button onClick={() => move(-1)} aria-label={t("lib.before")}>
            ←
          </button>
          <button onClick={() => move(1)} aria-label={t("lib.after")}>
            →
          </button>
          <button
            onClick={() =>
              navigator.clipboard
                .writeText(item.storage ?? item.path)
                .then(() => setCopied(true))
            }
          >
            {t(copied ? "lib.copied" : "lib.copy")}
          </button>
          <a download={file(item)} href={"/library-data/download/" + item.id}>
            {t("lib.download")} ↓
          </a>
        </footer>
      </section>
    </dialog>
  );
}

export function Library() {
  const { t, formatNumber: num } = useI18n();
  const [items, set] = useState<Item[]>([]);
  const [error, fail] = useState(false);
  const [loaded, ready] = useState(false);
  const [params, update] = useSearchParams();
  const [active, select] = useState<number | null>(null);
  useEffect(() => {
    const c = new AbortController();
    fetch("/library-data/index", { signal: c.signal })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((files) => {
        set(files);
        ready(true);
      })
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    return () => c.abort();
  }, []);
  const groups = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const f of items) {
      const key = f.path.split("/")[0]!;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(f);
    }
    return [...map].map(([key, list]) => {
      const id = key.slice(0, 2);
      const pics = list.filter((f) => f.thumb || video(f));
      const art = pics.filter((f) => artwork[id]?.test(file(f)));
      return {
        id,
        name: key.slice(3),
        list,
        art: (art.length >= 3 ? art : pics).slice(0, 3),
      };
    });
  }, [items]);
  const group = groups.find((g) => g.id === params.get("c"));
  const q = params.get("q") || "",
    sub = params.get("sub") || "",
    ext = params.get("ext") || "";
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = search.current;
    if (input && input !== document.activeElement) input.value = q;
  }, [q]);
  const all = group?.list || items;
  const home = !group && !q && !ext;
  const found = useMemo(() => {
    const parts = q.trim().toLowerCase().split(/\s+/);
    const res = all.filter(
      (f) =>
        (!ext || f.ext === ext) &&
        (!sub || folder(f) === sub) &&
        parts.every((p) => (f.path + " " + f.src).toLowerCase().includes(p)),
    );
    if (params.has("large")) res.sort((a, b) => b.size - a.size);
    else res.sort((a, b) => file(a).localeCompare(file(b)));
    return res;
  }, [params, all, q, ext, sub]);
  const total = Math.max(1, Math.ceil(found.length / pageSize));
  const page = Math.min(
    total,
    Math.max(1, Math.floor(Number(params.get("p")) || 1)),
  );
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "p") next.delete("p");
    update(next, { replace: key === "q", preventScrollReset: true });
  }
  const folders = group
    ? [...new Set(all.map(folder).filter(Boolean))].sort()
    : [];
  const formats = [...new Set(all.map((f) => f.ext).filter(Boolean))].sort();
  const stepper = (
    <div className="lb-step">
      <button
        disabled={page <= 1}
        aria-label={t("lib.prev")}
        onClick={() => change("p", String(page - 1))}
      >
        ←
      </button>
      <span>
        {page} / {total}
      </span>
      <button
        disabled={page >= total}
        aria-label={t("lib.next")}
        onClick={() => change("p", String(page + 1))}
      >
        →
      </button>
    </div>
  );
  return (
    <main className="lb">
      <div className="lb-top">
        <ArchiveArt actor="robo001" cover="ivy001_003" />
        <div>
          <small>CYTUS II　/　LOCAL ARCHIVE</small>
          <h1>
            {home ? (
              t("nav.library")
            ) : (
              <>
                <Link to="/library">{t("nav.library")}</Link> /{" "}
                {group?.name || t("nav.search")}
              </>
            )}
          </h1>
        </div>
        {(home || group?.id === "01") && (
          <Link style={{ color: "var(--accent)" }} to="/music">
            ♫　{t("nav.music")} ↗
          </Link>
        )}
        <div>
          {home && num(groups.length) + " " + t("lib.groups") + "　·　"}
          {num(found.length)} {t("lib.files")}　·　
          {bytes(found.reduce((a, b) => a + b.size, 0))}
        </div>
      </div>
      <div className="lb-bar">
        <input
          type="search"
          placeholder={t("lib.search")}
          ref={search}
          defaultValue={q}
          onChange={(e) => change("q", e.target.value)}
        />
        {folders.length > 0 && (
          <select
            aria-label={t("lib.folders")}
            value={sub}
            onChange={(e) => change("sub", e.target.value)}
          >
            <option value="">{t("lib.folders")}</option>
            {folders.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        )}
        <select
          aria-label={t("lib.formats")}
          value={ext}
          onChange={(e) => change("ext", e.target.value)}
        >
          <option value="">{t("lib.formats")}</option>
          {formats.map((x) => (
            <option key={x} value={x}>
              {x.toUpperCase()}
            </option>
          ))}
        </select>
        {!home && (
          <select
            value={params.get("large") || ""}
            onChange={(e) => change("large", e.target.value)}
          >
            <option value="">{t("lib.name")}</option>
            <option value="1">{t("lib.size")}</option>
          </select>
        )}
      </div>
      {error ? (
        t("lib.error")
      ) : !loaded ? (
        t("app.loading")
      ) : !items.length ? (
        t("lib.setup")
      ) : home ? (
        <>
          {[true, false].map((hero) => (
            <div key={String(hero)} className={hero ? "lb-grid" : "lb-list"}>
              {groups
                .filter((g) => visual.includes(g.id) === hero)
                .map((g) => (
                  <Link key={g.id} to={"?c=" + g.id} className="lb-card">
                    {hero ? (
                      <div className="lb-art">
                        {g.art.map((f) => (
                          <LibraryThumb key={f.id} item={f} />
                        ))}
                      </div>
                    ) : (
                      <b>{glyphs[g.id] || g.id}</b>
                    )}
                    <div>
                      <strong>{g.name}</strong>
                      <small>
                        {num(g.list.length)} {t("lib.files")}　·　
                        {bytes(g.list.reduce((a, f) => a + f.size, 0))}
                      </small>
                    </div>
                    <span>↗</span>
                  </Link>
                ))}
            </div>
          ))}
        </>
      ) : (
        <>
          <nav className="lb-tabs">
            <Link to="/library">{t("lib.groups")}</Link>
            {groups.map((g) => (
              <Link
                className={g === group ? "selected" : ""}
                to={"?c=" + g.id}
                key={g.id}
              >
                {g.name}
              </Link>
            ))}
          </nav>
          {total > 1 && stepper}
          {!found.length && <p>{t("lib.empty")}</p>}
          <div className="lb-files">
            {found.slice((page - 1) * pageSize, page * pageSize).map((f, j) => (
              <button
                key={f.id}
                title={f.path}
                onClick={() => select((page - 1) * pageSize + j)}
              >
                <div className="lb-pic">
                  {f.thumb || video(f) ? (
                    <LibraryThumb item={f} />
                  ) : (
                    <b>{f.ext.toUpperCase() || "BIN"}</b>
                  )}
                </div>
                <strong>{file(f)}</strong>
                <small>
                  {f.ext.toUpperCase()}　{bytes(f.size)}
                </small>
              </button>
            ))}
          </div>
          {total > 1 && stepper}
        </>
      )}
      {active !== null && found[active] && (
        <Preview
          item={found[active]}
          close={() => select(null)}
          move={(n) => select((active + n + found.length) % found.length)}
        />
      )}
    </main>
  );
}
