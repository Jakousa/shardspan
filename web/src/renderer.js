import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { WorldObjectRenderer } from "./world.js";
import { getSoundscapeEngine } from "./audio.js";

// Pre-allocated color constants for per-frame health bar color interpolation.
const HP_COLOR_EMERALD = new THREE.Color(0x22c55e);
const HP_COLOR_AMBER = new THREE.Color(0xf59e0b);
const HP_COLOR_CRIMSON = new THREE.Color(0xef4444);

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function getHealthBarHex(hpPct) {
  if (hpPct >= 0.6) {
    const t = (hpPct - 0.6) / 0.4;
    const c = HP_COLOR_AMBER.clone().lerp(HP_COLOR_EMERALD, t);
    return `#${c.getHexString()}`;
  }
  if (hpPct >= 0.25) {
    const t = (hpPct - 0.25) / 0.35;
    const c = HP_COLOR_CRIMSON.clone().lerp(HP_COLOR_AMBER, t);
    return `#${c.getHexString()}`;
  }
  return `#${HP_COLOR_CRIMSON.getHexString()}`;
}

/**
 * Creates a crisp camera-facing billboard health bar Sprite.
 */
export function createHealthBarSprite(options = {}) {
  const scaleX = options.scaleX ?? 1.5;
  const scaleY = options.scaleY ?? 0.22;
  let canvas = null;
  let ctx = null;
  let tex = null;

  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    try {
      canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 24;
      ctx = canvas.getContext?.("2d") || null;
      if (ctx) {
        tex = new THREE.CanvasTexture(canvas);
        if ("colorSpace" in tex && THREE.SRGBColorSpace) {
          tex.colorSpace = THREE.SRGBColorSpace;
        }
      }
    } catch {
      canvas = null;
      ctx = null;
      tex = null;
    }
  }

  const mat = new THREE.SpriteMaterial({
    map: tex,
    color: tex ? 0xffffff : 0x22c55e,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scaleX, scaleY, 1);
  sprite.renderOrder = 10;
  sprite.visible = false;
  sprite.userData._hpCanvas = canvas;
  sprite.userData._hpCtx = ctx;
  sprite.userData._hpTex = tex;
  sprite.userData._lastQuantizedHp = -1;
  return sprite;
}

/**
 * Updates a billboard health bar sprite.
 * Hidden automatically when full (`hpPct >= 0.999`) or non-health (`hpPct < 0`).
 */
export function updateHealthBarSprite(sprite, hpPct) {
  if (!sprite) return;
  if (!Number.isFinite(hpPct) || hpPct < 0.0 || hpPct >= 0.999) {
    sprite.visible = false;
    return;
  }

  const clamped = Math.max(0.0, Math.min(1.0, hpPct));
  sprite.visible = true;

  const quantized = Math.round(clamped * 100);
  if (sprite.userData._lastQuantizedHp === quantized) {
    return;
  }
  sprite.userData._lastQuantizedHp = quantized;

  const ctx = sprite.userData._hpCtx;
  const canvas = sprite.userData._hpCanvas;
  const tex = sprite.userData._hpTex;
  if (ctx && canvas) {
    const w = canvas.width;
    const h = canvas.height;
    const pad = 3;
    ctx.clearRect(0, 0, w, h);

    // Outer dark rounded frame
    drawRoundedRect(ctx, 1, 1, w - 2, h - 2, 7);
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
    ctx.stroke();

    // Inner track
    const innerW = w - pad * 2;
    const innerH = h - pad * 2;
    drawRoundedRect(ctx, pad, pad, innerW, innerH, 5);
    ctx.fillStyle = "rgba(30, 41, 59, 0.9)";
    ctx.fill();

    // Left-aligned color-shifting fill bar
    if (clamped > 0.001) {
      const fillW = Math.max(6, Math.round(innerW * clamped));
      drawRoundedRect(ctx, pad, pad, fillW, innerH, 5);
      ctx.fillStyle = getHealthBarHex(clamped);
      ctx.fill();

      // Subtle top gloss highlight
      ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
      ctx.fillRect(pad + 2, pad + 1, Math.max(2, fillW - 4), Math.max(2, Math.floor(innerH * 0.35)));
    }

    if (tex) tex.needsUpdate = true;
  } else if (sprite.material?.color) {
    sprite.material.color.set(getHealthBarHex(clamped));
  }
}

/**
 * Renders an overhead nameplate canvas Sprite (name + optional gold subtitle).
 */
function createNameplateSprite(name, subtitle = "", options = {}) {
  const safeName = String(name || "").trim();
  const safeSubtitle = String(subtitle || "").trim();
  const nameColor = options.nameColor || "#f8fafc";
  const subtitleColor = options.subtitleColor || "#fbbf24";
  const hasSubtitle = safeSubtitle.length > 0;

  let tex = null;
  let aspect = 4.2;
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    try {
      const canvas = document.createElement("canvas");
      const width = 384;
      const height = hasSubtitle ? 96 : 64;
      canvas.width = width;
      canvas.height = height;
      aspect = width / height;
      const ctx = canvas.getContext?.("2d");
      if (ctx) {
        ctx.clearRect(0, 0, width, height);

        ctx.font = "700 28px system-ui, -apple-system, sans-serif";
        const nameW = ctx.measureText(safeName).width;
        let subW = 0;
        if (hasSubtitle) {
          ctx.font = "600 18px system-ui, -apple-system, sans-serif";
          subW = ctx.measureText(safeSubtitle).width;
        }
        const pillW = Math.min(width - 8, Math.max(96, Math.max(nameW, subW) + 36));
        const pillH = hasSubtitle ? 74 : 46;
        const pillX = (width - pillW) / 2;
        const pillY = (height - pillH) / 2;

        drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 12);
        ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = options.borderColor || (hasSubtitle ? "rgba(251, 191, 36, 0.45)" : "rgba(148, 163, 184, 0.35)");
        ctx.stroke();

        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        ctx.font = "700 28px system-ui, -apple-system, sans-serif";
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(2, 6, 23, 0.85)";
        const nameY = hasSubtitle ? height / 2 - 12 : height / 2 + 1;
        ctx.strokeText(safeName, width / 2, nameY);
        ctx.fillStyle = nameColor;
        ctx.fillText(safeName, width / 2, nameY);

        if (hasSubtitle) {
          ctx.font = "600 18px system-ui, -apple-system, sans-serif";
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = "rgba(2, 6, 23, 0.85)";
          const subY = height / 2 + 16;
          ctx.strokeText(safeSubtitle, width / 2, subY);
          ctx.fillStyle = subtitleColor;
          ctx.fillText(safeSubtitle, width / 2, subY);
        }

        tex = new THREE.CanvasTexture(canvas);
        if ("colorSpace" in tex && THREE.SRGBColorSpace) {
          tex.colorSpace = THREE.SRGBColorSpace;
        }
      }
    } catch {
      tex = null;
    }
  }

  const mat = new THREE.SpriteMaterial({
    map: tex,
    color: tex ? 0xffffff : 0xf8fafc,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  const scaleY = hasSubtitle ? 0.78 : 0.52;
  sprite.scale.set(scaleY * aspect, scaleY, 1);
  sprite.renderOrder = 11;
  return sprite;
}

/**
 * Creates a compact floating interaction badge sprite (e.g. "[E]").
 */
function createPromptBadgeSprite(label = "[E]") {
  let tex = null;
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 96;
      canvas.height = 56;
      const ctx = canvas.getContext?.("2d");
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        drawRoundedRect(ctx, 8, 6, 80, 44, 10);
        ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = "#fbbf24";
        ctx.stroke();

        ctx.font = "800 26px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#fef08a";
        ctx.fillText(label, 48, 29);

        tex = new THREE.CanvasTexture(canvas);
        if ("colorSpace" in tex && THREE.SRGBColorSpace) {
          tex.colorSpace = THREE.SRGBColorSpace;
        }
      }
    } catch {
      tex = null;
    }
  }

  const mat = new THREE.SpriteMaterial({
    map: tex,
    color: tex ? 0xffffff : 0xfbbf24,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.78, 0.45, 1);
  sprite.renderOrder = 12;
  return sprite;
}

function resolveNpcVariant(name = "", subtitle = "", explicit = "") {
  const hint = `${explicit || ""} ${name || ""} ${subtitle || ""}`.toLowerCase();
  if (hint.includes("ilmari") || hint.includes("smith") || hint.includes("forge")) {
    return "blacksmith";
  }
  if (hint.includes("aino") || hint.includes("herbal") || hint.includes("apothecar") || hint.includes("potion")) {
    return "herbalist";
  }
  if (hint.includes("väinö") || hint.includes("vaino") || hint.includes("elder")) {
    return "elder";
  }
  return null;
}

function createSkyDomeTexture() {
  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 4;
    canvas.height = 512;
    const ctx = canvas.getContext?.("2d");
    if (!ctx) return null;
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, "#1c2d4f"); // Twilight blue zenith
    grad.addColorStop(0.30, "#354d73"); // Upper dusk blue
    grad.addColorStop(0.46, "#8c6970"); // Rose-mauve transition
    grad.addColorStop(0.54, "#e69a68"); // Warm amber-peach horizon
    grad.addColorStop(0.60, "#c87a4e"); // Golden dusk band
    grad.addColorStop(0.72, "#4b3c46"); // Lower twilight
    grad.addColorStop(1.0, "#1d1c29"); // Nadir
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 4, 512);
    const tex = new THREE.CanvasTexture(canvas);
    if ("colorSpace" in tex && THREE.SRGBColorSpace) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    return tex;
  } catch {
    return null;
  }
}

