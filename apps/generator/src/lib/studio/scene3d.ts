import type { OrnamentPlan, PlanPiece, Polygon } from "@ornaments/core";
import { polygonBounds } from "@ornaments/core";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { FALLBACK_COLOUR, type Palette } from "#lib/studio/palette.ts";

const LEVEL: Record<PlanPiece["layer"], number> = { back: 0, frame: 1, accent: 2 };
/** Canvas pixels per millimetre for the engraving drawn on each piece. */
const INK_RESOLUTION = 12;

export interface Scene3D {
  show(plan: OrnamentPlan, palette: Palette, thicknessMm: number): void;
  /** Frames the whole ornament from the front. */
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
function ink(piece: PlanPiece, colour: string): THREE.Mesh | undefined {
  if (!piece.scores.length && !piece.fills.length) return undefined;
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

  const resize = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = host;
    if (!clientWidth || !clientHeight) return;
    renderer.setSize(clientWidth, clientHeight);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    render();
  });
  resize.observe(host);

  let fitted = false;
  const clear = () => {
    stack.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      (object.geometry as THREE.BufferGeometry).dispose();
      const material = object.material as THREE.MeshBasicMaterial;
      material.map?.dispose();
      material.dispose();
    });
    stack.clear();
  };

  const fit = () => {
    const box = new THREE.Box3().setFromObject(stack);
    if (box.isEmpty()) return;
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const distance = (Math.max(size.x / camera.aspect, size.y) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))) * 1.25;
    controls.target.copy(centre);
    // A little off-axis, so the layers' edges show.
    camera.position.copy(centre).add(new THREE.Vector3(0.38, -0.22, 1).normalize().multiplyScalar(distance));
    controls.minDistance = distance * 0.3;
    controls.maxDistance = distance * 3;
    controls.update();
    render();
  };

  return {
    show(plan, palette, thicknessMm) {
      clear();
      for (const piece of plan.pieces) {
        if (!piece.polygons.length) continue;
        const z = LEVEL[piece.layer] * thicknessMm;
        const body = new THREE.Mesh(
          new THREE.ExtrudeGeometry(piece.polygons.map(shapeOf), { depth: thicknessMm, bevelEnabled: false, curveSegments: 1 }),
          new THREE.MeshStandardMaterial({ color: palette.materials[piece.material] ?? FALLBACK_COLOUR, roughness: 0.85 }),
        );
        body.position.z = z;
        stack.add(body);
        const marks = ink(piece, piece.layer === "back" ? palette.engraveOnBack : palette.engrave);
        if (marks) {
          marks.position.z = z + thicknessMm + 0.02;
          stack.add(marks);
        }
      }
      // The camera is framed once; later edits keep the angle the person chose.
      if (!fitted) {
        fitted = true;
        fit();
      } else render();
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
      clear();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
