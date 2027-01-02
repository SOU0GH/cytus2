import { useEffect, useRef, useState, type RefObject } from "react";
import { useLanguage } from "../data/language";
import { loadMediaManifest, mediaUrl } from "../data/media";
import { parseVtt, type SubtitleCue } from "../data/subtitles";
import type { Descriptor } from "./score";

export function useStoryFilm(desc: Descriptor) {
  const { lang } = useLanguage();
  const [film, setFilm] = useState<{ video?: string; captions?: string }>({});
  useEffect(() => {
    if (desc.difficulty !== "Boss" && desc.difficulty !== "Story") return;
    let active = true;
    void loadMediaManifest().then(manifest => {
      if (!active) return;
      const song = desc.key.replace(/_0$/, "");
      // Only the two FinalBossStage recordings share a movie. Never
      // borrow captions from the other recording or a nearby cutscene.
      const clip = song.replace(/^finalbossstage_[12]$/, "finalbossstage");
      const video = manifest.movies?.["video_endplay_" + clip];
      const group = Object.keys(manifest.subtitles ?? {}).find(k => k.toLowerCase() === song);
      const tracks = group ? manifest.subtitles?.[group] : undefined;
      const subs = tracks?.[lang] ?? tracks?.["zh-Hans"] ?? tracks?.en;
      setFilm({ video: video && mediaUrl(video.file), captions: subs && mediaUrl(subs.file) });
    }).catch(() => {});
    return () => { active = false; };
  }, [desc.key, desc.difficulty, lang]);
  return film;
}

export function StoryFilm({ src, audio, preview, light, onError }: {
  src: string;
  audio: RefObject<HTMLAudioElement | null>;
  preview?: number;
  light: number;
  onError: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const a = audio.current, video = ref.current;
    if (!a || !video) return;
    function sync() {
      if (!a || !video || video.readyState < 1) return;
      const at = preview ?? a.currentTime;
      const running = preview === undefined && !a.paused && !a.ended && !a.seeking
        && a.readyState >= 3 && at < video.duration;
      if (!running) video.pause();
      video.playbackRate = a.playbackRate;
      const target = Math.min(at, video.duration);
      if (Math.abs(target - video.currentTime) > (running ? 0.12 : 0.01))
        video.currentTime = target;
      if (running && video.paused) void video.play().catch(() => {});
    }
    const events = ["playing", "pause", "waiting", "seeking", "seeked", "ratechange", "timeupdate", "ended"];
    for (const event of events) a.addEventListener(event, sync);
    video.addEventListener("loadedmetadata", sync);
    sync();
    return () => {
      video.pause();
      video.removeEventListener("loadedmetadata", sync);
      for (const event of events) a.removeEventListener(event, sync);
    };
  }, [src, audio, preview]);
  return <video className="sim-film" ref={ref} src={src} muted playsInline aria-hidden="true"
    style={{ opacity: Math.min(1, light / 60) }} onError={onError} />;
}

export function StoryCaptions({ src, time }: { src: string; time: number }) {
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(src, { signal: controller.signal }).then(r => r.ok ? r.text() : "")
      .then(text => setCues(parseVtt(text))).catch(() => {});
    return () => controller.abort();
  }, [src]);
  const text = cues.filter(c => time >= c.start && time < c.end).map(c => c.text).join("\n");
  return text ? <div className="sim-film-sub">{text}</div> : null;
}