/**
 * Returns true when running in a mobile/tablet viewport or coarse-pointer touch device.
 */
export function isMobileViewport(win = typeof window !== "undefined" ? window : null) {
  if (!win) return false;
  const width = Number(win.innerWidth) || 0;
  const coarse =
    typeof win.matchMedia === "function" && Boolean(win.matchMedia("(pointer: coarse)")?.matches);
  return (width > 0 && width <= 900) || coarse;
}

/**
 * Computes adaptive WebGL devicePixelRatio (capped at 1.5 on mobile, 2.0 on desktop).
 */
export function getAdaptivePixelRatio(
  devicePixelRatio = typeof window !== "undefined" ? window.devicePixelRatio : 1,
  isMobile = typeof window !== "undefined" ? isMobileViewport(window) : false
) {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, isMobile ? 1.5 : 2);
}

/**
 * Recursively disposes GPU resources (geometries, materials, textures) in a Three.js hierarchy.
 */
export function disposeHierarchy(node) {
  if (!node) return;
  node.traverse((child) => {
    if (child.geometry) {
      child.geometry.dispose();
    }
    if (child.material) {
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of materials) {
        if (!m) continue;
        for (const key of Object.keys(m)) {
          const value = m[key];
          if (value && typeof value.dispose === "function" && value.isTexture) {
            value.dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

/**
 * Builds an articulated medieval humanoid silhouette inside `bodyGroup` with directional `+Z` facing cues.
 */
function buildHumanoidBody(bodyGroup, palette, options = {}) {
  const {
    hasCloak = false,
    hasBackpack = false,
    hasPauldrons = false,
    hasSatchel = false,
    hasLantern = false,
    hatStyle = "hood",
  } = options;

  const tunicMat = new THREE.MeshStandardMaterial({
    color: palette.tunic,
    roughness: 0.6,
    metalness: 0.12,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: palette.trim,
    roughness: 0.4,
    metalness: 0.45,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xf1c7a6,
    roughness: 0.72,
  });
  const bootMat = new THREE.MeshStandardMaterial({
    color: 0x292524,
    roughness: 0.85,
  });
  const hatMat = new THREE.MeshStandardMaterial({
    color: palette.hat,
    roughness: 0.65,
    metalness: 0.15,
  });

  // Boots / lower legs pivoted at the hip (y = 0.56) for stride animation
  const legGeo = new THREE.CylinderGeometry(0.13, 0.15, 0.56, 8);
  const legPivots = {};
  for (const side of [-1, 1]) {
    const legPivot = new THREE.Group();
    legPivot.position.set(side * 0.17, 0.56, 0);
    const leg = new THREE.Mesh(legGeo, bootMat);
    leg.position.set(0, -0.28, 0);
    leg.castShadow = true;
    legPivot.add(leg);
    bodyGroup.add(legPivot);
    if (side < 0) legPivots.leftLeg = legPivot;
    else legPivots.rightLeg = legPivot;
  }

  // Tapered tunic torso + lower skirt hem
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.42, 0.84, 10), tunicMat);
  torso.position.y = 0.94;
  torso.castShadow = true;
  bodyGroup.add(torso);

  // Waist belt + front +Z buckle cue
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.40, 0.11, 10), bootMat);
  belt.position.y = 0.74;
  bodyGroup.add(belt);

  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.08), trimMat);
  buckle.position.set(0, 0.74, 0.37);
  bodyGroup.add(buckle);

  // Forward collar V-trim facing +Z
  const collar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.08), trimMat);
  collar.position.set(0, 1.28, 0.28);
  bodyGroup.add(collar);

  // Arms & hands pivoted at shoulder (y = 1.26) for stride animation
  const armGeo = new THREE.CylinderGeometry(0.095, 0.085, 0.54, 8);
  const handGeo = new THREE.SphereGeometry(0.085, 8, 8);
  const armPivots = {};
  for (const side of [-1, 1]) {
    const armPivot = new THREE.Group();
    armPivot.position.set(side * 0.40, 1.26, 0.02);

    const arm = new THREE.Mesh(armGeo, tunicMat);
    arm.position.set(side * 0.04, -0.24, 0.02);
    arm.rotation.z = side * -0.18;
    arm.castShadow = true;
    armPivot.add(arm);

    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.position.set(side * 0.09, -0.52, 0.05);
    armPivot.add(hand);

    bodyGroup.add(armPivot);
    if (side < 0) armPivots.leftArm = armPivot;
    else armPivots.rightArm = armPivot;
  }

  // Optional shoulder pauldrons
  if (hasPauldrons) {
    const pauldronGeo = new THREE.SphereGeometry(0.17, 8, 8);
    for (const side of [-1, 1]) {
      const pauldron = new THREE.Mesh(pauldronGeo, trimMat);
      pauldron.scale.set(1.1, 0.75, 1.0);
      pauldron.position.set(side * 0.39, 1.30, 0);
      pauldron.castShadow = true;
      bodyGroup.add(pauldron);
    }
  }

  // Optional rear cloak
  let cloakMesh = null;
  if (hasCloak) {
    const cloakMat = new THREE.MeshStandardMaterial({
      color: palette.cloak,
      roughness: 0.78,
    });
    cloakMesh = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.82, 0.10), cloakMat);
    cloakMesh.position.set(0, 0.92, -0.34);
    cloakMesh.rotation.x = 0.14;
    cloakMesh.castShadow = true;
    bodyGroup.add(cloakMesh);
  }

  // Optional traveler backpack
  if (hasBackpack) {
    const packMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.85 });
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.48, 0.22), packMat);
    pack.position.set(0, 1.04, -0.36);
    pack.castShadow = true;
    bodyGroup.add(pack);

    const bedroll = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.42, 8), trimMat);
    bedroll.rotation.z = Math.PI / 2;
    bedroll.position.set(0, 1.32, -0.36);
    bodyGroup.add(bedroll);
  }

  // Optional merchant leather satchel on right hip
  if (hasSatchel) {
    const satchelMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.82 });
    const satchel = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.28, 0.22), satchelMat);
    satchel.position.set(0.38, 0.72, 0.04);
    satchel.rotation.z = -0.15;
    satchel.castShadow = true;
    bodyGroup.add(satchel);

    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), trimMat);
    clasp.position.set(0.47, 0.76, 0.08);
    bodyGroup.add(clasp);
  }

  // Optional handheld warm lantern prop attached to left arm pivot
  let lanternGlowMat = null;
  if (hasLantern) {
    const cageMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.8, roughness: 0.35 });
    lanternGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.2,
    });
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.16, 6), cageMat);
    rod.position.set(-0.08, -0.60, 0.20);
    armPivots.leftArm.add(rod);

    const lanternBody = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.19, 0.15), lanternGlowMat);
    lanternBody.position.set(-0.08, -0.72, 0.20);
    armPivots.leftArm.add(lanternBody);

    const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.08, 4), cageMat);
    lanternCap.rotation.y = Math.PI / 4;
    lanternCap.position.set(-0.08, -0.60, 0.20);
    armPivots.leftArm.add(lanternCap);
  }

  // Head & +Z facial directional cue
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10), skinMat);
  head.position.set(0, 1.62, 0);
  head.castShadow = true;
  bodyGroup.add(head);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.09), skinMat);
  nose.position.set(0, 1.60, 0.25);
  bodyGroup.add(nose);

  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.035, 0.03), eyeMat);
    eye.position.set(side * 0.09, 1.65, 0.235);
    bodyGroup.add(eye);
  }

  // Headgear silhouette by character archetype
  if (hatStyle === "helm") {
    const hood = new THREE.Mesh(
      new THREE.SphereGeometry(0.285, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      hatMat
    );
    hood.position.set(0, 1.64, -0.01);
    hood.rotation.x = -0.12;
    bodyGroup.add(hood);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.055, 0.14), trimMat);
    visor.position.set(0, 1.72, 0.22);
    bodyGroup.add(visor);
  } else if (hatStyle === "traveler") {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.045, 14), hatMat);
    brim.position.set(0, 1.78, 0);
    bodyGroup.add(brim);

    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.34, 10), hatMat);
    crown.position.set(0, 1.94, 0);
    bodyGroup.add(crown);
  } else if (hatStyle === "merchant") {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.30, 12, 8), hatMat);
    cap.scale.set(1.12, 0.68, 1.12);
    cap.position.set(0, 1.82, -0.02);
    bodyGroup.add(cap);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 12), trimMat);
    band.position.set(0, 1.74, 0);
    bodyGroup.add(band);
  }

  return {
    leftLeg: legPivots.leftLeg,
    rightLeg: legPivots.rightLeg,
    leftArm: armPivots.leftArm,
    rightArm: armPivots.rightArm,
    tunicMat,
    trimMat,
    hatMat,
    cloakMesh,
    lanternGlowMat,
  };
}

/**
 * Three.js 3D Viewport Renderer for Shardspan (Game A: Village RPG).
 */
