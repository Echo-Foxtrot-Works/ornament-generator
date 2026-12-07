import type { DataIO, LookupOption, OrnamentModule, ParamSchema } from "@ornaments/core";
import { composeLayeredHole } from "./compose/layered.ts";
import { composeCourseLid } from "./compose/lid.ts";
import type { CourseModel, HoleModel } from "./model.ts";
import { GOLF_TRANSLATIONS } from "./locales/index.ts";
import { parseOsmCourse } from "./source/osm.ts";
import { proceduralCourse } from "./source/procedural.ts";

export type { CourseModel, HoleModel } from "./model.ts";
export { proceduralCourse, proceduralHole } from "./source/procedural.ts";
export { HOLES_LEFT_OUT_MESSAGE, NO_HOLES_MESSAGE, NUMBERS_INFERRED_MESSAGE, OSM_ATTRIBUTION, parseOsmCourse } from "./source/osm.ts";
export { GOLF_SOURCES } from "./locales/index.ts";
export { composeHole, type ComposeOptions } from "./compose/hole.ts";
export { composeLayeredHole } from "./compose/layered.ts";
export { composeCourseLid, routedHoles } from "./compose/lid.ts";
export { fitHole, MINIMUM_RADIUS_MM, type FittedHole } from "./compose/fit.ts";

export type GolfParams = {
  /** An OpenStreetMap element: "way/123" or "relation/123", a course's outline, or "hole/123", one hole of a course mapped without one. Empty for an invented course. */
  courseId: string;
  courseName: string;
  holeCount: "9" | "18";
  seed: number;
  showYardage: boolean;
  trees: boolean;
};

/** The course API's paths. The Worker in workers/course-api serves them. */
const COURSE_ID = /^(way|relation|hole)\/\d{1,12}$/;
const searchPath = (query: string) => `/v1/courses/search?q=${encodeURIComponent(query)}`;
const coursePath = (id: string) => `/v1/courses/${id}`;

async function searchCourses(query: string, io: DataIO): Promise<LookupOption[]> {
  const response = await io.fetchJson(searchPath(query.trim()));
  const results = typeof response === "object" && response !== null ? (response as { results?: unknown }).results : undefined;
  return (Array.isArray(results) ? results : []).flatMap((result: unknown): LookupOption[] => {
    const { id, name, detail } = (typeof result === "object" && result !== null ? result : {}) as Record<string, unknown>;
    if (typeof id !== "string" || !COURSE_ID.test(id) || typeof name !== "string") return [];
    return [{ value: id, label: name, ...(typeof detail === "string" && detail ? { detail } : {}) }];
  });
}

const params: ParamSchema<GolfParams> = {
  courseId: { kind: "lookup", label: "Real course", placeholder: "Search by club name", emptyLabel: "Invented course", clearLabel: "Use an invented course", fills: "courseName", default: "", search: searchCourses },
  courseName: { kind: "text", label: "Course name", maxLength: 40, default: "Pine Hollow" },
  holeCount: { kind: "select", label: "Holes (invented course)", options: [{ value: "9", label: "9 holes" }, { value: "18", label: "18 holes" }], default: "18" },
  seed: { kind: "number", label: "Seed (invented course)", min: 1, max: 9999, step: 1, default: 1225 },
  showYardage: { kind: "boolean", label: "Show yardage", default: true },
  trees: { kind: "boolean", label: "Engrave trees", default: true },
};

/** Thrown for a course id that is not an OpenStreetMap way, relation or hole. */
export const BAD_COURSE_MESSAGE = "That is not a course this studio can load.";
const HOLE_LABEL = "Hole {number}";

const holeId = (hole: HoleModel) => `hole-${hole.number}`;

export const golfModule: OrnamentModule<GolfParams, CourseModel> = {
  id: "golf",
  name: "Golf course holes",
  params,
  // The course name is only a caption, so typing it must not fetch the course again.
  resolveKeys: ["courseId", "holeCount", "seed"],
  resolve: async (values, io, signal) => {
    if (!values.courseId) return proceduralCourse(values.courseName, Number(values.holeCount), values.seed);
    if (!COURSE_ID.test(values.courseId)) throw new Error(BAD_COURSE_MESSAGE);
    return parseOsmCourse(await io.fetchJson(coursePath(values.courseId), signal), values.courseName);
  },
  items: (course) => course.holes.map((hole) => ({ id: holeId(hole), label: `Hole ${hole.number}`, message: { text: HOLE_LABEL, values: { number: hole.number } } })),
  compose: (course, item, values, frame) => {
    const hole = course.holes.find((candidate) => holeId(candidate) === item.id);
    if (!hole) throw new Error(`${course.name} has no ${item.id}.`);
    return composeLayeredHole(hole, { title: values.courseName || course.name, showYardage: values.showYardage, trees: values.trees }, frame);
  },
  // The lid of the set's box shows the whole course, every hole where it lies.
  lid: (course, values, lid) => composeCourseLid(course, lid, { showYardage: values.showYardage }),
  translations: GOLF_TRANSLATIONS,
  attribution: (course) => course.attribution,
};
