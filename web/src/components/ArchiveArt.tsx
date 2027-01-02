import { MediaImage } from "./Media";

/** Decorative layers use the same local manifest as the character and music views. */
export function ArchiveArt({ actor, cover }: { actor: string; cover: string }) {
  return (
    <div className="archive-art" aria-hidden="true" data-actor={actor}>
      <MediaImage kind="cover" id={cover} alt="" className="archive-scene" />
      <span className="archive-orbit" />
      <MediaImage kind="illustration" id={actor} alt="" className="archive-actor" />
    </div>
  );
}
