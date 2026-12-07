import type { BoxPiece, BoxPlan, OrnamentPlan, PlanPiece, Polygon } from "@ornaments/core";
import { polygonBounds } from "@ornaments/core";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { BURNT_EDGE_COLOUR, FALLBACK_COLOUR, inkFor, type Palette } from "#lib/studio/palette.ts";

const LEVEL: Record<PlanPiece["layer"], number> = { back: 0, frame: 1, accent: 2, rim: 3, crown: 4 };
/** Canvas pixels per millimetre for the engraving drawn on each piece. */
const INK_RESOLUTION = 12;

/** How far the lid floats over the box, in millimetres: enough to show that it lifts off and what holds it in place. */
const LID_LIFT_MM = 16;
/** Where the camera stands to begin with, as a direction from what it looks at: an ornament from the front, a box from above its front corner. */
const VIEW = { ornament: new THREE.Vector3(0.38, -0.22, 1), box: new THREE.Vector3(0.55, 0.8, 1) } as const;

export interface Scene3D {
  show(plan: OrnamentPlan, palette: Palette, thicknessMm: number): void;
  /** The set's box, standing on the table with its lid lifted a little. */
  showBox(box: BoxPlan, palette: Palette): void;
  /** Frames the whole ornament from the front, or the box from above its front. */
  fit(): void;
  /** Moves the camera toward (above 1) or away from (below 1) the ornament. */
  zoom(factor: number): void;
  dispose(): void;
}

// Ornament space has y down; the scene has y up.
const flip = (ring: Polygon["outer"]) => ring.map((point) => new THREE.Vector2(point.x, -point.y));

function shapeOf(polygon: Polygon): THREE.Shape {
  const shape = new THREE.Shape(flip(polygon.outer));
  shape.holes = polygon.holes.map((hole) => new THREE.Path(flip(hole)));
  return shape;
}

/** A piece's scoring and engraving (captions included: they are outlines among the fills), drawn once to a transparent texture that lies on its top face. */
function ink(piece: PlanPiece, colour: string, palette: Palette): THREE.Mesh | undefined {
  if (!piece.scores.length && !piece.fills.length && !piece.paints.length) return undefined;
  const bounds = polygonBounds(piece.polygons);
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * INK_RESOLUTION);
  canvas.height = Math.ceil(height * INK_RESOLUTION);
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.scale(INK_RESOLUTION, INK_RESOLUTION);
  context.translate(-bounds.minX, -bounds.minY);
  context.strokeStyle = colour;
  context.fillStyle = colour;
  context.lineWidth = 0.3;
  context.lineJoin = "round";
  const trace = (ring: Polygon["outer"], close: boolean) => {
    ring.forEach((point, index) => (index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)));
    if (close) context.closePath();
  };
  // Hand colouring goes under the engraving and the scored lines that bound it.
  for (const paint of piece.paints) {
    context.fillStyle = palette.materials[paint.material] ?? FALLBACK_COLOUR;
    context.beginPath();
    for (const polygon of paint.polygons) for (const ring of [polygon.outer, ...polygon.holes]) trace(ring, true);
    context.fill("evenodd");
  }
  context.fillStyle = colour;
  for (const polygon of piece.fills) {
    context.beginPath();
    for (const ring of [polygon.outer, ...polygon.holes]) trace(ring, true);
    context.fill("evenodd");
  }
  for (const line of piece.scores) {
    context.beginPath();
    trace(line, false);
    context.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
  mesh.position.set((bounds.minX + bounds.maxX) / 2, -(bounds.minY + bounds.maxY) / 2, 0);
  return mesh;
}

/**
 * One piece as real geometry: its outline extruded to the sheet's thickness,
 * with its engraving on the top face. The group's own space is the sheet the
 * piece was cut from, y up and the thickness along z.
 */
function solidPiece(piece: PlanPiece, palette: Palette, thicknessMm: number): THREE.Group {
  const group = new THREE.Group();
  const geometry = new THREE.ExtrudeGeometry(piece.polygons.map(shapeOf), { depth: thicknessMm, bevelEnabled: false, curveSegments: 1 });
  // An extrusion keeps its two faces and its walls apart (material 0 and 1). The walls, outline and holes alike,
  // are where the laser cut: charred and matt, whatever colour the faces are. It is also what lets the
  // fingers of a box be seen, where panels of one wood meet flush.
  group.add(
    new THREE.Mesh(geometry, [
      new THREE.MeshStandardMaterial({ color: palette.materials[piece.material] ?? FALLBACK_COLOUR, roughness: 0.85 }),
      new THREE.MeshStandardMaterial({ color: BURNT_EDGE_COLOUR, roughness: 1, metalness: 0 }),
    ]),
  );
  const marks = ink(piece, inkFor(palette, piece), palette);
  if (marks) {
    marks.position.z = thicknessMm + 0.02;
    group.add(marks);
  }
  return group;
}

/**
 * Stands a piece of the box where its pose puts it. The box's space has z up
 * and y toward the front; the scene has y up and z toward the camera. Each
 * case is a turn, never a mirror image, so every face keeps its outside out.
 */
function posed(group: THREE.Group, piece: BoxPiece, thicknessMm: number, lift: number): THREE.Group {
  const { plane, x, y, z } = piece.pose;
  if (plane === "xy") {
    // Lying flat: the sheet's face turned up.
    group.rotation.x = -Math.PI / 2;
    group.position.set(x, z + lift, y);
  } else if (plane === "xz") {
    group.position.set(x, z, y);
  } else {
    // A side wall: the sheet turned to face along the box.
    group.rotation.y = -Math.PI / 2;
    group.position.set(x + thicknessMm, z, y);
  }
  return group;
}