export class WorldRenderer {
  constructor(containerElement) {
    this.container = containerElement;
    this.entities = new Map();
    this._entityLabels = new Map();
    this._highlightedTargetKey = null;
    this.lanternHalos = [];
    this.floatingSprites = [];
    this.particleBursts = [];
    this._recoilState = null;
    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();
    this._desiredCamPos = new THREE.Vector3();
    this._camInitialized = false;
    this.bloomEnabled = true;
    this.composer = null;
    this.bloomPass = null;
    this.audio = getSoundscapeEngine();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x4a556f);
    this.scene.fog = new THREE.FogExp2(0x8a6d62, 0.0046);
    this.worldObjects = new WorldObjectRenderer(this.scene);

    // Orbit Camera State
    this.orbitYaw = 0.0;
    this.orbitPitch = 0.42;
    this.orbitDistance = 15.5;
    this.isDragging = false;
    this.previousPointerPosition = { x: 0, y: 0 };

    if (typeof window === "undefined" || !containerElement) {
      return;
    }

    // Camera
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    this.camera.position.set(0, 12, 16);
    this.camera.lookAt(0, 1.5, 0);

    // WebGL Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(getAdaptivePixelRatio());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.container.appendChild(this.renderer.domElement);
    this._initPostProcessing();
    this.audio?.startVillageAmbience?.();

    // Lighting
    this.initLighting();

    // Environment & Partition Boundaries
    this.initEnvironment();

    // Camera Controls
    this.initCameraControls();

