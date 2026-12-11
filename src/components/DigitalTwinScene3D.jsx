import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AlertTriangle, Box } from 'lucide-react';
import { getColourSwatch } from '../utils/catalogueTaxonomy.js';

/**
 * Simplified 5-Area Single-Floor Architectural Store Layout (16.8m × 16.8m):
 * 1. MEN     — Men's Wear
 * 2. WOMEN   — Women's Wear
 * 3. KIDS    — Kids' Wear (consolidated wing uniting Boys, Girls & Baby fixtures)
 * 4. TRIAL   — Trial Room (3 suites TR-01..03 with Smart Mirrors physically mounted inside)
 * 5. BILLING — Billing / Checkout Counter
 * Zero Stockroom, zero separate Smart Mirror Zone, zero separate Boys/Girls/Baby areas.
 */
export const STORE_ZONES_LAYOUT = {
  TRIAL: { x: 0.0, z: -5.85, y: 0, w: 14.8, d: 4.0, kind: 'trial_room', shortLabel: 'Trial Room', dept: 'trial', tint: '#EAF1FF', accent: '#1E52B9' },
  MEN: { x: -4.4, z: -0.6, y: 0, w: 6.4, d: 4.4, kind: 'department', shortLabel: "Men's Wear", dept: 'men', tint: '#EFF6FF', accent: '#173F91' },
  WOMEN: { x: 4.4, z: -0.6, y: 0, w: 6.4, d: 4.4, kind: 'department', shortLabel: "Women's Wear", dept: 'women', tint: '#EFF6FF', accent: '#2864DD' },
  KIDS: { x: 0.0, z: 3.4, y: 0, w: 15.2, d: 2.9, kind: 'department', shortLabel: "Kids' Wear", dept: 'kids', tint: '#EFF6FF', accent: '#5284E7' },
  BILLING: { x: 0.0, z: 6.7, y: 0, w: 7.4, d: 2.3, kind: 'billing', shortLabel: 'Billing / Checkout', dept: 'billing', tint: '#E2E8F0', accent: '#15986B' },
};

export const ZONE_LAYOUT_2FLOOR = STORE_ZONES_LAYOUT;

export const READER_POSITIONS = {
  'ZXO-01': { x: 0.0, y: 2.85, z: -0.6, zoneCode: 'WOMEN' },
  'ZXO-02': { x: 0.0, y: 2.85, z: -5.85, zoneCode: 'TRIAL' },
  'VR-01': { x: -4.4, y: 2.85, z: -0.6, zoneCode: 'MEN' },
  'VR-02': { x: 4.4, y: 2.85, z: -0.6, zoneCode: 'WOMEN' },
  'VR-03': { x: 0.0, y: 2.85, z: 3.4, zoneCode: 'KIDS' },
  'VR-04': { x: 0.0, y: 2.85, z: 6.7, zoneCode: 'BILLING' },
};

export const TRIAL_ROOM_POSITIONS = {
  'TR-01': { x: -4.2, z: -5.95, w: 3.4, d: 2.8, mirrorCode: 'Mirror-01' },
  'TR-02': { x: 0.0, z: -5.95, w: 3.4, d: 2.8, mirrorCode: 'Mirror-02' },
  'TR-03': { x: 4.2, z: -5.95, w: 3.4, d: 2.8, mirrorCode: 'Mirror-03' },
};

// Smart Mirrors physically mounted against the rear inner wall INSIDE each Trial Room
export const MIRROR_POSITIONS = {
  'Mirror-01': { x: -4.2, y: 0, z: -6.92, roomCode: 'TR-01', zoneCode: 'TRIAL' },
  'Mirror-02': { x: 0.0, y: 0, z: -6.92, roomCode: 'TR-02', zoneCode: 'TRIAL' },
  'Mirror-03': { x: 4.2, y: 0, z: -6.92, roomCode: 'TR-03', zoneCode: 'TRIAL' },
};

export const CAMERA_PRESETS = {
  perspective: { pos: [0, 15.8, 17.8], target: [0, 0, 0.2] },
  isometric: { pos: [14.2, 13.6, 14.2], target: [0, 0.2, 0] },
  top: { pos: [0, 23.8, 0.01], target: [0, 0, 0] },
};

function disposeObjectTree(root) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (m.map) m.map.dispose();
        m.dispose();
      });
    }
  });
}

function getHeatmapHex(ratio) {
  if (ratio >= 0.78) return '#EF4444';
  if (ratio >= 0.48) return '#F59E0B';
  if (ratio >= 0.2) return '#2563EB';
  return '#64748B';
}

function makeFloorDecal(code, title, metricText, accentHex, isSelected) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = isSelected ? 'rgba(30, 58, 138, 0.94)' : 'rgba(255, 255, 255, 0.92)';
  ctx.strokeStyle = isSelected ? '#2563EB' : accentHex;
  ctx.lineWidth = isSelected ? 6 : 3;
  ctx.beginPath();
  ctx.roundRect(8, 14, 496, 100, 16);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isSelected ? '#93C5FD' : accentHex;
  ctx.font = '700 26px Inter, Segoe UI, sans-serif';
  ctx.fillText(code, 28, 56);

  ctx.fillStyle = isSelected ? '#FFFFFF' : '#0F172A';
  ctx.font = '700 30px Inter, Segoe UI, sans-serif';
  ctx.fillText(String(title).slice(0, 18), 110, 56);

  ctx.fillStyle = isSelected ? '#DBEAFE' : '#475569';
  ctx.font = '600 22px Inter, Segoe UI, sans-serif';
  ctx.fillText(metricText, 28, 94);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

function makeSelectionCallout(title, subtitle, accentHex = '#2563EB') {
  const canvas = document.createElement('canvas');
  canvas.width = 440;
  canvas.height = 112;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(8, 8, 424, 96, 16);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 26px Inter, Segoe UI, sans-serif';
  ctx.fillText(String(title).slice(0, 26), 24, 48);

  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 21px Inter, Segoe UI, sans-serif';
  ctx.fillText(String(subtitle).slice(0, 34), 24, 82);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.9, 0.74, 1);
  return sprite;
}

function buildMannequin(x, z, rotY = 0, attireColor = '#1E3A8A') {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;

  const baseMat = new THREE.MeshStandardMaterial({ color: '#E2E8F0', metalness: 0.35, roughness: 0.35 });
  const skinMat = new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.45 });
  const clothMat = new THREE.MeshStandardMaterial({ color: attireColor, roughness: 0.72 });

  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.31, 0.08, 20), baseMat);
  plinth.position.y = 0.04;
  plinth.receiveShadow = true;
  g.add(plinth);

  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.85, 10), baseMat);
  stand.position.y = 0.48;
  g.add(stand);

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.62, 16), clothMat);
  torso.position.y = 1.18;
  torso.castShadow = true;
  g.add(torso);

  const shoulders = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.18), clothMat);
  shoulders.position.y = 1.44;
  shoulders.castShadow = true;
  g.add(shoulders);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 14), skinMat);
  head.position.y = 1.66;
  head.castShadow = true;
  g.add(head);

  return g;
}

function buildEntranceArch(zPos = 8.35) {
  const g = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.55, roughness: 0.3 });
  const signCanvas = document.createElement('canvas');
  signCanvas.width = 512;
  signCanvas.height = 96;
  const ctx = signCanvas.getContext('2d');
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 512, 96);
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 504, 88);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 34px Inter, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('STYLEHUB FLAGSHIP STORE', 256, 58);

  const signTex = new THREE.CanvasTexture(signCanvas);
  signTex.anisotropy = 4;

  for (const px of [-1.75, 1.75]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.3, 0.18), frameMat);
    col.position.set(px, 1.15, zPos);
    col.castShadow = true;
    g.add(col);
  }
  const header = new THREE.Mesh(new THREE.BoxGeometry(3.64, 0.45, 0.22), frameMat);
  header.position.set(0, 2.38, zPos);
  header.castShadow = true;
  g.add(header);

  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 0.38),
    new THREE.MeshBasicMaterial({ map: signTex })
  );
  board.position.set(0, 2.38, zPos + 0.12);
  g.add(board);

  return g;
}

