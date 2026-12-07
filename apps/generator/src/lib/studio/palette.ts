/** Preview colours for the material keys that plans carry. They do not affect the exported files. */
export interface Palette {
  id: string;
  /** Keyed by a piece's `material`; plates use their layer name ("back", "frame"). */
  materials: Record<string, string>;
  /** Engraving on the back plate, and on everything else. */
  engraveOnBack: string;
  engrave: string;
}

export const PALETTES: readonly Palette[] = [
  {
    // Wood dyes on plain stock: a red rim, a green course, bare wood for the fairway, yellow sand, blue water.
    id: "dyed",
    materials: { back: "#6b4a2e", frame: "#e6cfa3", rim: "#9e2a2b", rough: "#3f7a3c", water: "#3f7fc4", sand: "#e3b93f", green: "#4f9447", tee: "#9e2a2b", lettering: "#ecd9b4" },
    engraveOnBack: "#2b1a10",
    engrave: "#4a2f1b",
  },
  {
    id: "painted",
    materials: { back: "#2f5d3a", frame: "#86b866", water: "#5aa0d6", sand: "#f1dfae", green: "#bfe391", tee: "#eef6dd", rough: "#2f5d3a", rim: "#274a2f", lettering: "#eef6dd" },
    engraveOnBack: "#c6b88c",
    engrave: "#2c4a25",
  },
  {
    id: "wood",
    materials: { back: "#7a5536", frame: "#e6cfa3", water: "#5f7f95", sand: "#f7ecd4", green: "#c98f5a", tee: "#f7ecd4", rough: "#7a5536", rim: "#5a3d24", lettering: "#f7ecd4" },
    engraveOnBack: "#3d2716",
    engrave: "#5a3d24",
  },
  {
    id: "winter",
    materials: { back: "#27445c", frame: "#f3f5f4", water: "#8cc3e6", sand: "#d9c69a", green: "#b23a34", tee: "#d9c69a", rough: "#27445c", rim: "#b23a34", lettering: "#f3f5f4" },
    engraveOnBack: "#a9c4d6",
    engrave: "#27445c",
  },
];

export const FALLBACK_COLOUR = "#999999";

/** The wall a laser leaves where it cuts: charred, a very dark brown rather than black, whatever the face is dyed or painted. */
export const BURNT_EDGE_COLOUR = "#2a1a11";

/**
 * The colour engraving shows in on a piece. The back plate, the rough and the rim
 * are the dark materials of every palette, whichever plate wears them.
 */
export function inkFor(palette: Palette, piece: { material: string }): string {
  return piece.material === "back" || piece.material === "rough" || piece.material === "rim" ? palette.engraveOnBack : palette.engrave;
}
