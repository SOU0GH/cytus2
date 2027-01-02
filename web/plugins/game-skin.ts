// Resolve both the legacy <name>_<hash>_WxH exports and current bundle/path-ID names.
// CSS contains only our own identifiers and numeric file URLs, never local paths.
const graphics = {
  wordmark: "CytusII_white",
  grid: "os-bg-texture",
  orbit: "radar_inner_part_ring",
  trim: "header-line",
  band: "line_title",
  clock: "Time icon",
  profiles: "icon_file_messenger",
  journal: "Os_icon_Log",
  mail: "Os_icon_Mail",
  backup: "icon_file_gallery",
  story: "icon_file_booklet",
  branch: "Os_icon_Difference-R2",
  shop: "mission_icon_normal",
  library: "Os_icon_Image",
  music: "Os_icon_Audio",
  simulator: "chart_icon",
  extras: "icon_extra",
  search: "search-icon",
  im: "btn_im",
  os: "btn_os",
};

export function gameSkin(files: readonly { path: string }[]): string {
  const ids = new Map<string, number>();
  files.forEach(({ path }, index) => {
    if (!/^(03 |10 )/.test(path)) return;
    const name = path.split(/[\\/]/).pop()!.replace(/\.(?:png|ttf|otf)$/i, "");
    const key = name.replace(/_(?:[\da-f]{8}|sharedas)(?:_\d+x\d+(?:_\d+)?)?$/i, "")
      .replace(/_[^_]+_-?\d+$/, "");
    if (!ids.has(key)) ids.set(key, index);
  });
  const declarations = Object.entries(graphics).flatMap(([token, name]) =>
    ids.has(name) ? [`--art-${token}:url("/library-data/file/${ids.get(name)}")`] : [],
  );
  const fonts = Object.entries({ Electrolize: "Electrolize-Regular", Rajdhani: "Rajdhani-SemiBold" })
    .flatMap(([family, name]) => ids.has(name)
      ? [`@font-face{font-family:${family};src:url("/library-data/file/${ids.get(name)}");font-display:swap}`]
      : []);
  return [`:root{${declarations.join(";")}}`, ...fonts,
    ids.has(graphics.wordmark) ? ".brand .brand-name{font-size:0;background:var(--art-wordmark) center / contain no-repeat}" : "",
  ].join("\n");
}