function buildInstancedGarmentBatch(entries) {
  // Single InstancedMesh across all rack & table garment geometry instances (Phase 11 performance)
  if (!entries.length) return null;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.76 });
  const inst = new THREE.InstancedMesh(geo, mat, entries.length);
  inst.castShadow = true;
  inst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  entries.forEach((item, idx) => {
    dummy.position.set(item.x, item.y, item.z);
    dummy.rotation.set(0, item.rotY || 0, 0);
    dummy.scale.set(item.sx, item.sy, item.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
    color.set(item.color);
    inst.setColorAt(idx, color);
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  return inst;
}

function buildApparelRack(x, z, rotY = 0, width = 1.9, garmentColors = ['#1E3A8A', '#334155', '#CBD5E1', '#2563EB'], collector = null) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;

  const frameMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.65, roughness: 0.3 });
  const baseMat = new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.5 });

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(width + 0.14, 0.05, 0.56), baseMat);
  plinth.position.y = 0.025;
  plinth.receiveShadow = true;
  g.add(plinth);

  const half = width / 2;
  for (const px of [-half + 0.06, half - 0.06]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 1.38, 10), frameMat);
    post.position.set(px, 0.69, 0);
    post.castShadow = true;
    g.add(post);
  }

  const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, width, 10), frameMat);
  rail.rotation.z = Math.PI / 2;
  rail.position.y = 1.36;
  g.add(rail);

  const count = Math.max(4, Math.floor(width / 0.24));
  for (let i = 0; i < count; i += 1) {
    const gx = -half + 0.2 + i * ((width - 0.4) / Math.max(1, count - 1));
    const col = garmentColors[i % garmentColors.length];
    if (collector) {
      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);
      collector.push({
        x: x + gx * cos,
        y: 1.02,
        z: z - gx * sin,
        rotY,
        sx: 0.11,
        sy: 0.58,
        sz: 0.34,
        color: col,
      });
    } else {
      const garment = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.58, 0.34),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.75 })
      );
      garment.position.set(gx, 1.02, 0);
      garment.castShadow = true;
      g.add(garment);
    }
  }
  return g;
}

function buildDisplayTable(x, z, w = 1.45, d = 0.9, accentColors = ['#1E3A8A', '#F8FAFC', '#64748B', '#2563EB'], collector = null) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);

  const topMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.35, metalness: 0.05 });
  const legMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.5, roughness: 0.4 });

  const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), topMat);
  top.position.y = 0.72;
  top.castShadow = true;
  top.receiveShadow = true;
  g.add(top);

  for (const lx of [-w / 2 + 0.08, w / 2 - 0.08]) {
    for (const lz of [-d / 2 + 0.08, d / 2 - 0.08]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.7, 0.05), legMat);
      leg.position.set(lx, 0.35, lz);
      g.add(leg);
    }
  }

  for (let i = 0; i < 4; i += 1) {
    const sx = i % 2 === 0 ? -0.32 : 0.32;
    const sz = i < 2 ? -0.18 : 0.18;
    for (let s = 0; s < 2; s += 1) {
      const col = accentColors[(i + s) % accentColors.length];
      if (collector) {
        collector.push({
          x: x + sx,
          y: 0.78 + s * 0.065,
          z: z + sz,
          rotY: 0,
          sx: 0.36,
          sy: 0.06,
          sz: 0.28,
          color: col,
        });
      } else {
        const stack = new THREE.Mesh(
          new THREE.BoxGeometry(0.36, 0.06, 0.28),
          new THREE.MeshStandardMaterial({ color: col, roughness: 0.8 })
        );
        stack.position.set(sx, 0.78 + s * 0.065, sz);
        stack.castShadow = true;
        g.add(stack);
      }
    }
  }
  return g;
}

function buildBoutiqueRoundRack(x, z, colors = ['#2563EB', '#E2E8F0', '#1E3A8A', '#60A5FA'], collector = null) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#94A3B8', metalness: 0.8, roughness: 0.25 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.05, 20), chromeMat);
  base.position.y = 0.025;
  g.add(base);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.32, 14), chromeMat);
  pole.position.y = 0.66;
  pole.castShadow = true;
  g.add(pole);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.02, 10, 28), chromeMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 1.28;
  g.add(ring);

  for (let i = 0; i < 8; i += 1) {
    const angle = (i / 8) * Math.PI * 2;
    const col = colors[i % colors.length];
    if (collector) {
      collector.push({
        x: x + Math.cos(angle) * 0.54,
        y: 0.96,
        z: z + Math.sin(angle) * 0.54,
        rotY: -angle,
        sx: 0.1,
        sy: 0.56,
        sz: 0.24,
        color: col,
      });
    } else {
      const item = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.56, 0.24),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.75 })
      );
      item.position.set(Math.cos(angle) * 0.54, 0.96, Math.sin(angle) * 0.54);
      item.rotation.y = -angle;
      item.castShadow = true;
      g.add(item);
    }
  }
  return g;
}

function buildStockroomBay(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const steelMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.6, roughness: 0.4 });
  const shelfMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.5 });
  const toteMat = new THREE.MeshStandardMaterial({ color: '#94A3B8', roughness: 0.6 });
  const toteAltMat = new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.6 });

  for (const ux of [-1.05, 1.05]) {
    for (const uz of [-0.36, 0.36]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.0, 0.06), steelMat);
      post.position.set(ux, 1.0, uz);
      post.castShadow = true;
      g.add(post);
    }
  }
  for (const sy of [0.22, 0.98, 1.72]) {
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.05, 0.72), shelfMat);
    shelf.position.set(0, sy, 0);
    g.add(shelf);
    for (const bx of [-0.62, 0, 0.62]) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.36, 0.52), bx === 0 ? toteAltMat : toteMat);
      box.position.set(bx, sy + 0.21, 0);
      box.castShadow = true;
      g.add(box);
    }
  }
  return g;
}

function buildTrialRoomCabin(x, z, status = 'Available', isSelected = false) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const wallMat = new THREE.MeshStandardMaterial({ color: isSelected ? '#EAF1FF' : '#FFFFFF', roughness: 0.45 });
  const trimMat = new THREE.MeshStandardMaterial({ color: isSelected ? '#2864DD' : '#CBD5E1', roughness: 0.35 });
  const curtainMat = new THREE.MeshStandardMaterial({ color: '#173F91', roughness: 0.85 });

  // Back & side privacy partitions (3.2m wide × 2.5m deep open-top booth so camera clearly sees mirror inside)
  const back = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.9, 0.08), wallMat);
  back.position.set(0, 0.95, -1.25);
  back.castShadow = true;
  g.add(back);

  for (const sx of [-1.56, 1.56]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.9, 2.5), wallMat);
    side.position.set(sx, 0.95, 0);
    side.castShadow = true;
    g.add(side);
  }

  // Front lintel bar + tied navy curtain
  const headerBar = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.1, 0.08), trimMat);
  headerBar.position.set(0, 1.88, 1.24);
  g.add(headerBar);

  const leftCurtain = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.78, 0.06), curtainMat);
  leftCurtain.position.set(-1.08, 0.9, 1.24);
  g.add(leftCurtain);

  // Small bench seat inside the booth
  const bench = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.42, 0.42),
    new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.5 })
  );
  bench.position.set(-0.9, 0.21, -0.78);
  g.add(bench);

  const statusHex =
    status === 'Occupied'
      ? '#DA911F'
      : status === 'Cleaning / Reset'
        ? '#5284E7'
        : status === 'Offline'
          ? '#D64545'
          : '#15986B';
  const indicator = new THREE.Mesh(
    new THREE.SphereGeometry(0.1, 14, 14),
    new THREE.MeshStandardMaterial({
      color: statusHex,
      emissive: statusHex,
      emissiveIntensity: 0.55,
    })
  );
  indicator.position.set(0, 2.02, 1.24);
  g.add(indicator);

  return g;
}

