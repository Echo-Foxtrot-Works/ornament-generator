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
}

export interface CourseModel {
  name: string;
  holes: HoleModel[];
  /** Credit line that must travel with exports, e.g. the OpenStreetMap notice. */
  attribution?: string;
  /**
   * Something the person should know about how the course was read, in
   * English: for instance that a club with more holes than a set holds was
   * cut short. Unset when there is nothing to say.
   */
  notice?: string;
}
