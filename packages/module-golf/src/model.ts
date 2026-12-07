import type { Point2D, Polygon } from "@ornaments/core";

/**
 * One hole in course space: metres on a local flat plane, +x east and +y
 * north. Every source (OpenStreetMap, the procedural generator) produces this
 * shape, and `compose` is the only place that turns it into ornament
 * millimetres, so sources never need to know about frames or layers.
 */
export interface HoleModel {
  number: number;
  par: 3 | 4 | 5;
  yards?: number;
  /** Tee to green along the line of play; orients and scales the hole on the ornament. */
  centreline: Point2D[];
  tees: Polygon[];
  fairways: Polygon[];
  greens: Polygon[];
  bunkers: Polygon[];
  water: Polygon[];
  /**
   * The mown rough round the hole, where the source maps it: the ground between
   * the fairway and the trees. Unset or empty when it does not; the hole is
   * then drawn with rough all round it, as far as the ornament's rim.
   */
  rough?: Polygon[];
  /** Cart paths beside the hole, where the source maps them: open lines. */
  paths?: Point2D[][];
  /**
   * The woods round the hole, and trees mapped one by one. Set, even if empty,
   * only when the source maps the course's trees: a hole on open ground then
   * has none. Unset when the source says nothing about trees, and they may be
   * invented.
   */
  woods?: Polygon[];
  trees?: Point2D[];
}

export interface CourseModel {
  name: string;
  holes: HoleModel[];
  /**
   * True when each hole is drawn on a plane of its own, as an invented
   * course's are: its tee at the origin, play running north. Holes read from
   * a map share one plane instead and lie where they do on the ground. A
   * drawing of the whole course has to lay separate holes out itself.
   */
  separate?: boolean;
  /** Credit line that must travel with exports, e.g. the OpenStreetMap notice. */
  attribution?: string;
  /**
   * Something the person should know about how the course was read, in
   * English: for instance that a club with more holes than a set holds was
   * cut short. Unset when there is nothing to say.
   */
  notice?: string;
}