function buildCheckoutCounter(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.3, metalness: 0.05 });
  const topMat = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.3, metalness: 0.2 });
  const screenMat = new THREE.MeshStandardMaterial({ color: '#1E293B', emissive: '#2563EB', emissiveIntensity: 0.4 });

  const desk = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.92, 0.85), bodyMat);
  desk.position.y = 0.46;
  desk.castShadow = true;
  desk.receiveShadow = true;
  g.add(desk);

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.05, 0.95), topMat);
  counterTop.position.y = 0.945;
  g.add(counterTop);

  for (const px of [-1.05, 1.05]) {
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.2, 10), topMat);
    stand.position.set(px, 1.07, 0);
    g.add(stand);

    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.34, 0.04), screenMat);
    screen.position.set(px, 1.26, 0);
    g.add(screen);
  }
  return g;
}

export default function DigitalTwinScene3D({
  data,
  twinMode = 'twin', // 'twin' | 'journey' | 'rfid' | 'heatmap' | 'mirror'
  viewMode = 'default', // 'default' | 'heatmap'
  heatmapMetric = 'interactions',
  navMode = 'orbit', // 'orbit' | 'walk'
  wallCutaway = true,
  cameraPreset = 'perspective',
  zoomSignal = 0,
  selectedDepartment = '',
  selectedZoneId = null,
  selectedTrialRoomCode = null,
  selectedReaderCode = null,
  selectedMirrorCode = null,
  selectedGarmentEpc = null,
  showZones = true,
  showReaders = true,
  showMirrors = true,
  showProducts = true,
  showCoverage = false,
  trackedGarment = null,
  activeJourney = null,
  journeyProgress = 0,
  pulseTrigger = null,
  onSelectZone,
  onSelectTrialRoom,
  onSelectReader,
  onSelectMirror,
  onSelectGarment,
  onCameraMove,
}) {
  const mountRef = useRef(null);
  const [webglError, setWebglError] = useState('');
  const [hoverInfo, setHoverInfo] = useState(null);

  const sceneRefs = useRef({
    scene: null,
    camera: null,
    renderer: null,
    controls: null,
    shellGroup: null,
    wallsGroup: null,
    dynamicGroup: null,
    devicesGroup: null,
    trajectoryGroup: null,
    journeyGroup: null,
    pulseGroup: null,
    clickableMeshes: [],
    pulseRings: [],
    photonMesh: null,
    trajectoryCurve: null,
    photonProgress: 0,
    journeyWalker: null,
    journeyCurve: null,
    lerpTargetPos: null,
    lerpTargetLook: null,
    keys: new Set(),
    walkYaw: 0,
    walkPitch: -0.04,
    isDraggingWalk: false,
    lastPointer: { x: 0, y: 0 },
  });

  const callbacksRef = useRef({ onSelectZone, onSelectTrialRoom, onSelectReader, onSelectMirror, onSelectGarment, onCameraMove });
  callbacksRef.current = { onSelectZone, onSelectTrialRoom, onSelectReader, onSelectMirror, onSelectGarment, onCameraMove };
  const navModeRef = useRef(navMode);
  navModeRef.current = navMode;

  // Initialize Three.js Architectural Scene
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      setWebglError('WebGL is unavailable in this browser context.');
      return;
    }

    const width = container.clientWidth || 900;
    const height = container.clientHeight || 560;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#F1F5F9');
    scene.fog = new THREE.Fog('#F1F5F9', 36, 72);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 140);
    camera.position.set(...CAMERA_PRESETS.perspective.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = true;
    controls.screenSpacePanning = false;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 6;
    controls.maxDistance = 38;
    controls.target.set(...CAMERA_PRESETS.perspective.target);

    // Clean Daylight Architectural Studio Lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0xe2e8f0, 0.95);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffffff, 1.15);
    sun.position.set(12, 22, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 52;
    sun.shadow.camera.left = -12;
    sun.shadow.camera.right = 12;
    sun.shadow.camera.top = 12;
    sun.shadow.camera.bottom = -12;
    scene.add(sun);

    const fill = new THREE.DirectionalLight(0xbfdbfe, 0.35);
    fill.position.set(-14, 12, -10);
    scene.add(fill);

    const shellGroup = new THREE.Group();
    const wallsGroup = new THREE.Group();
    const dynamicGroup = new THREE.Group();
    const devicesGroup = new THREE.Group();
    const trajectoryGroup = new THREE.Group();
    const journeyGroup = new THREE.Group();
    const pulseGroup = new THREE.Group();
    scene.add(shellGroup, wallsGroup, dynamicGroup, devicesGroup, trajectoryGroup, journeyGroup, pulseGroup);

    // 1. Centered Ground Slab (16.8m × 16.8m)
    const floorMat = new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.45, metalness: 0.02 });
    const groundSlab = new THREE.Mesh(new THREE.BoxGeometry(16.8, 0.18, 16.8), floorMat);
    groundSlab.position.set(0, -0.09, 0);
    groundSlab.receiveShadow = true;
    shellGroup.add(groundSlab);

    // Architectural Foundation Trim
    const plinthEdge = new THREE.EdgesGeometry(new THREE.BoxGeometry(16.82, 0.19, 16.82));
    const plinthLine = new THREE.LineSegments(plinthEdge, new THREE.LineBasicMaterial({ color: '#CBD5E1' }));
    plinthLine.position.set(0, -0.09, 0);
    shellGroup.add(plinthLine);

    // Subtle 1m Floor Grid
    const grid = new THREE.GridHelper(16.8, 16, '#CBD5E1', '#E2E8F0');
    grid.position.y = 0.004;
    grid.material.opacity = 0.45;
    grid.material.transparent = true;
    shellGroup.add(grid);

    // Trial Room Corridor & Sales Floor Aisle Overlays
    const aisleMat = new THREE.MeshBasicMaterial({ color: '#E2E8F0', transparent: true, opacity: 0.45, side: THREE.DoubleSide });
    const mainHorizontalAisle = new THREE.Mesh(new THREE.PlaneGeometry(15.6, 1.0), aisleMat);
    mainHorizontalAisle.rotation.x = -Math.PI / 2;
    mainHorizontalAisle.position.set(0, 0.008, 1.75);
    shellGroup.add(mainHorizontalAisle);

    const rearCorridor = new THREE.Mesh(new THREE.PlaneGeometry(15.6, 0.9), aisleMat);
    rearCorridor.rotation.x = -Math.PI / 2;
    rearCorridor.position.set(0, 0.008, -3.35);
    shellGroup.add(rearCorridor);

    // Structured Store Fixtures Inside Each of the 5 Functional Areas (Zero Stockroom)
    const garmentPropsCollector = [];

    // 1. MEN — Men's Wear Display Area
    shellGroup.add(buildApparelRack(-5.8, -1.25, 0, 2.2, ['#173F91', '#1E52B9', '#758DAF', '#A1B1BE'], garmentPropsCollector));
    shellGroup.add(buildApparelRack(-3.0, -1.25, 0, 2.2, ['#1E52B9', '#2864DD', '#7C8798', '#A1B1BE'], garmentPropsCollector));
    shellGroup.add(buildDisplayTable(-4.4, 0.55, 1.9, 0.9, ['#173F91', '#A1B1BE', '#758DAF', '#2864DD'], garmentPropsCollector));
    shellGroup.add(buildMannequin(-2.05, 0.55, 0.25, '#173F91'));

    // 2. WOMEN — Women's Wear Display Area
    shellGroup.add(buildBoutiqueRoundRack(3.1, -1.2, ['#2864DD', '#5284E7', '#1E52B9', '#A1B1BE'], garmentPropsCollector));
    shellGroup.add(buildApparelRack(5.8, -1.2, Math.PI / 2, 2.2, ['#2864DD', '#7CA4F1', '#D64545', '#5284E7'], garmentPropsCollector));
    shellGroup.add(buildDisplayTable(4.4, 0.55, 1.9, 0.9, ['#2864DD', '#A1B1BE', '#5284E7', '#DA911F'], garmentPropsCollector));
    shellGroup.add(buildMannequin(2.05, 0.55, -0.25, '#D64545'));

    // 3. KIDS — Consolidated Kids' Wear Wing (Boys, Girls & Baby fixtures inside one Kids' Wear area)
    shellGroup.add(buildApparelRack(-5.2, 3.25, 0, 2.1, ['#2864DD', '#758DAF', '#A1B1BE', '#1E52B9'], garmentPropsCollector));
    shellGroup.add(buildDisplayTable(-2.7, 3.3, 1.3, 0.8, ['#2864DD', '#7CA4F1', '#DA911F', '#A1B1BE'], garmentPropsCollector));
    shellGroup.add(buildBoutiqueRoundRack(0.0, 3.3, ['#5284E7', '#7CA4F1', '#2864DD', '#DA911F'], garmentPropsCollector));
    shellGroup.add(buildApparelRack(3.1, 3.25, 0, 2.0, ['#7CA4F1', '#A1B1BE', '#5284E7', '#6B7F45'], garmentPropsCollector));
    shellGroup.add(buildDisplayTable(5.6, 3.3, 1.3, 0.8, ['#5284E7', '#A1B1BE', '#15986B', '#7CA4F1'], garmentPropsCollector));

    const instancedBatch = buildInstancedGarmentBatch(garmentPropsCollector);
    if (instancedBatch) shellGroup.add(instancedBatch);

    // 5. BILLING — Billing / Checkout & Store Entrance Portal
    shellGroup.add(buildCheckoutCounter(0.0, 6.65));
    shellGroup.add(buildEntranceArch(8.35));

    // Overhead Reader Truss Rails (y = 2.95m)
    const trussMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', metalness: 0.45, roughness: 0.4 });
    for (const tz of [-5.85, -0.6, 3.4]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(14.4, 0.04, 0.06), trussMat);
      rail.position.set(0, 2.95, tz);
      shellGroup.add(rail);
    }

    // Subtle Front Glass Entrance Framing (Z = +8.35m)
    const glassDoorMat = new THREE.MeshPhysicalMaterial({ color: '#BFDBFE', transparent: true, opacity: 0.25, roughness: 0.1 });
    for (const gx of [-5.2, 5.2]) {
      const glassPanel = new THREE.Mesh(new THREE.BoxGeometry(6.0, 1.9, 0.06), glassDoorMat);
      glassPanel.position.set(gx, 0.95, 8.35);
      shellGroup.add(glassPanel);
    }

    // Perimeter Architectural Cutaway Walls (Back + Left + Right)
    const wallMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.75 });
    for (const [wx, wz, ww, wd] of [
      [0, -8.35, 16.8, 0.16],
      [-8.35, 0, 0.16, 16.8],
      [8.35, 0, 0.16, 16.8],
    ]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(ww, 1, wd), wallMat);
      w.position.set(wx, 0.5, wz);
      wallsGroup.add(w);
    }

    sceneRefs.current = {
      ...sceneRefs.current,
      scene,
      camera,
      renderer,
      controls,
      shellGroup,
      wallsGroup,
      dynamicGroup,
      devicesGroup,
      trajectoryGroup,
      journeyGroup,
      pulseGroup,
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const pickHit = (clientX, clientY) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(sceneRefs.current.clickableMeshes, false);
      return hits[0]?.object?.userData || null;
    };

    const onPointerDown = (e) => {
      downPos = { x: e.clientX, y: e.clientY };
      if (navModeRef.current === 'walk') {
        sceneRefs.current.isDraggingWalk = true;
        sceneRefs.current.lastPointer = { x: e.clientX, y: e.clientY };
      }
    };

    const onPointerMove = (e) => {
      if (navModeRef.current === 'walk' && sceneRefs.current.isDraggingWalk) {
        const dx = e.clientX - sceneRefs.current.lastPointer.x;
        const dy = e.clientY - sceneRefs.current.lastPointer.y;
        sceneRefs.current.lastPointer = { x: e.clientX, y: e.clientY };
        sceneRefs.current.walkYaw -= dx * 0.004;
        sceneRefs.current.walkPitch = Math.max(-0.5, Math.min(0.5, sceneRefs.current.walkPitch - dy * 0.004));
        return;
      }

      const ud = pickHit(e.clientX, e.clientY);
      if (ud) {
        renderer.domElement.style.cursor = 'pointer';
        if (ud.kind === 'reader') {
          setHoverInfo({ kind: 'Reader', code: ud.reader.reader_code, label: ud.reader.name, status: ud.reader.status });
        } else if (ud.kind === 'mirror') {
          setHoverInfo({ kind: 'Smart Mirror', code: ud.mirror.mirror_code, label: `${ud.mirror.parentTrialRoomName || 'Trial Room'} · In-Room Mirror`, status: ud.mirror.status });
        } else if (ud.kind === 'trialRoom') {
          setHoverInfo({ kind: 'Trial Room', code: ud.trialRoom.room_code, label: ud.trialRoom.name, status: `${ud.trialRoom.status} · ${ud.trialRoom.mirror_code}` });
        } else if (ud.kind === 'garment') {
          setHoverInfo({
            kind: 'Garment',
            code: ud.garment.epc ? `…${ud.garment.epc.slice(-6)}` : ud.garment.sku,
            label: ud.garment.name || ud.garment.productName,
            status: `${ud.garment.zone_code || ud.garment.lastZoneCode || 'MEN'} · ${ud.garment.color || ''}`,
          });
        } else if (ud.zone) {
          setHoverInfo({ kind: 'Area', code: ud.zone.code, label: ud.zone.name, status: `${ud.zone.sessions || 0} sessions` });
        }
      } else {
        renderer.domElement.style.cursor = navModeRef.current === 'walk' ? 'crosshair' : 'grab';
        setHoverInfo(null);
      }
    };

    const onPointerUp = (e) => {
      sceneRefs.current.isDraggingWalk = false;
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (dist > 6) return;

      const ud = pickHit(e.clientX, e.clientY);
      if (!ud) return;
      if (ud.kind === 'reader' && callbacksRef.current.onSelectReader) {
        callbacksRef.current.onSelectReader(ud.reader);
      } else if (ud.kind === 'mirror' && callbacksRef.current.onSelectMirror) {
        callbacksRef.current.onSelectMirror(ud.mirror);
      } else if (ud.kind === 'trialRoom' && callbacksRef.current.onSelectTrialRoom) {
        callbacksRef.current.onSelectTrialRoom(ud.trialRoom);
      } else if (ud.kind === 'garment' && callbacksRef.current.onSelectGarment) {
        callbacksRef.current.onSelectGarment(ud.garment);
      } else if (ud.zone && callbacksRef.current.onSelectZone) {
        callbacksRef.current.onSelectZone(ud.zone);
      }
    };

    const onKeyDown = (e) => sceneRefs.current.keys.add(e.key.toLowerCase());
    const onKeyUp = (e) => sceneRefs.current.keys.delete(e.key.toLowerCase());

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const handleResize = () => {
      const w = container.clientWidth || 900;
      const h = container.clientHeight || 560;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObs = new ResizeObserver(handleResize);
    resizeObs.observe(container);
    window.addEventListener('resize', handleResize);

    let rafId;
    let lastCamReport = 0;
    const forward = new THREE.Vector3();
    const right = new THREE.Vector3();

    const animate = (now) => {
      rafId = requestAnimationFrame(animate);
      const refs = sceneRefs.current;

      if (navModeRef.current === 'walk') {
        const speed = 0.085;
        const keys = refs.keys;
        forward.set(-Math.sin(refs.walkYaw), 0, -Math.cos(refs.walkYaw)).normalize();
        right.set(Math.cos(refs.walkYaw), 0, -Math.sin(refs.walkYaw)).normalize();

        if (keys.has('w') || keys.has('arrowup')) camera.position.addScaledVector(forward, speed);
        if (keys.has('s') || keys.has('arrowdown')) camera.position.addScaledVector(forward, -speed);
        if (keys.has('a') || keys.has('arrowleft')) camera.position.addScaledVector(right, -speed);
        if (keys.has('d') || keys.has('arrowright')) camera.position.addScaledVector(right, speed);

        camera.position.x = Math.max(-7.9, Math.min(7.9, camera.position.x));
        camera.position.z = Math.max(-7.9, Math.min(7.9, camera.position.z));
        camera.position.y = 1.66;

        const lookAt = new THREE.Vector3(
          camera.position.x - Math.sin(refs.walkYaw) * Math.cos(refs.walkPitch),
          camera.position.y + Math.sin(refs.walkPitch),
          camera.position.z - Math.cos(refs.walkYaw) * Math.cos(refs.walkPitch)
        );
        camera.lookAt(lookAt);
      } else {
        if (refs.lerpTargetPos && refs.lerpTargetLook) {
          camera.position.lerp(refs.lerpTargetPos, 0.11);
          controls.target.lerp(refs.lerpTargetLook, 0.11);
          if (camera.position.distanceTo(refs.lerpTargetPos) < 0.06) {
            refs.lerpTargetPos = null;
            refs.lerpTargetLook = null;
          }
        }
        controls.update();
      }

      if (refs.photonMesh && refs.trajectoryCurve) {
        refs.photonProgress = (refs.photonProgress + 0.004) % 1;
        refs.photonMesh.position.copy(refs.trajectoryCurve.getPointAt(refs.photonProgress));
      }

      for (let i = refs.pulseRings.length - 1; i >= 0; i -= 1) {
        const ring = refs.pulseRings[i];
        ring.scale.addScalar(0.065);
        ring.material.opacity -= 0.02;
        if (ring.material.opacity <= 0) {
          refs.pulseGroup.remove(ring);
          ring.geometry.dispose();
          ring.material.dispose();
          refs.pulseRings.splice(i, 1);
        }
      }

      if (now - lastCamReport > 90 && callbacksRef.current.onCameraMove) {
        lastCamReport = now;
        const dir = new THREE.Vector3();
        camera.getWorldDirection(dir);
        callbacksRef.current.onCameraMove({ x: camera.position.x, z: camera.position.z, yaw: Math.atan2(dir.x, -dir.z) });
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', handleResize);
      controls.dispose();
      disposeObjectTree(scene);
      renderer.dispose();
    };
  }, []);

  // Wall Cutaway & Navigation Mode
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs.wallsGroup) return;
    const h = wallCutaway ? 1.85 : 3.6;
    refs.wallsGroup.children.forEach((w) => {
      w.scale.y = h;
      w.position.y = h / 2;
    });

    if (refs.controls) refs.controls.enabled = navMode === 'orbit';
    if (navMode === 'walk' && refs.camera) {
      refs.camera.position.set(0, 1.66, 5.2);
      refs.lerpTargetPos = null;
      refs.lerpTargetLook = null;
    }
  }, [wallCutaway, navMode]);

  // Camera Presets & Zoom
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs.camera || navMode !== 'orbit') return;
    if (typeof cameraPreset === 'string' && CAMERA_PRESETS[cameraPreset]) {
      refs.lerpTargetPos = new THREE.Vector3(...CAMERA_PRESETS[cameraPreset].pos);
      refs.lerpTargetLook = new THREE.Vector3(...CAMERA_PRESETS[cameraPreset].target);
    } else if (cameraPreset && typeof cameraPreset === 'object' && cameraPreset.pos) {
      refs.lerpTargetPos = new THREE.Vector3(...cameraPreset.pos);
      refs.lerpTargetLook = new THREE.Vector3(...cameraPreset.target);
    }
  }, [cameraPreset, navMode]);

  useEffect(() => {
    if (!zoomSignal) return;
    const refs = sceneRefs.current;
    if (!refs.camera || !refs.controls || navMode !== 'orbit') return;
    const dir = new THREE.Vector3().subVectors(refs.controls.target, refs.camera.position).normalize();
    const step = zoomSignal > 0 ? 2.4 : -2.4;
    const nextPos = refs.camera.position.clone().addScaledVector(dir, step);
    const dist = nextPos.distanceTo(refs.controls.target);
    if (dist > 6 && dist < 38) {
      refs.lerpTargetPos = nextPos;
      refs.lerpTargetLook = refs.controls.target.clone();
    }
  }, [zoomSignal, navMode]);

  // Rebuild Structured Zone Floor Pads, Fitting Suites, RFID Reader Markers, Product Pins, Coverage & Smart Mirrors
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs.dynamicGroup || !refs.devicesGroup) return;

    const dyn = refs.dynamicGroup;
    const dev = refs.devicesGroup;
    while (dyn.children.length > 0) {
      const child = dyn.children[0];
      dyn.remove(child);
      disposeObjectTree(child);
    }
    while (dev.children.length > 0) {
      const child = dev.children[0];
      dev.remove(child);
      disposeObjectTree(child);
    }
    refs.clickableMeshes = [];

    const zones = data?.zones || [];
    const zoneByCode = new Map(zones.map((z) => [String(z.code).toUpperCase(), z]));
    const isHeatmap = twinMode === 'heatmap' || viewMode === 'heatmap';

    const getMetricValue = (z) => {
      if (heatmapMetric === 'qualified') return Number(z?.qualified_sessions ?? z?.sessions ?? 0);
      if (heatmapMetric === 'avg_duration') return Number(z?.avg_dwell_sec ?? 0);
      if (heatmapMetric === 'unique_epcs') return Number(z?.unique_epcs ?? z?.active_tags ?? 0);
      return Number(z?.sessions ?? 0);
    };
    const maxMetricVal = Math.max(1, ...zones.map((z) => getMetricValue(z)));

    // Build Trial Rooms TR-01, TR-02, TR-03 inside the Trial Room wing (Smart Mirrors mounted inside each booth)
    const trialRooms = data?.trialRooms || [];
    Object.entries(TRIAL_ROOM_POSITIONS).forEach(([roomCode, rPos]) => {
      const rm = trialRooms.find((t) => t.room_code === roomCode) || {
        room_code: roomCode,
        name: `Trial Room ${roomCode.slice(-2)}`,
        mirror_code: rPos.mirrorCode,
        status: 'Available',
        totalSessions: 0,
      };
      const isRoomSel = selectedTrialRoomCode === roomCode;
      dyn.add(buildTrialRoomCabin(rPos.x, rPos.z, rm.status, isRoomSel));

      const roomHit = new THREE.Mesh(
        new THREE.BoxGeometry(rPos.w - 0.15, 0.35, rPos.d - 0.15),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
      );
      roomHit.position.set(rPos.x, 0.18, rPos.z + 0.15);
      roomHit.userData = { kind: 'trialRoom', trialRoom: rm };
      dyn.add(roomHit);
      refs.clickableMeshes.push(roomHit);

      const roomDecalTex = makeFloorDecal(
        roomCode,
        rm.name,
        `${rm.status} · ${rm.mirror_code}`,
        rm.status === 'Occupied' ? '#DA911F' : rm.status === 'Offline' ? '#D64545' : '#15986B',
        isRoomSel
      );
      const roomDecal = new THREE.Mesh(
        new THREE.PlaneGeometry(2.35, 0.56),
        new THREE.MeshBasicMaterial({ map: roomDecalTex, transparent: true, depthWrite: false })
      );
      roomDecal.rotation.x = -Math.PI / 2;
      roomDecal.position.set(rPos.x, 0.028, rPos.z + 0.65);
      dyn.add(roomDecal);
    });

    // Render Strictly the 5 Simplified Functional Store Areas (MEN, WOMEN, KIDS, TRIAL, BILLING)
    Object.entries(STORE_ZONES_LAYOUT).forEach(([code, layout]) => {
      const zone = zoneByCode.get(code) || { id: code, code, name: layout.shortLabel, sessions: 0, active_tags: 0, department: layout.dept };
      const sessCount = Number(zone.sessions || 0);
      const metricVal = getMetricValue(zone);
      const ratio = typeof zone.intensityRatio === 'number' && !heatmapMetric
        ? zone.intensityRatio
        : Math.min(1, metricVal / maxMetricVal);

      const isDeptHighlighted = Boolean(selectedDepartment && selectedDepartment === layout.dept);
      const isSelectedZone = selectedZoneId && String(selectedZoneId) === String(zone.id);
      const isHighlighted = isDeptHighlighted || isSelectedZone;

      const borderHex = isHeatmap
        ? getHeatmapHex(ratio)
        : isHighlighted
          ? '#2864DD'
          : layout.accent;
      const padColor = isHeatmap
        ? getHeatmapHex(ratio)
        : isHighlighted
          ? '#BFDBFE'
          : layout.tint;
      const padOpacity = isHeatmap
        ? 0.28 + ratio * 0.34
        : isHighlighted
          ? 0.72
          : selectedDepartment
            ? 0.32
            : 0.62;

      if (showZones || isHeatmap) {
        const pad = new THREE.Mesh(
          new THREE.PlaneGeometry(layout.w, layout.d),
          new THREE.MeshBasicMaterial({ color: padColor, transparent: true, opacity: padOpacity, side: THREE.DoubleSide })
        );
        pad.rotation.x = -Math.PI / 2;
        pad.position.set(layout.x, 0.014, layout.z);
        pad.userData = { kind: 'zone', zone };
        dyn.add(pad);
        refs.clickableMeshes.push(pad);

        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(layout.w, 0.02, layout.d));
        const border = new THREE.LineSegments(
          edges,
          new THREE.LineBasicMaterial({ color: borderHex, transparent: true, opacity: isHighlighted ? 0.98 : 0.65 })
        );
        border.position.set(layout.x, 0.02, layout.z);
        dyn.add(border);

        const decalW = Math.min(layout.w - 0.3, 3.15);
        const decalD = decalW * 0.23;
        const metricLabel = heatmapMetric === 'qualified'
          ? `${metricVal.toLocaleString()} qualified`
          : heatmapMetric === 'avg_duration'
            ? `${metricVal.toFixed(1)}s avg dwell`
            : heatmapMetric === 'unique_epcs'
              ? `${metricVal.toLocaleString()} unique EPCs`
              : `${sessCount.toLocaleString()} sessions`;
        const metricLine = isHeatmap
          ? metricLabel
          : code === 'BILLING'
            ? `${Number(data?.billing?.posTransactions || 0).toLocaleString()} POS · ₹${Math.round(Number(data?.billing?.salesValueInr || 0)).toLocaleString('en-IN')}`
            : code === 'TRIAL'
              ? `3 Suites · ${Number(zone.tried_count || sessCount).toLocaleString()} fits`
              : `${Number(zone.active_tags || 0)} tags · ${sessCount.toLocaleString()} sess`;
        const decalTex = makeFloorDecal(code, layout.shortLabel, metricLine, layout.accent, isHighlighted);
        const decal = new THREE.Mesh(
          new THREE.PlaneGeometry(decalW, decalD),
          new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false })
        );
        decal.rotation.x = -Math.PI / 2;
        decal.position.set(layout.x, 0.026, layout.z + layout.d / 2 - decalD / 2 - 0.12);
        dyn.add(decal);
      }

      if (isSelectedZone && !selectedTrialRoomCode && !selectedReaderCode && !selectedMirrorCode && !selectedGarmentEpc) {
        const badge = makeSelectionCallout(`${code} · ${zone.name}`, `${sessCount.toLocaleString()} sessions`, '#2864DD');
        badge.position.set(layout.x, 2.55, layout.z);
        dyn.add(badge);
      }
    });

    // Clickable Product / Garment EPC Pins (Top tracked garments placed cleanly inside their last zone)
    if (showProducts && twinMode !== 'journey') {
      const garments = data?.garmentNodes || [];
      const zoneCounts = {};
      garments.slice(0, 44).forEach((g) => {
        const zc = String(g.zone_code || g.lastZoneCode || 'Z01').toUpperCase();
        const layout = STORE_ZONES_LAYOUT[zc];
        if (!layout) return;
        const idx = zoneCounts[zc] || 0;
        zoneCounts[zc] = idx + 1;
        if (idx >= 4) return; // keep each zone uncluttered (max 4 pins)

        const gx = layout.x + ((idx % 2) - 0.5) * Math.min(1.6, layout.w * 0.42);
        const gz = layout.z + (Math.floor(idx / 2) - 0.5) * Math.min(1.2, layout.d * 0.34);
        const epcKey = g.epc || g.sku;
        const isSelected = Boolean(selectedGarmentEpc && (selectedGarmentEpc === g.epc || selectedGarmentEpc === g.sku));
        const swatchHex = getColourSwatch(g.color)?.hex || '#2563EB';

        const pGroup = new THREE.Group();
        pGroup.position.set(gx, 0, gz);

        const stem = new THREE.Mesh(
          new THREE.CylinderGeometry(0.018, 0.018, 1.38, 8),
          new THREE.MeshBasicMaterial({ color: isSelected ? '#06B6D4' : '#64748B', transparent: true, opacity: 0.72 })
        );
        stem.position.y = 0.69;
        pGroup.add(stem);

        const head = new THREE.Mesh(
          new THREE.SphereGeometry(isSelected ? 0.14 : 0.105, 14, 14),
          new THREE.MeshStandardMaterial({
            color: swatchHex,
            emissive: isSelected ? '#2563EB' : '#000000',
            emissiveIntensity: isSelected ? 0.45 : 0,
            roughness: 0.3,
          })
        );
        head.position.y = 1.44;
        head.castShadow = true;
        pGroup.add(head);

        if (isSelected) {
          const halo = new THREE.Mesh(
            new THREE.RingGeometry(0.28, 0.38, 24),
            new THREE.MeshBasicMaterial({ color: '#06B6D4', side: THREE.DoubleSide })
          );
          halo.rotation.x = -Math.PI / 2;
          halo.position.y = 0.04;
          pGroup.add(halo);
        }

        const hit = new THREE.Mesh(
          new THREE.SphereGeometry(0.28, 10, 10),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
        );
        hit.position.y = 1.44;
        hit.userData = { kind: 'garment', garment: { ...g, epcKey } };
        pGroup.add(hit);
        refs.clickableMeshes.push(hit);

        dyn.add(pGroup);
      });
    }

    // Consistent RFID Reader Markers (ceiling transceiver puck + slim drop mast + optional illustrative coverage ring)
    if (showReaders) {
      const readers = data?.readers || [];
      const nonMirrorReaders = readers.filter((r) => !String(r.reader_code).startsWith('Mirror'));

      nonMirrorReaders.forEach((rdr) => {
        const pos = READER_POSITIONS[rdr.reader_code];
        if (!pos) return;

        const isSelected = selectedReaderCode === rdr.reader_code;
        const isLive = Boolean(rdr.is_live_hardware && rdr.status === 'online');
        const markerHex = isLive
          ? '#10B981'
          : rdr.status === 'simulated' || rdr.status === 'online'
            ? '#2563EB'
            : rdr.status === 'warning'
              ? '#F59E0B'
              : '#94A3B8';

        const rGroup = new THREE.Group();
        rGroup.position.set(pos.x, pos.y, pos.z);

        const stem = new THREE.Mesh(
          new THREE.CylinderGeometry(0.015, 0.015, 0.7, 8),
          new THREE.MeshBasicMaterial({ color: '#94A3B8', transparent: true, opacity: 0.45 })
        );
        stem.position.y = -0.35;
        rGroup.add(stem);

        const housing = new THREE.Mesh(
          new THREE.CylinderGeometry(0.24, 0.28, 0.12, 20),
          new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.5, roughness: 0.3 })
        );
        housing.castShadow = true;
        rGroup.add(housing);

        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.3, 0.035, 10, 24),
          new THREE.MeshBasicMaterial({ color: isSelected ? '#06B6D4' : markerHex })
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.02;
        rGroup.add(ring);

        // Illustrative (non-hardware-verified) simulated coverage overlay when enabled or in RFID mode
        if (showCoverage || (twinMode === 'rfid' && isSelected)) {
          const covRadius = rdr.reader_code.startsWith('ZXO') ? 2.4 : 2.1;
          const covDisc = new THREE.Mesh(
            new THREE.CircleGeometry(covRadius, 36),
            new THREE.MeshBasicMaterial({ color: isSelected ? '#06B6D4' : '#2563EB', transparent: true, opacity: isSelected ? 0.14 : 0.07, side: THREE.DoubleSide, depthWrite: false })
          );
          covDisc.rotation.x = -Math.PI / 2;
          covDisc.position.y = -pos.y + 0.032;
          rGroup.add(covDisc);

          const covEdge = new THREE.Mesh(
            new THREE.RingGeometry(covRadius - 0.04, covRadius, 36),
            new THREE.MeshBasicMaterial({ color: isSelected ? '#0891B2' : '#3B82F6', transparent: true, opacity: 0.48, side: THREE.DoubleSide })
          );
          covEdge.rotation.x = -Math.PI / 2;
          covEdge.position.y = -pos.y + 0.034;
          rGroup.add(covEdge);
        }

        if (isSelected) {
          const floorRing = new THREE.Mesh(
            new THREE.RingGeometry(0.55, 0.72, 32),
            new THREE.MeshBasicMaterial({ color: '#2563EB', side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
          );
          floorRing.rotation.x = -Math.PI / 2;
          floorRing.position.y = -pos.y + 0.04;
          rGroup.add(floorRing);

          const callout = makeSelectionCallout(rdr.reader_code, `${rdr.status.toUpperCase()} · ${(rdr.processed_reads ?? rdr.total_events ?? 0).toLocaleString()} reads`, '#2563EB');
          callout.position.set(0, 0.78, 0);
          rGroup.add(callout);
        }

        const hit = new THREE.Mesh(
          new THREE.SphereGeometry(0.45, 12, 12),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
        );
        hit.userData = { kind: 'reader', reader: rdr };
        rGroup.add(hit);
        refs.clickableMeshes.push(hit);

        dev.add(rGroup);
      });
    }

    // Consistent Smart Mirror Interactive Panels mounted physically INSIDE Trial Rooms TR-01..TR-03
    if (showMirrors) {
      const mirrors = data?.smartMirrors || [];
      const fallbackMirrors = [
        { mirror_code: 'Mirror-01', parentTrialRoomCode: 'TR-01', parentTrialRoomName: 'Trial Room 01', status: 'simulated', total_sessions: 0, total_events: 0 },
        { mirror_code: 'Mirror-02', parentTrialRoomCode: 'TR-02', parentTrialRoomName: 'Trial Room 02', status: 'simulated', total_sessions: 0, total_events: 0 },
        { mirror_code: 'Mirror-03', parentTrialRoomCode: 'TR-03', parentTrialRoomName: 'Trial Room 03', status: 'simulated', total_sessions: 0, total_events: 0 },
      ];
      const activeMirrors = mirrors.length > 0 ? mirrors : fallbackMirrors;

      activeMirrors.forEach((m) => {
        const pos = MIRROR_POSITIONS[m.mirror_code];
        if (!pos) return;
        const isSelected = selectedMirrorCode === m.mirror_code || (twinMode === 'mirror' && !selectedMirrorCode && m.mirror_code === 'Mirror-01');

        const mGroup = new THREE.Group();
        mGroup.position.set(pos.x, 0, pos.z);

        // Flat wall-mounted Smart Mirror inside the back wall of Trial Room
        const frame = new THREE.Mesh(
          new THREE.BoxGeometry(0.95, 1.85, 0.12),
          new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.45, roughness: 0.25 })
        );
        frame.position.y = 1.02;
        frame.castShadow = true;
        mGroup.add(frame);

        const screen = new THREE.Mesh(
          new THREE.BoxGeometry(0.82, 1.62, 0.04),
          new THREE.MeshStandardMaterial({
            color: '#0E91B2',
            emissive: isSelected ? '#06B6D4' : '#0E91B2',
            emissiveIntensity: isSelected ? 0.65 : 0.35,
            roughness: 0.15,
          })
        );
        screen.position.set(0, 1.04, 0.07);
        mGroup.add(screen);

        const beacon = new THREE.Mesh(
          new THREE.SphereGeometry(0.09, 14, 14),
          new THREE.MeshBasicMaterial({ color: isSelected ? '#06B6D4' : '#0E91B2' })
        );
        beacon.position.set(0, 2.08, 0.04);
        mGroup.add(beacon);

        if (isSelected) {
          const halo = new THREE.Mesh(
            new THREE.RingGeometry(0.42, 0.56, 28),
            new THREE.MeshBasicMaterial({ color: '#0E91B2', side: THREE.DoubleSide })
          );
          halo.rotation.x = -Math.PI / 2;
          halo.position.set(0, 0.04, 0.35);
          mGroup.add(halo);

          const callout = makeSelectionCallout(
            `${m.mirror_code} (${m.parentTrialRoomCode || pos.roomCode})`,
            `${m.parentTrialRoomName || 'Trial Room'} · ${(m.total_sessions || 0).toLocaleString()} sessions`,
            '#0E91B2'
          );
          callout.position.set(0, 2.7, 0);
          mGroup.add(callout);
        }

        const hit = new THREE.Mesh(
          new THREE.BoxGeometry(1.15, 2.2, 0.5),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
        );
        hit.position.set(0, 1.15, 0.12);
        hit.userData = { kind: 'mirror', mirror: m };
        mGroup.add(hit);
        refs.clickableMeshes.push(hit);

        dev.add(mGroup);
      });
    }
  }, [data, twinMode, viewMode, heatmapMetric, selectedDepartment, selectedZoneId, selectedTrialRoomCode, selectedReaderCode, selectedMirrorCode, selectedGarmentEpc, showZones, showReaders, showMirrors, showProducts, showCoverage]);

  // 3D Garment Trajectory (Shown ONLY when tracking an individual garment)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs.trajectoryGroup) return;
    const tg = refs.trajectoryGroup;
    while (tg.children.length > 0) {
      const ch = tg.children[0];
      tg.remove(ch);
      disposeObjectTree(ch);
    }
    refs.photonMesh = null;
    refs.trajectoryCurve = null;

    if (!trackedGarment?.trail?.length) return;

    const points = trackedGarment.trail.map((step) => {
      const l = STORE_ZONES_LAYOUT[step.zoneCode] || { x: 0, z: 0 };
      return new THREE.Vector3(l.x, 0.55, l.z);
    });
    if (points.length < 2) return;

    const curve = new THREE.CatmullRomCurve3(points);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 40, 0.05, 8, false),
      new THREE.MeshBasicMaterial({ color: '#2563EB', transparent: true, opacity: 0.85 })
    );
    tg.add(tube);

    points.forEach((pt) => {
      const node = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 14, 14),
        new THREE.MeshBasicMaterial({ color: '#1E3A8A' })
      );
      node.position.copy(pt);
      tg.add(node);
    });

    const photon = new THREE.Mesh(
      new THREE.SphereGeometry(0.17, 14, 14),
      new THREE.MeshBasicMaterial({ color: '#06B6D4' })
    );
    tg.add(photon);
    refs.trajectoryCurve = curve;
    refs.photonMesh = photon;
    refs.photonProgress = 0;
  }, [trackedGarment]);

  // Anonymous Recorded Shopper Journey Replay (rendered strictly from recorded historical session path)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs.journeyGroup) return;
    const jg = refs.journeyGroup;
    while (jg.children.length > 0) {
      const ch = jg.children[0];
      jg.remove(ch);
      disposeObjectTree(ch);
    }
    refs.journeyWalker = null;
    refs.journeyCurve = null;

    if (twinMode !== 'journey' || !activeJourney?.steps?.length) return;

    // Anchor start at South Glass Entrance [0, 0.35, 8.2]
    const rawPts = [new THREE.Vector3(0, 0.35, 8.1)];
    activeJourney.steps.forEach((step, idx) => {
      const zc = String(step.zoneCode || 'Z01').toUpperCase();
      const l = STORE_ZONES_LAYOUT[zc] || { x: 0, z: 0 };
      const jx = (idx % 2 === 0 ? -0.25 : 0.25);
      const pt = new THREE.Vector3(l.x + jx, 0.35, l.z);
      const prev = rawPts[rawPts.length - 1];
      if (!prev || prev.distanceTo(pt) > 0.2) rawPts.push(pt);
    });
    if (activeJourney.hasPosCheckout) {
      const last = rawPts[rawPts.length - 1];
      const checkoutPt = new THREE.Vector3(STORE_ZONES_LAYOUT.BILLING.x, 0.35, STORE_ZONES_LAYOUT.BILLING.z);
      if (last.distanceTo(checkoutPt) > 0.4) rawPts.push(checkoutPt);
    }
    if (rawPts.length < 2) rawPts.push(rawPts[0].clone().add(new THREE.Vector3(0, 0, -1.6)));

    const curve = new THREE.CatmullRomCurve3(rawPts);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 64, 0.06, 8, false),
      new THREE.MeshBasicMaterial({ color: '#0284C7', transparent: true, opacity: 0.85 })
    );
    jg.add(tube);

    rawPts.forEach((pt, idx) => {
      const isCheckout = activeJourney.hasPosCheckout && idx === rawPts.length - 1;
      const wp = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.14, 0.1, 16),
        new THREE.MeshBasicMaterial({ color: idx === 0 ? '#10B981' : isCheckout ? '#0F172A' : '#2563EB' })
      );
      wp.position.set(pt.x, 0.08, pt.z);
      jg.add(wp);
    });

    const walker = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 16, 16),
      new THREE.MeshStandardMaterial({ color: '#06B6D4', emissive: '#0284C7', emissiveIntensity: 0.55 })
    );
    body.position.y = 0.55;
    walker.add(body);
    const baseRing = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.44, 24),
      new THREE.MeshBasicMaterial({ color: '#06B6D4', side: THREE.DoubleSide })
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = 0.05;
    walker.add(baseRing);

    const startPt = curve.getPointAt(0);
    walker.position.set(startPt.x, 0, startPt.z);
    jg.add(walker);

    refs.journeyCurve = curve;
    refs.journeyWalker = walker;
  }, [twinMode, activeJourney]);

  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs.journeyWalker || !refs.journeyCurve) return;
    const t = Math.min(1, Math.max(0, Number(journeyProgress || 0)));
    const pt = refs.journeyCurve.getPointAt(t);
    refs.journeyWalker.position.set(pt.x, 0, pt.z);
  }, [journeyProgress]);

  // Relevant Detection Pulse (Fires only on live WebSocket event or explicit zone sweep)
  useEffect(() => {
    if (!pulseTrigger) return;
    const refs = sceneRefs.current;
    if (!refs.pulseGroup) return;
    const layout = STORE_ZONES_LAYOUT[String(pulseTrigger.zoneCode || 'Z01').toUpperCase()] || { x: 0, z: 0 };
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.48, 32),
      new THREE.MeshBasicMaterial({ color: '#2563EB', transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(layout.x, 0.06, layout.z);
    refs.pulseGroup.add(ring);
    refs.pulseRings.push(ring);
  }, [pulseTrigger]);

  if (webglError) {
    return (
      <div className="h-full min-h-[420px] flex flex-col items-center justify-center bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-6 text-center">
        <AlertTriangle className="w-8 h-8 text-[#F59E0B] mb-2" />
        <p className="text-[14px] font-semibold text-[#0F172A]">3D Viewport Unavailable</p>
        <p className="text-[12px] text-[#64748B] mt-1">{webglError}</p>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full rounded-xl overflow-hidden bg-[#F1F5F9]">
      <div ref={mountRef} className="w-full h-full" />

      {/* Crisp Hover Tooltip */}
      {hoverInfo && (
        <div className="pointer-events-none absolute top-3 right-3 px-3 py-1.5 rounded-lg bg-white/95 border border-[#E2E8F0] shadow-sm text-[11.5px] text-[#0F172A] flex items-center gap-2">
          <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-mono font-bold text-[10.5px]">
            {hoverInfo.code}
          </span>
          <span className="font-medium">{hoverInfo.label}</span>
          <span className="text-[#64748B]">· {hoverInfo.status}</span>
        </div>
      )}

      {/* Subtle Controls Hint */}
      <div className="pointer-events-none absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-white/90 border border-[#E2E8F0] text-[#475569] text-[11px] font-medium flex items-center gap-1.5 shadow-xs">
        <Box className="w-3.5 h-3.5 text-[#2563EB]" />
        <span>
          {navMode === 'walk'
            ? 'Walk Mode: WASD / Arrows to move · Drag mouse to look'
            : 'Drag to rotate · Right-drag to pan · Scroll to zoom · Click zone, reader, or mirror'}
        </span>
      </div>
    </div>
  );
}
