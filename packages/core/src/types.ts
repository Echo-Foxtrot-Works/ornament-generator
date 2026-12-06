/**
 * Ornament space: millimetres at physical size, origin at the centre of the
 * artwork area, +x right and +y down (the SVG convention, so export needs no flip).
 */
export interface Point2D {
  x: number;
  y: number;
}

/** One outer ring and its holes. Rings are open: the last point is not a repeat of the first. */
export interface Polygon {
  outer: Point2D[];
  holes: Point2D[][];
}