    // Window resize handling
    this._onResizeBound = () => this.onResize();
    window.addEventListener("resize", this._onResizeBound);
  }

  _initPostProcessing() {
    if (!this.renderer || !this.scene || !this.camera) return;
    try {
      const width = window.innerWidth || 1280;
      const height = window.innerHeight || 720;
      const composer = new EffectComposer(this.renderer);
      const renderPass = new RenderPass(this.scene, this.camera);
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.36,
        0.32,
        0.92
      );
      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      this.composer = composer;
      this.bloomPass = bloomPass;
    } catch {
      this.composer = null;
      this.bloomPass = null;
    }
  }

  initLighting() {
    const ambientLight = new THREE.AmbientLight(0xffe6cc, 0.68);
    this.scene.add(ambientLight);

    // Warm golden-hour directional sunlight
    const dirLight = new THREE.DirectionalLight(0xffd6a5, 1.68);
    dirLight.position.set(42, 56, 38);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.left = -42;
    dirLight.shadow.camera.right = 42;
    dirLight.shadow.camera.top = 42;
    dirLight.shadow.camera.bottom = -42;
    dirLight.shadow.camera.near = 5;
    dirLight.shadow.camera.far = 160;
    dirLight.shadow.bias = -0.0005;
    this.scene.add(dirLight);

    // Cool twilight rim light for figure-ground separation
    const rimLight = new THREE.DirectionalLight(0x9ab8e8, 0.48);
    rimLight.position.set(-45, 28, -42);
    this.scene.add(rimLight);

    const hemiLight = new THREE.HemisphereLight(0xf2bfa0, 0x264129, 0.62);
    this.scene.add(hemiLight);

    // Warm central square lantern fill light above the well
    const plazaWarmLight = new THREE.PointLight(0xffd28a, 0.95, 30, 1.5);
    plazaWarmLight.position.set(0, 4.8, 0);
    this.scene.add(plazaWarmLight);
  }

  initCameraControls() {
    const canvas = this.renderer?.domElement;
    if (!canvas) return;

    const onContextMenu = (e) => {
      e.preventDefault();
    };

    const onPointerDown = (e) => {
      if (e.target && e.target.closest && e.target.closest("#hud-overlay, .modal-overlay")) return;
      if (this.isFreeCamEnabled?.()) return;
      if (e.button !== 0 && e.button !== 2) return;
      this.isDragging = true;
      this.previousPointerPosition = { x: e.clientX, y: e.clientY };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
    };

    const onPointerMove = (e) => {
      if (!this.isDragging) return;
      if (this.isFreeCamEnabled?.()) {
        this.isDragging = false;
        return;
      }
      const deltaX = e.clientX - this.previousPointerPosition.x;
      const deltaY = e.clientY - this.previousPointerPosition.y;
      this.previousPointerPosition = { x: e.clientX, y: e.clientY };

      const sensitivity = 0.005;
      // Drag right orbits camera right; drag down tilts camera up/overhead naturally
      this.orbitYaw -= deltaX * sensitivity;
      this.orbitPitch += deltaY * sensitivity;

      // Clamp pitch to prevent gimbal lock singularities and ground plane clipping
      this.orbitPitch = Math.max(0.08, Math.min(1.42, this.orbitPitch));
    };

    const stopDrag = (e) => {
      if (this.isDragging) {
        this.isDragging = false;
        try {
          if (e && e.pointerId != null) canvas.releasePointerCapture(e.pointerId);
        } catch (_) {}
      }
    };

    const onWheel = (e) => {
      if (e.target && e.target.closest && e.target.closest("#hud-overlay, .modal-overlay")) return;
      e.preventDefault();
      const zoomFactor = 0.025;
      this.orbitDistance += e.deltaY * zoomFactor;
      this.orbitDistance = Math.max(5.0, Math.min(60.0, this.orbitDistance));
    };

    canvas.addEventListener("contextmenu", onContextMenu);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", stopDrag);
    canvas.addEventListener("pointercancel", stopDrag);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    this._cleanupCameraControls = () => {
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", stopDrag);
      canvas.removeEventListener("pointercancel", stopDrag);
      canvas.removeEventListener("wheel", onWheel);
    };
  }

  initEnvironment() {
    // Warm dusk / golden-hour sky dome gradient sphere
    const skyTex = createSkyDomeTexture();
    const skyMat = new THREE.MeshBasicMaterial({
      map: skyTex,
      color: skyTex ? 0xffffff : 0x6b5b6e,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 20), skyMat);
    skyDome.renderOrder = -10;
    this.scene.add(skyDome);

    // Coordinate ground grid (hidden by default so the village reads as a polished game world)
    this.gridHelper = new THREE.GridHelper(1000, 100, 0x3b82f6, 0x1e293b);
    this.gridHelper.position.y = 0.025;
    if (this.gridHelper.material) {
      this.gridHelper.material.transparent = true;
      this.gridHelper.material.opacity = 0.16;
    }
    this.gridHelper.visible = false;
    this.scene.add(this.gridHelper);

    // Meadow ground plane + organic grassy tone patches
    const groundGeo = new THREE.PlaneGeometry(1000, 1000);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x24462a,
      roughness: 0.95,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    const meadowPatchSpecs = [
      [-15, -14, 9.5, 0x2c5231],
      [16, -12, 8.5, 0x2c5231],
      [-20, 14, 10.0, 0x1e3a23],
      [20, 14, 10.0, 0x2c5231],
      [0, 24, 11.0, 0x2c5231],
      [0, -22, 9.0, 0x1e3a23],
    ];
    for (const [mx, mz, mr, col] of meadowPatchSpecs) {
      const patch = new THREE.Mesh(
        new THREE.CircleGeometry(mr, 24),
        new THREE.MeshStandardMaterial({
          color: col,
          roughness: 0.95,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
      );
      patch.rotation.x = -Math.PI / 2;
      patch.position.set(mx, 0.015, mz);
      patch.receiveShadow = true;
      this.scene.add(patch);
    }

    this._buildPlazaAndPaths();
    this._buildLanternPosts();
    this._buildSignposts();
    this._buildFlowerAndBushClusters();
    this._buildPerimeterFences();
    this._buildVariedTrees();

    // Partition boundary planes (representing server cluster nodes)
    this.partitionGroup = new THREE.Group();
    const planeGeo = new THREE.PlaneGeometry(200, 40);
    const planeMatX = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.05,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const planeX = new THREE.Mesh(planeGeo, planeMatX);
    planeX.position.set(0, 20, 0);
    this.partitionGroup.add(planeX);

    const planeZ = new THREE.Mesh(planeGeo, planeMatX.clone());
    planeZ.rotation.y = Math.PI / 2;
    planeZ.position.set(0, 20, 0);
    this.partitionGroup.add(planeZ);

    this.partitionGroup.visible = false;
    this.scene.add(this.partitionGroup);

    // AOI Radius Circle (80m radius ring)
    const ringGeo = new THREE.RingGeometry(79.5, 80.0, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    this.aoiRing = new THREE.Mesh(ringGeo, ringMat);
    this.aoiRing.rotation.x = -Math.PI / 2;
    this.aoiRing.position.y = 0.05;
    this.aoiRing.visible = false;
    this.scene.add(this.aoiRing);
  }

  _buildPlazaAndPaths() {
    // Central cobblestone plaza disc
    const plazaMat = new THREE.MeshStandardMaterial({
      color: 0x625d57,
      roughness: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(14.2, 48), plazaMat);
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.y = 0.032;
    plaza.receiveShadow = true;
    this.scene.add(plaza);

    // Concentric stone rings (well hearth apron, mid-plaza inlay, outer curb)
    const ringSpecs = [
      { inner: 0.0, outer: 3.3, y: 0.042, color: 0x6b6560, segs: 32 },
      { inner: 3.3, outer: 3.7, y: 0.048, color: 0x78716c, segs: 32 },
      { inner: 6.5, outer: 6.9, y: 0.044, color: 0x44403c, segs: 40 },
      { inner: 6.9, outer: 7.45, y: 0.048, color: 0x78716c, segs: 40 },
      { inner: 13.6, outer: 14.3, y: 0.048, color: 0x78716c, segs: 48 },
      { inner: 14.3, outer: 14.8, y: 0.044, color: 0x44403c, segs: 48 },
    ];
    for (const r of ringSpecs) {
      const geo = r.inner === 0.0
        ? new THREE.CircleGeometry(r.outer, r.segs)
        : new THREE.RingGeometry(r.inner, r.outer, r.segs);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          color: r.color,
          roughness: 0.84,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3,
        })
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = r.y;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }

    // Individual radial cobblestone paver accents
    const cobbleShades = [0x6c6660, 0x5c5752, 0x807972].map(
      (c) =>
        new THREE.MeshStandardMaterial({
          color: c,
          roughness: 0.88,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3,
        })
    );
    const cobbleGeo = new THREE.CylinderGeometry(0.42, 0.46, 0.03, 6);
    const cobbleRings = [
      { radius: 4.9, count: 16 },
      { radius: 9.8, count: 24 },
      { radius: 12.6, count: 30 },
    ];
    let cobbleIdx = 0;
    for (const cr of cobbleRings) {
      for (let i = 0; i < cr.count; i++) {
        const a = (i / cr.count) * Math.PI * 2 + (cr.radius * 0.1);
        const stone = new THREE.Mesh(cobbleGeo, cobbleShades[cobbleIdx % cobbleShades.length]);
        stone.position.set(Math.cos(a) * cr.radius, 0.036, Math.sin(a) * cr.radius);
        stone.rotation.y = a;
        stone.scale.set(1.0 + (cobbleIdx % 3) * 0.15, 1, 0.8 + (cobbleIdx % 2) * 0.2);
        stone.receiveShadow = true;
        this.scene.add(stone);
        cobbleIdx++;
      }
    }

    // Radial dirt & flagstone pathways to buildings and south road
    const pathMat = new THREE.MeshStandardMaterial({
      color: 0x76583c,
      roughness: 0.92,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const createPath = (x1, z1, x2, z2, width = 3.2) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const length = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const path = new THREE.Mesh(new THREE.PlaneGeometry(width, length), pathMat);
      path.rotation.x = -Math.PI / 2;
      path.rotation.z = -angle;
      path.position.set((x1 + x2) / 2, 0.028, (z1 + z2) / 2);
      path.receiveShadow = true;
      this.scene.add(path);

      // Stepping flagstones along pathway center
      const steps = Math.max(2, Math.floor(length / 2.6));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const sx = x1 + dx * t + (s % 2 === 0 ? 0.25 : -0.25);
        const sz = z1 + dz * t;
        const flagstone = new THREE.Mesh(cobbleGeo, cobbleShades[s % cobbleShades.length]);
        flagstone.position.set(sx, 0.04, sz);
        flagstone.scale.set(1.3, 1, 1.0);
        flagstone.receiveShadow = true;
        this.scene.add(flagstone);
      }
    };

    createPath(0, 0, -12, -8);
    createPath(0, 0, 12, -8);
    createPath(0, 0, -18, 10);
    createPath(0, 0, 18, 10);
    createPath(0, 14, 0, 28, 3.6);
  }

  _buildLanternPosts() {
    const lanternPositions = [
      [7.5, 7.5],
      [-7.5, 7.5],
      [7.5, -7.5],
      [-7.5, -7.5],
      [-3.6, 15.2],
      [3.6, 15.2],
    ];
    const plinthMat = new THREE.MeshStandardMaterial({ color: 0x57534e, roughness: 0.9 });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.84 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.8, roughness: 0.35 });

    lanternPositions.forEach(([lx, lz], idx) => {
      const lanternGroup = new THREE.Group();
      lanternGroup.position.set(lx, 0, lz);

      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.28, 8), plinthMat);
      plinth.position.y = 0.14;
      plinth.castShadow = true;
      lanternGroup.add(plinth);

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.13, 2.75, 8), postMat);
      post.position.y = 1.52;
      post.castShadow = true;
      lanternGroup.add(post);

      // Bracket arm pointing toward plaza center
      const inwardAngle = Math.atan2(-lx, -lz);
      const armPivot = new THREE.Group();
      armPivot.rotation.y = inwardAngle;
      armPivot.position.y = 2.82;

      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.56), postMat);
      arm.position.set(0, 0, 0.24);
      armPivot.add(arm);

      const lampCoreMat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.25,
      });
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.38, 0.28), lampCoreMat);
      lamp.position.set(0, -0.24, 0.45);
      armPivot.add(lamp);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.16, 4), ironMat);
      cap.rotation.y = Math.PI / 4;
      cap.position.set(0, -0.01, 0.45);
      armPivot.add(cap);

      // Translucent warm lantern halo glow
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0xfde68a,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      });
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.68, 14, 10), haloMat);
      halo.position.set(0, -0.24, 0.45);
      armPivot.add(halo);

      // Soft warm ground light-pool disc
      const pool = new THREE.Mesh(
        new THREE.CircleGeometry(2.3, 18),
        new THREE.MeshBasicMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.08,
          depthWrite: false,
        })
      );
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(0, -2.795, 0.45);
      armPivot.add(pool);

      const light = new THREE.PointLight(0xffd28a, 1.35, 16, 1.6);
      light.position.set(0, -0.24, 0.45);
      armPivot.add(light);

      this.lanternHalos.push({
        halo,
        light,
        baseOpacity: 0.24,
        baseIntensity: 1.35,
        phase: idx * 1.37,
      });

      lanternGroup.add(armPivot);
      this.scene.add(lanternGroup);
    });
  }

  _buildSignposts() {
    const postMat = new THREE.MeshStandardMaterial({ color: 0x5c3a1e, roughness: 0.86 });
    const plankMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.78 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.65 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9 });

    const signposts = [
      { x: -5.4, z: -1.6, arms: [{ y: 1.75, rotY: 0.65 }, { y: 1.42, rotY: -2.4 }] },
      { x: 5.4, z: -1.6, arms: [{ y: 1.75, rotY: -0.65 }, { y: 1.42, rotY: 2.4 }] },
      { x: -3.9, z: 12.6, arms: [{ y: 1.75, rotY: 0.2 }, { y: 1.42, rotY: -1.3 }] },
    ];

    for (const sp of signposts) {
      const group = new THREE.Group();
      group.position.set(sp.x, 0, sp.z);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.20, 8), stoneMat);
      base.position.y = 0.10;
      group.add(base);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 2.05, 8), postMat);
      pole.position.y = 1.05;
      pole.castShadow = true;
      group.add(pole);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.14, 4), postMat);
      cap.rotation.y = Math.PI / 4;
      cap.position.y = 2.12;
      group.add(cap);

      for (const arm of sp.arms) {
        const boardGroup = new THREE.Group();
        boardGroup.position.y = arm.y;
        boardGroup.rotation.y = arm.rotY;

        const board = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.22, 0.06), plankMat);
        board.position.x = 0.34;
        board.castShadow = true;
        boardGroup.add(board);

        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.18, 4), plankMat);
        tip.rotation.z = -Math.PI / 2;
        tip.rotation.x = Math.PI / 4;
        tip.position.x = 0.85;
        boardGroup.add(tip);

        const labelStrip = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 0.07), trimMat);
        labelStrip.position.x = 0.34;
        boardGroup.add(labelStrip);

        group.add(boardGroup);
      }

      this.scene.add(group);
    }
  }

  _buildFlowerAndBushClusters() {
    const bushShades = [0x15803d, 0x166534, 0x14532d].map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.88 })
    );
    const flowerColors = [0xfacc15, 0xf472b6, 0x60a5fa, 0xfb923c].map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.65 })
    );

    const clusterCoords = [
      [-15.5, -6.5], [-14.8, -11.5], [-9.2, -11.5],
      [15.2, -6.8], [14.6, -11.4], [9.2, -11.4],
      [-21.8, 7.6], [-14.4, 13.4], [-21.4, 13.2],
      [21.8, 7.6], [14.4, 13.4], [21.4, 13.2],
      [-11.8, 1.2], [11.8, 1.2], [-4.8, 14.4], [4.8, 14.4],
      [-3.4, -13.6], [3.4, -13.6],
    ];

    clusterCoords.forEach(([cx, cz], idx) => {
      const cluster = new THREE.Group();
      cluster.position.set(cx, 0, cz);

      for (let b = 0; b < 3; b++) {
        const radius = 0.36 + ((idx + b) % 3) * 0.11;
        const puff = new THREE.Mesh(
          new THREE.DodecahedronGeometry(radius, 0),
          bushShades[(idx + b) % bushShades.length]
        );
        const angle = (b / 3) * Math.PI * 2 + idx;
        puff.position.set(Math.cos(angle) * 0.28, radius * 0.72, Math.sin(angle) * 0.28);
        puff.castShadow = true;
        cluster.add(puff);
      }

      for (let f = 0; f < 5; f++) {
        const fa = (f / 5) * Math.PI * 2 + idx * 0.7;
        const fr = 0.22 + (f % 3) * 0.16;
        const blossom = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 6, 6),
          flowerColors[(idx + f) % flowerColors.length]
        );
        blossom.position.set(Math.cos(fa) * fr, 0.36 + (f % 2) * 0.12, Math.sin(fa) * fr);
        cluster.add(blossom);
      }

      this.scene.add(cluster);
    });
  }

  _buildPerimeterFences() {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b3e1b, roughness: 0.88 });
    const postGeo = new THREE.BoxGeometry(0.18, 0.95, 0.18);

    const addFenceArc = (points) => {
      for (let i = 0; i < points.length - 1; i++) {
        const [x1, z1] = points[i];
        const [x2, z2] = points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const dist = Math.hypot(dx, dz);
        const angle = Math.atan2(dx, dz);
        const postsCount = Math.max(2, Math.round(dist / 2.6));

        for (let p = 0; p <= postsCount; p++) {
          if (i > 0 && p === 0) continue;
          const t = p / postsCount;
          const post = new THREE.Mesh(postGeo, woodMat);
          post.position.set(x1 + dx * t, 0.475, z1 + dz * t);
          post.castShadow = true;
          this.scene.add(post);
        }

        const railGeo = new THREE.BoxGeometry(0.08, 0.09, dist);
        for (const ry of [0.38, 0.72]) {
          const rail = new THREE.Mesh(railGeo, woodMat);
          rail.position.set((x1 + x2) / 2, ry, (z1 + z2) / 2);
          rail.rotation.y = angle;
          rail.castShadow = true;
          this.scene.add(rail);
        }
      }
    };

    addFenceArc([
      [-4.6, 22.5], [-12.5, 22.0], [-20.5, 18.5], [-25.0, 12.0],
      [-25.5, 2.0], [-23.0, -9.0], [-18.0, -17.0], [-9.5, -21.5], [-3.6, -22.5],
    ]);
    addFenceArc([
      [4.6, 22.5], [12.5, 22.0], [20.5, 18.5], [25.0, 12.0],
      [25.5, 2.0], [23.0, -9.0], [18.0, -17.0], [9.5, -21.5], [3.6, -22.5],
    ]);
  }

  _buildVariedTrees() {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3d2817, roughness: 0.9 });
    const pineMats = [0x14532d, 0x166534, 0x114726].map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.84 })
    );
    const oakMats = [0x15803d, 0x3f6212, 0x166534].map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.82 })
    );

    const treePositions = [
      [-28, -20], [-34, -5], [-32, 18], [-24, 28],
      [28, -20], [35, -4], [30, 20], [22, 28],
      [-10, -28], [10, -28], [-9, 31], [9, 31],
      [-29, 6], [29, 6], [-22, -26], [22, -26],
      [-35, -16], [35, 12],
    ];

    treePositions.forEach(([tx, tz], idx) => {
      const treeGroup = new THREE.Group();
      const scale = 0.88 + (idx % 4) * 0.14;
      const isOak = idx % 3 === 1;

      if (isOak) {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.50, 2.1, 8), trunkMat);
        trunk.position.y = 1.05;
        trunk.castShadow = true;
        treeGroup.add(trunk);

        const canopyOffsets = [
          [0, 3.0, 0, 1.55],
          [-0.95, 2.55, 0.55, 1.15],
          [0.95, 2.6, -0.45, 1.18],
          [0.2, 2.7, 0.9, 1.05],
        ];
        canopyOffsets.forEach(([cx, cy, cz, cr], cIdx) => {
          const puff = new THREE.Mesh(
            new THREE.DodecahedronGeometry(cr, 1),
            oakMats[(idx + cIdx) % oakMats.length]
          );
          puff.position.set(cx, cy, cz);
          puff.castShadow = true;
          treeGroup.add(puff);
        });
      } else {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.45, 1.8, 8), trunkMat);
        trunk.position.y = 0.9;
        trunk.castShadow = true;
        treeGroup.add(trunk);

        const tiers = [
          { r: 2.15, h: 2.4, y: 2.35 },
          { r: 1.65, h: 2.1, y: 3.45 },
          { r: 1.10, h: 1.75, y: 4.50 },
        ];
        tiers.forEach((tier, tIdx) => {
          const cone = new THREE.Mesh(
            new THREE.ConeGeometry(tier.r, tier.h, 8),
            pineMats[(idx + tIdx) % pineMats.length]
          );
          cone.position.y = tier.y;
          cone.rotation.y = tIdx * 0.45;
          cone.castShadow = true;
          treeGroup.add(cone);
        });
      }

      treeGroup.position.set(tx, 0, tz);
      treeGroup.rotation.y = idx * 0.9;
      treeGroup.scale.setScalar(scale);
      this.scene.add(treeGroup);
    });
  }

  /**
   * Synchronizes Three.js scene meshes from the flat WASM render buffer.
   * Format per entity (9 floats):
   * [guid_lo, guid_hi, x, y, z, yaw, hp_pct, cast_pct, entity_type]
   */
  syncEntities(renderBuffer, localPlayerGuid = null) {
    if (!renderBuffer || renderBuffer.length === 0) {
      for (const [guid, mesh] of this.entities.entries()) {
        this.scene.remove(mesh);
        disposeHierarchy(mesh);
        this.entities.delete(guid);
      }
      return;
    }
    // Reuse the same Set / typed-array view across frames to avoid per-frame garbage.
    const activeGuids = (this._activeGuids ??= new Set());
    activeGuids.clear();
    const entityStride = 9;
    const count = Math.floor(renderBuffer.length / entityStride);
    const localBigInt = localPlayerGuid !== null ? BigInt(localPlayerGuid) : null;
    let uint32View = this._entityU32View;
    if (
      !uint32View ||
      uint32View.buffer !== renderBuffer.buffer ||
      uint32View.byteOffset !== renderBuffer.byteOffset ||
      uint32View.length !== renderBuffer.length
    ) {
      uint32View = new Uint32Array(
        renderBuffer.buffer,
        renderBuffer.byteOffset,
        renderBuffer.length
      );
      this._entityU32View = uint32View;
    }

    for (let i = 0; i < count; i++) {
      const offset = i * entityStride;
      const guidLo = BigInt(uint32View[offset]);
      const guidHi = BigInt(uint32View[offset + 1]);
      const guid = (guidHi << 32n) | guidLo;
      const x = renderBuffer[offset + 2];
      const y = renderBuffer[offset + 3];
      const z = renderBuffer[offset + 4];
      const yaw = renderBuffer[offset + 5];
      const hpPct = renderBuffer[offset + 6];
      const _castPct = renderBuffer[offset + 7];
      const entityType = Math.floor(renderBuffer[offset + 8]);

      activeGuids.add(guid);

      let group = this.entities.get(guid);
      const isLocal = localBigInt !== null && guid === localBigInt;
      if (!group) {
        group = this.createEntityMesh(entityType, isLocal);
        group.userData.bobPhase = Number(guid % 997n) * 0.13;
        group.userData.entityId = String(guid);
        group.userData.entityType = entityType;
        group.userData.lastPosX = x;
        group.userData.lastPosZ = z;
        group.userData.moveSpeed = 0;
        group.userData.stridePhase = 0;
        this.entities.set(guid, group);
        this.scene.add(group);

        // Apply any pre-registered label or default label for players
        const storedLabel = this._entityLabels?.get(String(guid));
        if (storedLabel) {
          this._applyEntityLabel(group, storedLabel.name, storedLabel.subtitle, storedLabel.options);
        } else if (isLocal) {
          this._applyEntityLabel(group, "You", "", { nameColor: "#7dd3fc", borderColor: "rgba(56, 189, 248, 0.55)" });
        } else if (entityType === 1) {
          this._applyEntityLabel(group, `Traveler #${String(guid).slice(-4)}`, "", { nameColor: "#a7f3d0" });
        }

        // Apply highlight if this entity is the active target
        if (this._highlightedTargetKey && this._highlightedTargetKey === String(guid)) {
          this._applyTargetHighlight(group, true);
        }
      } else {
        const dx = x - (group.userData.lastPosX ?? x);
        const dz = z - (group.userData.lastPosZ ?? z);
        const horizDist = Math.hypot(dx, dz);
        group.userData.lastPosX = x;
        group.userData.lastPosZ = z;
        // Accumulate recent horizontal displacement for smooth stride animation
        group.userData.pendingDisplacement = (group.userData.pendingDisplacement || 0) + horizDist;
      }

      // Update position & rotation
      group.position.set(x, y, z);
      group.rotation.y = yaw;

      // Update health bar visibility and damage feedback
      const rawHp = Number.isFinite(hpPct) ? hpPct : 1.0;
      const clampedHp = rawHp < 0 ? rawHp : Math.max(0.0, Math.min(1.0, rawHp));
      const prevHp = group.userData._lastHpPct;
      if (clampedHp >= 0 && typeof prevHp === "number" && prevHp >= 0 && clampedHp < prevHp - 0.01) {
        const dropPct = Math.max(1, Math.round((prevHp - clampedHp) * 100));
        this.spawnFloatingSprite({ x, y: y + 2.5, z }, `-${dropPct}%`, "#ef4444");
        this.audio?.playHullHit?.();
        if (isLocal) {
          this.triggerCameraRecoil(0.2, 150);
        }
      }
      group.userData._lastHpPct = clampedHp;

      if (group.userData.hpBar) {
        updateHealthBarSprite(group.userData.hpBar, clampedHp);
      }
    }

    // Remove despawned entity meshes and release GPU memory
    for (const [guid, mesh] of this.entities.entries()) {
      if (!activeGuids.has(guid)) {
        this.scene.remove(mesh);
        disposeHierarchy(mesh);
        this.entities.delete(guid);
      }
    }
  }

  /**
   * Updates world objects from flat WASM render buffer (16 floats per object).
   */
  updateWorldObjects(buffer) {
    this.worldObjects.updateFromBuffer(buffer);
  }

  /**
   * Factory creating articulated character meshes based on entity type.
   * Safe to invoke directly on `WorldRenderer.prototype` without an instance.
   */
  createEntityMesh(entityType, isLocalPlayer) {
    const group = new THREE.Group();
    const bodyGroup = new THREE.Group();
    group.add(bodyGroup);
    group.userData.bodyGroup = bodyGroup;

    // Ground contact shadow disc
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.65, 20),
      new THREE.MeshBasicMaterial({
        color: 0x05080f,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.015;
    group.add(shadow);

    let ringColor = 0x10b981;
    let ringInner = 0.68;
    let ringOuter = 0.78;
    let ringOpacity = 0.45;

    if (isLocalPlayer) {
      group.userData.rig = buildHumanoidBody(
        bodyGroup,
        { tunic: 0x2563eb, trim: 0x93c5fd, cloak: 0x1d4ed8, hat: 0x1e40af },
        { hasCloak: true, hasPauldrons: true, hatStyle: "helm" }
      );
      ringColor = 0x38bdf8;
      ringInner = 0.72;
      ringOuter = 0.86;
      ringOpacity = 0.78;

      // Ground directional facing triangle pointer on local selection ring
      const dirTip = new THREE.Mesh(
        new THREE.ConeGeometry(0.18, 0.34, 3),
        new THREE.MeshBasicMaterial({ color: 0x60a5fa })
      );
      dirTip.rotation.x = Math.PI / 2;
      dirTip.position.set(0, 0.055, 0.98);
      group.add(dirTip);
    } else if (entityType === 1) {
      group.userData.rig = buildHumanoidBody(
        bodyGroup,
        { tunic: 0x10b981, trim: 0xd97706, hat: 0x065f46 },
        { hasBackpack: true, hasPauldrons: true, hatStyle: "traveler" }
      );
      ringColor = 0x10b981;
    } else if (entityType === 2) {
      // Villager NPC: default merchant robe, satchel, handheld lantern, warm aura ring & golden marker
      group.userData.rig = buildHumanoidBody(
        bodyGroup,
        { tunic: 0x8b5cf6, trim: 0xf59e0b, hat: 0x6d28d9 },
        { hasSatchel: true, hasLantern: true, hatStyle: "merchant" }
      );
      ringColor = 0xf59e0b;
      ringInner = 0.82;
      ringOuter = 0.98;
      ringOpacity = 0.65;

      // Floating golden merchant diamond marker
      const markerGeo = new THREE.OctahedronGeometry(0.24);
      const markerMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        metalness: 0.8,
        roughness: 0.2,
        emissive: 0xd97706,
        emissiveIntensity: 0.55,
      });
      const marker = new THREE.Mesh(markerGeo, markerMat);
      marker.position.y = 3.35;
      group.add(marker);
      group.userData.marker = marker;
    } else {
      // Hostile Mob / Creature: armored crimson golem/raider silhouette
      const armorMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.5, metalness: 0.25 });
      const darkIronMat = new THREE.MeshStandardMaterial({ color: 0x450a0a, roughness: 0.6, metalness: 0.4 });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });

      const core = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 0.9), armorMat);
      core.position.y = 0.95;
      core.castShadow = true;
      bodyGroup.add(core);

      const helm = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.52, 0.62), darkIronMat);
      helm.position.set(0, 1.72, 0.05);
      bodyGroup.add(helm);

      for (const side of [-1, 1]) {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.36, 6), darkIronMat);
        horn.position.set(side * 0.28, 2.05, 0.05);
        horn.rotation.z = side * -0.4;
        bodyGroup.add(horn);

        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.05), eyeMat);
        eye.position.set(side * 0.14, 1.74, 0.36);
        bodyGroup.add(eye);
      }

      ringColor = 0xef4444;
    }

    // Ground selection / interaction aura ring
    const groundRing = new THREE.Mesh(
      new THREE.RingGeometry(ringInner, ringOuter, 28),
      new THREE.MeshBasicMaterial({
        color: ringColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: ringOpacity,
        depthWrite: false,
      })
    );
    groundRing.rotation.x = -Math.PI / 2;
    groundRing.position.y = 0.048;
    group.add(groundRing);
    if (entityType === 2 && !isLocalPlayer) {
      group.userData.auraRing = groundRing;
    }

    // Billboarded overhead health bar (hidden when full health or hpPct < 0)
    const hpBar = createHealthBarSprite({ scaleX: 1.5, scaleY: 0.22 });
    hpBar.position.set(0, 2.38, 0);
    group.add(hpBar);
    group.userData.hpBar = hpBar;

    return group;
  }

  _findEntityGroup(entityId) {
    if (entityId == null || !this.entities) return null;
    try {
      const key = typeof entityId === "bigint" ? entityId : BigInt(entityId);
      const found = this.entities.get(key);
      if (found) return found;
    } catch {
      // Fall through to string comparison
    }
    const strKey = String(entityId);
    for (const [guid, group] of this.entities.entries()) {
      if (String(guid) === strKey) return group;
    }
    return this.entities.get(Number(entityId)) ?? null;
  }

  /**
   * Sets or updates the 3D overhead nameplate (and optional NPC outfit variant) for an entity.
   */
  setEntityLabel(entityId, name, subtitle = "", options = {}) {
    if (entityId == null) return;
    const key = String(entityId);
    this._entityLabels ??= new Map();
    this._entityLabels.set(key, { name, subtitle, options });

    const group = this._findEntityGroup(entityId);
    if (group) {
      this._applyEntityLabel(group, name, subtitle, options);
    }
  }

  /**
   * Removes an entity's 3D overhead nameplate and disposes its sprite resources.
   */
  clearEntityLabel(entityId) {
    if (entityId == null) return;
    this._entityLabels?.delete(String(entityId));
    const group = this._findEntityGroup(entityId);
    if (group && group.userData.nameplate) {
      group.remove(group.userData.nameplate);
      disposeHierarchy(group.userData.nameplate);
      group.userData.nameplate = null;
    }
  }

  _applyEntityLabel(group, name, subtitle = "", options = {}) {
    if (!group) return;
    if (group.userData.nameplate) {
      group.remove(group.userData.nameplate);
      disposeHierarchy(group.userData.nameplate);
      group.userData.nameplate = null;
    }
    const safeName = String(name || "").trim();
    if (safeName.length > 0) {
      const nameplate = createNameplateSprite(safeName, subtitle, options);
      nameplate.position.set(0, subtitle ? 2.86 : 2.74, 0);
      group.add(nameplate);
      group.userData.nameplate = nameplate;
    }

    const variant = resolveNpcVariant(name, subtitle, options.variant || options.role);
    if (variant) {
      this._applyNpcOutfit(group, variant);
    }
  }

  _applyNpcOutfit(group, variant) {
    if (!group || !group.userData.rig || !group.userData.bodyGroup) return;
    if (group.userData.npcVariant === variant) return;
    group.userData.npcVariant = variant;

    const rig = group.userData.rig;
    const bodyGroup = group.userData.bodyGroup;

    // Remove any previous variant accent group
    if (group.userData.outfitAccent) {
      bodyGroup.remove(group.userData.outfitAccent);
      disposeHierarchy(group.userData.outfitAccent);
      group.userData.outfitAccent = null;
    }

    const accentGroup = new THREE.Group();

    if (variant === "blacksmith") {
      rig.tunicMat?.color.setHex(0x3f3f46);
      rig.trimMat?.color.setHex(0xf59e0b);
      rig.hatMat?.color.setHex(0x27272a);
      if (rig.lanternGlowMat) {
        rig.lanternGlowMat.color.setHex(0xfbbf24);
        rig.lanternGlowMat.emissive.setHex(0xea580c);
        rig.lanternGlowMat.emissiveIntensity = 1.45;
      }
      // Charcoal leather blacksmith apron
      const apronMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.9 });
      const apron = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.72, 0.08), apronMat);
      apron.position.set(0, 0.80, 0.36);
      apron.castShadow = true;
      accentGroup.add(apron);
      // Warm amber forge ring
      if (group.userData.auraRing?.material?.color) {
        group.userData.auraRing.material.color.setHex(0xf59e0b);
      }
      if (group.userData.marker?.material?.color) {
        group.userData.marker.material.color.setHex(0xf59e0b);
      }
    } else if (variant === "herbalist") {
      rig.tunicMat?.color.setHex(0x065f46);
      rig.trimMat?.color.setHex(0x6ee7b7);
      rig.hatMat?.color.setHex(0x047857);
      if (rig.lanternGlowMat) {
        rig.lanternGlowMat.color.setHex(0x6ee7b7);
        rig.lanternGlowMat.emissive.setHex(0x10b981);
        rig.lanternGlowMat.emissiveIntensity = 1.15;
      }
      // Emerald herbalist cloak
      const cloakMat = new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.78 });
      const cloak = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.88, 0.10), cloakMat);
      cloak.position.set(0, 0.92, -0.34);
      cloak.rotation.x = 0.16;
      cloak.castShadow = true;
      accentGroup.add(cloak);
      if (group.userData.auraRing?.material?.color) {
        group.userData.auraRing.material.color.setHex(0x34d399);
      }
      if (group.userData.marker?.material?.color) {
        group.userData.marker.material.color.setHex(0x34d399);
      }
    } else if (variant === "elder") {
      rig.tunicMat?.color.setHex(0x6d28d9);
      rig.trimMat?.color.setHex(0xfbbf24);
      rig.hatMat?.color.setHex(0x4c1d95);
      if (rig.lanternGlowMat) {
        rig.lanternGlowMat.color.setHex(0xfef08a);
        rig.lanternGlowMat.emissive.setHex(0xfbbf24);
        rig.lanternGlowMat.emissiveIntensity = 1.3;
      }
      // Royal purple mantle + gold stole trim
      const robeMat = new THREE.MeshStandardMaterial({ color: 0x5b21b6, roughness: 0.72 });
      const mantle = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.92, 0.12), robeMat);
      mantle.position.set(0, 0.94, -0.34);
      mantle.rotation.x = 0.15;
      mantle.castShadow = true;
      accentGroup.add(mantle);

      const goldMat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        metalness: 0.75,
        roughness: 0.25,
      });
      const stole = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.70, 0.06), goldMat);
      stole.position.set(0, 0.94, 0.37);
      accentGroup.add(stole);
      if (group.userData.auraRing?.material?.color) {
        group.userData.auraRing.material.color.setHex(0xfbbf24);
      }
      if (group.userData.marker?.material?.color) {
        group.userData.marker.material.color.setHex(0xfbbf24);
      }
    }

    bodyGroup.add(accentGroup);
    group.userData.outfitAccent = accentGroup;
  }

  /**
   * Highlights the active target entity with a pulsing 3D selection ring and floating `[E]` badge.
   */
  setHighlightedTarget(entityId) {
    const nextKey = entityId == null ? null : String(entityId);
    if (this._highlightedTargetKey === nextKey) return;

    if (this._highlightedTargetKey !== null) {
      const prevGroup = this._findEntityGroup(this._highlightedTargetKey);
      if (prevGroup) this._applyTargetHighlight(prevGroup, false);
    }

    this._highlightedTargetKey = nextKey;

    if (nextKey !== null) {
      const nextGroup = this._findEntityGroup(nextKey);
      if (nextGroup) this._applyTargetHighlight(nextGroup, true);
    }
  }

  _applyTargetHighlight(group, active) {
    if (!group) return;
    if (active) {
      if (!group.userData.targetRing) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.02, 1.24, 36),
          new THREE.MeshBasicMaterial({
            color: 0xfbbf24,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.9,
            depthWrite: false,
          })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.06;
        group.add(ring);
        group.userData.targetRing = ring;
      }
      group.userData.targetRing.visible = true;

      if (!group.userData.promptBadge && group.userData.entityType === 2) {
        const badge = createPromptBadgeSprite("[E]");
        badge.position.set(0, 3.82, 0);
        group.add(badge);
        group.userData.promptBadge = badge;
      }
      if (group.userData.promptBadge) {
        group.userData.promptBadge.visible = true;
      }
    } else {
      if (group.userData.targetRing) {
        group.userData.targetRing.visible = false;
      }
      if (group.userData.promptBadge) {
        group.userData.promptBadge.visible = false;
      }
    }
  }

  /**
   * Raycasts against entity meshes at viewport client coordinates and returns entityId string or null.
   */
  pickEntityAtClientCoords(clientX, clientY) {
    if (!this.camera || !this.renderer?.domElement || !this.entities || this.entities.size === 0) {
      return null;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;

    this._pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._pointerNdc, this.camera);

    const targets = [];
    for (const [guid, group] of this.entities.entries()) {
      const targetObj = group.userData.bodyGroup || group;
      targetObj.userData._pickId = String(guid);
      targets.push(targetObj);
    }

    const hits = this._raycaster.intersectObjects(targets, true);
    for (const hit of hits) {
      let node = hit.object;
      while (node) {
        if (node.userData && typeof node.userData._pickId === "string") {
          return node.userData._pickId;
        }
        node = node.parent;
      }
    }
    return null;
  }

  /**
   * Follows local player position with interactive spherical orbit camera.
   */
  updateCamera(targetPos) {
    if (!targetPos || !this.camera) return;

    // Center AOI ring on player
    if (this.aoiRing) {
      this.aoiRing.position.x = targetPos.x;
      this.aoiRing.position.z = targetPos.z;
    }

    const targetOffsetY = 1.5;
    const cosPitch = Math.cos(this.orbitPitch);
    const sinPitch = Math.sin(this.orbitPitch);
    const sinYaw = Math.sin(this.orbitYaw);
    const cosYaw = Math.cos(this.orbitYaw);

    const cx = targetPos.x + this.orbitDistance * sinYaw * cosPitch;
    const cy = targetPos.y + targetOffsetY + this.orbitDistance * sinPitch;
    const cz = targetPos.z + this.orbitDistance * cosYaw * cosPitch;

    this._desiredCamPos.set(cx, cy, cz);
    if (!this._camInitialized) {
      this.camera.position.copy(this._desiredCamPos);
      this._camInitialized = true;
    } else {
      this.camera.position.lerp(this._desiredCamPos, 0.16);
    }
    this.camera.lookAt(targetPos.x, targetPos.y + targetOffsetY, targetPos.z);
    this._applyCameraRecoil();
  }

  /**
   * Triggers a subtle damped camera recoil kick.
   */
  triggerCameraRecoil(intensity = 0.14, durationMs = 140) {
    const safeIntensity = Math.max(0, Math.min(1.5, Number(intensity) || 0.14));
    const safeDuration = Math.max(30, Number(durationMs) || 140);
    this._recoilState = {
      intensity: safeIntensity,
      durationMs: safeDuration,
      startedAt: performance.now(),
      dirX: (Math.random() - 0.5) * 2,
      dirY: 0.6 + Math.random() * 0.4,
    };
  }

  _applyCameraRecoil() {
    if (!this._recoilState || !this.camera) return;
    const elapsed = performance.now() - this._recoilState.startedAt;
    if (elapsed >= this._recoilState.durationMs) {
      this._recoilState = null;
      return;
    }
    const remaining = 1.0 - elapsed / this._recoilState.durationMs;
    const kick = Math.sin(elapsed * 0.065) * this._recoilState.intensity * remaining * remaining;
    this.camera.position.x += this._recoilState.dirX * kick * 0.45;
    this.camera.position.y += this._recoilState.dirY * kick;
  }

  /**
   * Spawns a floating feedback sprite (e.g., damage or loot) that rises and fades out.
   */
  spawnFloatingSprite(pos, text, color = "#fef08a", options = {}) {
    if (!pos || !this.scene) return null;
    const durationMs = Math.max(120, Number(options.durationMs) || 900);
    let map = null;
    if (typeof document !== "undefined" && typeof document.createElement === "function") {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 256;
        canvas.height = 64;
        const ctx = canvas.getContext?.("2d");
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.font = "bold 28px system-ui, -apple-system, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineWidth = 4;
          ctx.strokeStyle = "rgba(15, 23, 42, 0.85)";
          ctx.strokeText(String(text), 128, 32);
          ctx.fillStyle = color;
          ctx.fillText(String(text), 128, 32);
          map = new THREE.CanvasTexture(canvas);
        }
      } catch {
        map = null;
      }
    }

    const mat = new THREE.SpriteMaterial({
      map,
      color: map ? 0xffffff : color,
      transparent: true,
      opacity: 1.0,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(pos.x, pos.y, pos.z);
    sprite.scale.set(options.scaleX ?? 2.6, options.scaleY ?? 0.65, 1);
    sprite.renderOrder = 12;
    this.scene.add(sprite);

    const entry = {
      sprite,
      mat,
      map,
      startedAt: performance.now(),
      durationMs,
      baseY: pos.y,
      riseSpeed: options.riseSpeed ?? 1.25,
    };
    this.floatingSprites.push(entry);
    return sprite;
  }

  /**
   * Spawns a short-lived burst of 3D particles at `pos`.
   */
  spawnParticleBurst(pos, color = 0xfbbf24, count = 10, durationMs = 480) {
    if (!pos || !this.scene) return null;
    const group = new THREE.Group();
    group.position.set(pos.x, pos.y, pos.z);
    const geo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const particles = [];
    const safeCount = Math.max(1, Math.min(32, count));
    for (let i = 0; i < safeCount; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = 1.8 + Math.random() * 3.4;
      group.add(mesh);
      particles.push({
        mesh,
        vx: Math.sin(phi) * Math.cos(theta) * speed,
        vy: Math.abs(Math.cos(phi)) * speed + 0.8,
        vz: Math.sin(phi) * Math.sin(theta) * speed,
      });
    }
    this.scene.add(group);
    this.particleBursts.push({
      group,
      geo,
      mat,
      particles,
      startedAt: performance.now(),
      lastAt: performance.now(),
      durationMs: Math.max(80, durationMs),
    });
    return group;
  }

  setPartitionsVisible(visible) {
    if (this.partitionGroup) {
      this.partitionGroup.visible = Boolean(visible);
    }
  }

  setGridVisible(visible) {
    if (this.gridHelper) {
      this.gridHelper.visible = Boolean(visible);
    }
  }

  setAoiVisible(visible) {
    if (this.aoiRing) {
      this.aoiRing.visible = Boolean(visible);
    }
  }

  setWireframe(wireframe) {
    this.scene.traverse((child) => {
      if (child.isMesh && child.material) {
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => {
            if (m) m.wireframe = wireframe;
          });
        } else {
          child.material.wireframe = wireframe;
        }
      }
    });
  }

  /**
   * Triggers a brief 3D migration flash ring on an entity when it crosses a partition boundary.
   */
  triggerMigrationFlash(entityId) {
    if (entityId == null || !this.entities) return;
    const key = typeof entityId === "bigint" ? entityId : BigInt(entityId);
    const group = this.entities.get(key) ?? this.entities.get(Number(entityId));
    if (!group) return;

    if (!group.userData.migrationRing) {
      const ringGeo = new THREE.RingGeometry(0.9, 1.35, 24);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.12;
      ring.visible = false;
      group.add(ring);
      group.userData.migrationRing = ring;
    }

    group.userData.migrationFlashUntil = performance.now() + 1100;
    group.userData.migrationRing.visible = true;
  }

  render() {
    const now = performance.now();
    const dt = this._lastRenderAt ? Math.min(0.05, Math.max(0.001, (now - this._lastRenderAt) / 1000)) : 0.016;
    this._lastRenderAt = now;
    const angle = now * 0.002;

    // Animate stride swing, idle breathing bob, NPC aura pulses, target highlight & markers
    for (const group of this.entities.values()) {
      const phase = group.userData.bobPhase || 0;
      const disp = group.userData.pendingDisplacement || 0;
      group.userData.pendingDisplacement = 0;
      const instantSpeed = disp / dt;
      const prevSpeed = group.userData.moveSpeed || 0;
      const smoothedSpeed = prevSpeed + (Math.min(12, instantSpeed) - prevSpeed) * Math.min(1, dt * 10);
      group.userData.moveSpeed = smoothedSpeed;

      const isMoving = smoothedSpeed > 0.25;
      const rig = group.userData.rig;
      if (rig && rig.leftLeg && rig.rightLeg && rig.leftArm && rig.rightArm) {
        if (isMoving) {
          group.userData.stridePhase = (group.userData.stridePhase || 0) + dt * (6.5 + smoothedSpeed * 0.65);
          const strideAmp = Math.min(0.68, 0.22 + smoothedSpeed * 0.06);
          const swing = Math.sin(group.userData.stridePhase) * strideAmp;
          rig.leftLeg.rotation.x = swing;
          rig.rightLeg.rotation.x = -swing;
          rig.leftArm.rotation.x = -swing * 0.72;
          rig.rightArm.rotation.x = swing * 0.72;
          if (group.userData.bodyGroup) {
            group.userData.bodyGroup.position.y = Math.abs(Math.sin(group.userData.stridePhase)) * 0.085;
          }
        } else {
          const damp = Math.max(0, 1 - dt * 12);
          rig.leftLeg.rotation.x *= damp;
          rig.rightLeg.rotation.x *= damp;
          rig.leftArm.rotation.x *= damp;
          rig.rightArm.rotation.x *= damp;
          if (group.userData.bodyGroup) {
            group.userData.bodyGroup.position.y = Math.sin(now * 0.0032 + phase) * 0.04;
          }
        }
      } else if (group.userData.bodyGroup) {
        group.userData.bodyGroup.position.y = Math.sin(now * 0.0032 + phase) * 0.045;
      }

      if (group.userData.marker) {
        group.userData.marker.rotation.y = angle;
        group.userData.marker.position.y = 3.35 + Math.sin(now * 0.003 + phase) * 0.08;
      }
      if (group.userData.auraRing && group.userData.auraRing.material) {
        group.userData.auraRing.material.opacity = 0.52 + 0.18 * Math.sin(now * 0.004 + phase);
      }
      if (group.userData.targetRing && group.userData.targetRing.visible) {
        const pulse = 1.0 + Math.sin(now * 0.0065) * 0.09;
        group.userData.targetRing.scale.set(pulse, pulse, 1);
        if (group.userData.targetRing.material) {
          group.userData.targetRing.material.opacity = 0.65 + Math.sin(now * 0.0065) * 0.25;
        }
      }
      if (group.userData.promptBadge && group.userData.promptBadge.visible) {
        group.userData.promptBadge.position.y = 3.82 + Math.sin(now * 0.005) * 0.08;
      }
      if (group.userData.migrationRing) {
        const remaining = (group.userData.migrationFlashUntil || 0) - now;
        if (remaining > 0) {
          const progress = 1.0 - remaining / 1100;
          const scale = 1.0 + progress * 1.4;
          group.userData.migrationRing.visible = true;
          group.userData.migrationRing.scale.set(scale, scale, 1);
          group.userData.migrationRing.material.opacity = Math.max(0, (1.0 - progress) * 0.85);
        } else {
          group.userData.migrationRing.visible = false;
        }
      }
    }

    // Subtle warm candle flicker for village plaza lanterns
    for (const entry of this.lanternHalos) {
      const wave = Math.sin(now * 0.005 + entry.phase) * 0.5 + Math.sin(now * 0.011 + entry.phase) * 0.5;
      if (entry.halo?.material) {
        entry.halo.material.opacity = entry.baseOpacity + wave * 0.04;
      }
      if (entry.light) {
        entry.light.intensity = entry.baseIntensity + wave * 0.15;
      }
    }

    // Update floating feedback sprites
    for (let i = this.floatingSprites.length - 1; i >= 0; i--) {
      const item = this.floatingSprites[i];
      const elapsed = now - item.startedAt;
      if (elapsed >= item.durationMs) {
        this.scene.remove(item.sprite);
        item.map?.dispose?.();
        item.mat?.dispose?.();
        this.floatingSprites.splice(i, 1);
      } else {
        const progress = elapsed / item.durationMs;
        item.sprite.position.y = item.baseY + progress * item.riseSpeed;
        item.mat.opacity = Math.max(0, 1.0 - progress * progress);
      }
    }

    // Update particle bursts
    for (let i = this.particleBursts.length - 1; i >= 0; i--) {
      const burst = this.particleBursts[i];
      const elapsed = now - burst.startedAt;
      if (elapsed >= burst.durationMs) {
        this.scene.remove(burst.group);
        burst.geo?.dispose?.();
        burst.mat?.dispose?.();
        this.particleBursts.splice(i, 1);
      } else {
        const dt = Math.min(0.05, (now - burst.lastAt) / 1000);
        burst.lastAt = now;
        const progress = elapsed / burst.durationMs;
        for (const p of burst.particles) {
          p.mesh.position.x += p.vx * dt;
          p.mesh.position.y += p.vy * dt;
          p.mesh.position.z += p.vz * dt;
          p.mesh.rotation.x += dt * 4;
          p.mesh.rotation.y += dt * 3;
          p.mesh.scale.setScalar(Math.max(0.05, 1.0 - progress));
        }
        burst.mat.opacity = Math.max(0, 1.0 - progress);
      }
    }

    if (this.renderer && this.camera) {
      if (this.composer && this.bloomEnabled) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    }
  }

  onResize() {
    if (!this.camera || !this.renderer) return;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(getAdaptivePixelRatio());
    this.composer?.setSize?.(window.innerWidth, window.innerHeight);
    this.bloomPass?.setSize?.(window.innerWidth, window.innerHeight);
  }

  /**
   * Removes all entity meshes and disposes their GPU resources.
   */
  clear() {
    for (const mesh of this.entities.values()) {
      this.scene.remove(mesh);
      disposeHierarchy(mesh);
    }
    this.entities.clear();
    if (this.worldObjects) {
      this.worldObjects.clear();
    }
    for (const item of this.floatingSprites) {
      this.scene.remove(item.sprite);
      item.map?.dispose?.();
      item.mat?.dispose?.();
    }
    this.floatingSprites.length = 0;
    for (const burst of this.particleBursts) {
      this.scene.remove(burst.group);
      burst.geo?.dispose?.();
      burst.mat?.dispose?.();
    }
    this.particleBursts.length = 0;
  }

  /**
   * Releases all event listeners, scene GPU resources, and the WebGL renderer.
   */
  dispose() {
    this.clear();
    this.audio?.stopVillageAmbience?.();
    if (typeof window !== "undefined" && this._onResizeBound) {
      window.removeEventListener("resize", this._onResizeBound);
    }
    this._cleanupCameraControls?.();
    this._cleanupCameraControls = null;
    this.lanternHalos.length = 0;
    this.composer?.dispose?.();
    this.bloomPass?.dispose?.();
    this.composer = null;
    this.bloomPass = null;
    disposeHierarchy(this.scene);
    this.renderer?.dispose?.();
    this.renderer?.domElement?.remove?.();
  }
}
