/** Preview colours for the material keys that plans carry. They do not affect the exported files. */
export interface Palette {
  id: string;
  name: string;
  /** Keyed by a piece's `material`; plates use their layer name ("back", "frame"). */
  materials: Record<string, string>;
  /** Engraving on the back plate, and on everything else. */
  engraveOnBack: string;
  engrave: string;
}

export const PALETTES: readonly Palette[] = [
  {
    id: "painted",
    name: "Painted greens",
    materials: { back: "#2f5d3a", frame: "#86b866", water: "#5aa0d6", sand: "#f1dfae", green: "#bfe391", tee: "#eef6dd" },
    engraveOnBack: "#c6b88c",
    engrave: "#2c4a25",
  },
  {
    id: "wood",
    name: "Natural wood",
    materials: { back: "#7a5536", frame: "#e6cfa3", water: "#5f7f95", sand: "#f7ecd4", green: "#c98f5a", tee: "#f7ecd4" },
    engraveOnBack: "#3d2716",
    engrave: "#5a3d24",
  },
  {
    id: "winter",
    name: "Winter round",
    materials: { back: "#27445c", frame: "#f3f5f4", water: "#8cc3e6", sand: "#d9c69a", green: "#b23a34", tee: "#d9c69a" },
    engraveOnBack: "#a9c4d6",
    engrave: "#27445c",
  },
];

export const FALLBACK_COLOUR = "#999999";
