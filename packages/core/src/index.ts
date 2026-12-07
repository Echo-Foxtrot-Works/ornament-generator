export type { Point2D, Polygon } from "./types.ts";

export type {
  BooleanField,
  CancelSignal,
  DataIO,
  DesignEngraving,
  DesignRegion,
  DesignText,
  FrameContext,
  ItemRef,
  LayerRole,
  LidArtwork,
  LidContext,
  LookupField,
  LookupOption,
  NumberField,
  OrnamentDesign,
  OrnamentModule,
  ParamField,
  ParamSchema,
  ParamShape,
  ParamValue,
  ParamValues,
  SelectField,
  TextField,
} from "./module/contract.ts";
export { defaultParams, paramFields, parseParams } from "./module/params.ts";
export { createModuleRegistry, type ModuleRegistry } from "./module/registry.ts";

export { createProjectConfig, DEFAULT_BOX, DEFAULT_FRAME, FRAME_LIMITS, CLASSIC_SHAPES, FRAME_SHAPES, parseProjectConfig, type BoxConfigV1, type FrameConfigV1, type FrameShape, type ProjectConfigV1 } from "./project/config.ts";

export { clipLines, clipPolygons, evenOddPolygons, nonZeroPolygons, offsetPolygons, strokeLines, unionPolygons } from "./geometry/clip.ts";
export { circle, convexHull, pointInPolygons, polygonArea, polygonBounds, rectangle, ringCentroid, simplifyPolygons, solid, translatePolygons, type Bounds } from "./geometry/shapes.ts";

export { buildFrame, frameContext, MIN_FEATURE_MM, type FrameGeometry } from "./ornament/frame.ts";
export { planOrnament, type OrnamentPlan, type PlacedText, type PlanPiece, type PlanWarning } from "./ornament/stack.ts";

export { boxContents, boxLayout, planBox, type BoxContents, type BoxLayout, type BoxOptions, type BoxPiece, type BoxPlan } from "./box/box.ts";

export { ornamentSvg, type OrnamentSvgOptions } from "./export/ornament-svg.ts";
export { creditElement, CUT, CUT_LINE, ENGRAVE, ENGRAVE_FILL, ENGRAVE_LINE, SCORE, escapeXml, formatNumber, pathData, safeName, uniqueNames } from "./export/svg-primitives.ts";
export { cutBounds, pieceGroup } from "./export/ornament-svg.ts";
export { exceedsSheet, materialSheets, sheetJobs, type SetEntry, type Sheet, type SheetEntry, type SheetJob, type SheetOptions } from "./export/sheets.ts";
export { nestJobKey, type NestMethod, type NestPart, type NestPlacement, type NestPlan, type NestSettings, type NestSheet, type StripEngine, type StripEngineItem, type StripEngineJob, type StripEnginePlacement, type StripEngineResult } from "./export/sheet-nest/engine.ts";
export { planSheets, rectangleSheets, SheetNestError, type PlanSheetsOptions } from "./export/sheet-nest/plan-sheets.ts";
export { packRectangles, rectangleEngine } from "./export/sheet-nest/rectangles.ts";
export { fitsSheet, verifySheets } from "./export/sheet-nest/verify.ts";
export { BOX_ITEM, boxEntry, exportPackage, type PackageFile, type PackageOptions } from "./export/package.ts";
export { assemblyGuide, type GuideColours, type GuideInput, type GuideKey, type GuideOptions } from "./export/guide.ts";
export { missingCharacters, outlineText, textWidth } from "./text/outline.ts";
export { formatMessage, PLATFORM_LOCALES, translateModule, type MessageValues, type PlatformLocale } from "./module/translate.ts";