/**
 * The stacked ornament as real geometry: each piece extruded to the sheet
 * thickness at its layer's height. It draws only when something changes (a
 * new plan, a drag, a resize); there is no render loop to leave running.
 */
export function createScene(host: HTMLElement): Scene3D {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  host.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(-60, 90, 160);
  scene.add(sun);
  const stack = new THREE.Group();
  scene.add(stack);

  const camera = new THREE.PerspectiveCamera(30, 1, 1, 4000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  const render = () => renderer.render(scene, camera);
  controls.addEventListener("change", render);
  // The browser may take the context away (a sleeping tab, too many contexts) and hand it back.
  // three.js rebuilds its state then; with no render loop, the picture has to be asked for.
  renderer.domElement.addEventListener("webglcontextrestored", render);

  /** How large the ornament was, and how far the camera stood, when it was last framed. */
  let framed: { span: number; distance: number } | undefined;
  /** What is on show. An ornament and a box are looked at from different sides, so a change of kind is framed afresh. */
  let kind: keyof typeof VIEW = "ornament";
  /** A change in size beyond this is reframed; below it, a nudge to the width must not move the camera. */
  const REFRAME_RATIO = 0.05;
  const clear = () => {
    stack.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      (object.geometry as THREE.BufferGeometry).dispose();
      for (const material of [object.material].flat() as THREE.MeshBasicMaterial[]) {
        material.map?.dispose();
        material.dispose();
      }
    });
    stack.clear();
  };

  const measure = () => {
    const box = new THREE.Box3().setFromObject(stack);
    if (box.isEmpty()) return undefined;
    const size = box.getSize(new THREE.Vector3());
    const half = THREE.MathUtils.degToRad(camera.fov / 2);
    // An ornament is flat to the camera, so its width and height are what must fit. A box is seen from a
    // corner and turned every way: the sphere round it has to fit the narrower way of the view.
    const distance =
      kind === "box"
        ? (size.length() / 2 / Math.sin(Math.min(half, Math.atan(Math.tan(half) * camera.aspect)))) * 1.05
        : (Math.max(size.x / camera.aspect, size.y) / (2 * Math.tan(half))) * 1.25;
    return { centre: box.getCenter(new THREE.Vector3()), span: Math.max(size.x, size.y, size.z), distance };
  };

  /**
   * Frames the whole ornament. From the front, a little off-axis so the layers'
   * edges show; or, with `keepView`, from the angle the person has chosen and
   * as close, in proportion, as they had come.
   */
  const frame = (keepView: boolean) => {
    const now = measure();
    if (!now) return;
    const offset =
      keepView && framed
        ? camera.position.clone().sub(controls.target).multiplyScalar(now.distance / framed.distance)
        : VIEW[kind].clone().normalize().multiplyScalar(now.distance);
    controls.target.copy(now.centre);
    camera.position.copy(now.centre).add(offset);
    controls.minDistance = now.distance * 0.3;
    controls.maxDistance = now.distance * 3;
    framed = { span: now.span, distance: now.distance };
    controls.update();
    render();
  };
  const fit = () => frame(false);

  const resize = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = host;
    if (!clientWidth || !clientHeight) return;
    renderer.setSize(clientWidth, clientHeight);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    // The first picture is framed before the view has a size, and a view that changes shape
    // holds less or more: frame again, from the same angle and as close in proportion.
    if (framed) frame(true);
    else render();
  });
  resize.observe(host);

  /**
   * Draws what was just put in the stack. The camera is framed once; later edits keep the angle the
   * person chose, and only something that has grown or shrunk materially moves the camera in or out.
   */
  const present = (shown: keyof typeof VIEW) => {
    if (shown !== kind) framed = undefined;
    kind = shown;
    const span = measure()?.span;
    if (!framed) fit();
    else if (span !== undefined && Math.abs(span - framed.span) > framed.span * REFRAME_RATIO) frame(true);
    else render();
  };

  return {
    show(plan, palette, thicknessMm) {
      clear();
      for (const piece of plan.pieces) {
        if (!piece.polygons.length) continue;
        const group = solidPiece(piece, palette, thicknessMm);
        group.position.z = LEVEL[piece.layer] * thicknessMm;
        stack.add(group);
      }
      present("ornament");
    },
    showBox(box, palette) {
      clear();
      for (const piece of box.pieces) {
        if (!piece.polygons.length) continue;
        stack.add(posed(solidPiece(piece, palette, box.thicknessMm), piece, box.thicknessMm, piece.id.startsWith("lid") ? LID_LIFT_MM : 0));
      }
      present("box");
    },
    fit,
    zoom(factor) {
      const offset = camera.position.clone().sub(controls.target).divideScalar(factor);
      const distance = THREE.MathUtils.clamp(offset.length(), controls.minDistance, controls.maxDistance);
      camera.position.copy(controls.target).add(offset.setLength(distance));
      controls.update();
      render();
    },
    dispose() {
      resize.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("webglcontextrestored", render);
      clear();
      // Browsers cap the number of live WebGL contexts and free a dropped one only when
      // they collect it; opening and closing this view would otherwise use them up.
      renderer.forceContextLoss();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
