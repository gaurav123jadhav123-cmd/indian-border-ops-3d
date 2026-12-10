import * as THREE from 'three';

export const MAP_HALF_SIZE = 140;

// Must match server/systems/terrainHeight.js 1:1
export function getTerrainHeight(x, z) {
  const riverCenter = Math.sin(x * 0.03) * 14;
  const distFromRiver = Math.abs(z - riverCenter);
  const valleyDip = Math.max(0, 1 - distFromRiver / 26) * -3.2;

  const ridgeNorth = Math.max(0, (z - 35) * 0.14);
  const ridgeSouth = Math.max(0, (-z - 35) * 0.14);

  const hills =
    Math.sin(x * 0.045) * Math.cos(z * 0.045) * 4.5 +
    Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.09) * 1.6 +
    Math.cos((x + z) * 0.025) * 2.2;

  const bharatBaseDist = Math.hypot(x, z + 95);
  const opforBaseDist = Math.hypot(x, z - 95);
  const baseFlatten = bharatBaseDist < 22 || opforBaseDist < 22 ? 0.25 : 1.0;

  return hills * baseFlatten + valleyDip + ridgeNorth + ridgeSouth;
}

function createHighResGroundMaps(maxAniso = 8) {
  const size = 1024;
  const albedoCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  albedoCanvas.width = bumpCanvas.width = size;
  albedoCanvas.height = bumpCanvas.height = size;

  const actx = albedoCanvas.getContext('2d');
  const bctx = bumpCanvas.getContext('2d');

  actx.fillStyle = '#8b8b8b';
  actx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 40000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const w = 1 + Math.random() * 5;
    const h = 1 + Math.random() * 3;
    const shade = 84 + Math.floor(Math.random() * 90);
    actx.fillStyle = `rgb(${shade},${shade - 2},${shade - 5})`;
    actx.fillRect(x, y, w, h);

    const b = 65 + Math.floor(Math.random() * 140);
    bctx.fillStyle = `rgb(${b},${b},${b})`;
    bctx.fillRect(x, y, w, h);
  }

  const albedoTex = new THREE.CanvasTexture(albedoCanvas);
  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  for (const t of [albedoTex, bumpTex]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(48, 48);
    t.anisotropy = maxAniso;
  }
  return { albedoTex, bumpTex };
}

function createWaterTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#4c9ec9';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(20,70,110,0.14)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 18 + Math.random() * 30, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(18, 4);
  return tex;
}

function createSkyAndMountains(scene) {
  const skyGeo = new THREE.SphereGeometry(520, 32, 24);
  const pos = skyGeo.attributes.position;
  const cols = [];
  const topCol = new THREE.Color(0x091e3a);
  const midCol = new THREE.Color(0x3e7cb8);
  const horCol = new THREE.Color(0xe6f0fa);

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, y / 320));
    const c = t < 0.32
      ? horCol.clone().lerp(midCol, t / 0.32)
      : midCol.clone().lerp(topCol, (t - 0.32) / 0.68);
    cols.push(c.r, c.g, c.b);
  }
  skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  scene.add(new THREE.Mesh(
    skyGeo,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false })
  ));

  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(12, 20, 20),
    new THREE.MeshBasicMaterial({ color: 0xfffbeb, fog: false })
  );
  sun.position.set(130, 185, -170);
  scene.add(sun);

  // Towering 360-degree Himalayan Snow Peaks Horizon Ring (Instanced for 1 draw call!)
  const peakGeo = new THREE.ConeGeometry(42, 82, 6);
  const peakMat = new THREE.MeshStandardMaterial({ color: 0xdbe6f0, roughness: 0.92, flatShading: true });
  const peakCount = 28;
  const peaks = new THREE.InstancedMesh(peakGeo, peakMat, peakCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < peakCount; i++) {
    const ang = (i / peakCount) * Math.PI * 2;
    const dist = 215 + (i % 3) * 28;
    dummy.position.set(Math.cos(ang) * dist, 24 + (i % 4) * 8, Math.sin(ang) * dist);
    dummy.rotation.y = ang + i;
    const sc = 0.9 + (i % 4) * 0.25;
    dummy.scale.set(sc, sc * (0.9 + (i % 3) * 0.2), sc);
    dummy.updateMatrix();
    peaks.setMatrixAt(i, dummy.matrix);
  }
  scene.add(peaks);
}

// High-FPS Instanced Vegetation & Rocks (4 draw calls total for 400+ objects!)
function buildInstancedNature(scene, bumpTex) {
  const dummy = new THREE.Object3D();

  // 1. Grass Tufts (1800 blades in 1 draw call)
  const grassCount = 1800;
  const bladeGeo = new THREE.ConeGeometry(0.11, 0.56, 4);
  bladeGeo.translate(0, 0.28, 0);
  const grass = new THREE.InstancedMesh(
    bladeGeo,
    new THREE.MeshStandardMaterial({ color: 0x395a2c, roughness: 0.9 }),
    grassCount
  );
  let gPlaced = 0;
  for (let i = 0; i < grassCount * 2 && gPlaced < grassCount; i++) {
    const gx = Math.sin(i * 12.9898) * 125;
    const gz = Math.cos(i * 78.233) * 120;
    const gy = getTerrainHeight(gx, gz);
    if (gy < -0.6 || gy > 6.5) continue;
    dummy.position.set(gx, gy - 0.05, gz);
    dummy.rotation.set((Math.random() - 0.5) * 0.25, Math.random() * Math.PI, (Math.random() - 0.5) * 0.25);
    const sc = 0.75 + Math.random() * 0.95;
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    grass.setMatrixAt(gPlaced++, dummy.matrix);
  }
  grass.count = gPlaced;
  grass.receiveShadow = true;
  scene.add(grass);

  // 2. Pine Trees (110 trees = 2 instanced draw calls: trunks + layered foliage)
  const treeCount = 110;
  const trunkInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.18, 0.30, 2.4, 7),
    new THREE.MeshStandardMaterial({ color: 0x4a3525, roughness: 0.95 }),
    treeCount
  );
  const foliageInst = new THREE.InstancedMesh(
    new THREE.ConeGeometry(1.75, 4.6, 8),
    new THREE.MeshStandardMaterial({ color: 0x1e3f2a, roughness: 0.85 }),
    treeCount
  );
  trunkInst.castShadow = true;
  foliageInst.castShadow = true;
  foliageInst.receiveShadow = true;

  let tPlaced = 0;
  for (let i = 0; i < 240 && tPlaced < treeCount; i++) {
    const tx = Math.sin(i * 19.7) * 124;
    const tz = Math.cos(i * 31.3) * 120;
    const ty = getTerrainHeight(tx, tz);
    if (ty < -0.5 || ty > 10.5 || (Math.abs(tx) < 16 && Math.abs(tz) < 16)) continue;

    const sc = 0.85 + (i % 4) * 0.18;
    dummy.position.set(tx, ty + 1.1 * sc, tz);
    dummy.rotation.set(0, i * 0.7, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(tPlaced, dummy.matrix);

    dummy.position.set(tx, ty + 3.6 * sc, tz);
    dummy.updateMatrix();
    foliageInst.setMatrixAt(tPlaced, dummy.matrix);
    tPlaced++;
  }
  trunkInst.count = foliageInst.count = tPlaced;
  scene.add(trunkInst, foliageInst);

  // 3. Craggy Boulders (90 rocks in 1 draw call)
  const rockCount = 90;
  const rockInst = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1.0, 1),
    new THREE.MeshStandardMaterial({ color: 0x6b7075, bumpMap: bumpTex, bumpScale: 0.45, roughness: 0.9 }),
    rockCount
  );
  rockInst.castShadow = true;
  rockInst.receiveShadow = true;
  let rPlaced = 0;
  for (let i = 0; i < 200 && rPlaced < rockCount; i++) {
    const rx = Math.sin(i * 41.3) * 124;
    const rz = Math.cos(i * 23.9) * 120;
    const ry = getTerrainHeight(rx, rz);
    if (ry < -0.5 || (Math.abs(rx) < 15 && Math.abs(rz) < 15)) continue;
    const s = 0.75 + (i % 4) * 0.42;
    dummy.position.set(rx, ry + s * 0.35, rz);
    dummy.rotation.set(i, i * 0.7, 0);
    dummy.scale.set(s, s * 0.8, s);
    dummy.updateMatrix();
    rockInst.setMatrixAt(rPlaced++, dummy.matrix);
  }
  rockInst.count = rPlaced;
  scene.add(rockInst);
}

function buildMilitaryVehicle(scene, x, z, yaw, color = 0x3f4a32) {
  const y = getTerrainHeight(x, z);
  const v = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.68, metalness: 0.3 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181a, roughness: 0.92 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.9, roughness: 0.1 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 4.4), bodyMat);
  chassis.position.y = 0.85;
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.85, 2.2), bodyMat);
  cab.position.set(0, 1.65, -0.3);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.55, 0.1), glassMat);
  windshield.position.set(0, 1.68, -1.41);

  for (const [wx, wz] of [[-1.1, -1.4], [1.1, -1.4], [-1.1, 1.4], [1.1, 1.4]]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 14), tireMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(wx, 0.45, wz);
    v.add(wheel);
  }
  v.add(chassis, cab, windshield);
  v.position.set(x, y, z);
  v.rotation.y = yaw;
  v.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(v);
}

function buildOpenBunker(scene, x, z, w, h, d, concreteMat, roofMat, sandbagMat) {
  const y = getTerrainHeight(x, z);
  const g = new THREE.Group();

  const floor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, d), concreteMat);
  floor.position.y = 0.15;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 1.0, 0.55, d + 1.0), roofMat);
  roof.position.y = h;
  g.add(floor, roof);

  for (const [px, pz] of [[-w / 2 + 0.45, -d / 2 + 0.45], [w / 2 - 0.45, -d / 2 + 0.45], [-w / 2 + 0.45, d / 2 - 0.45], [w / 2 - 0.45, d / 2 - 0.45]]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.9, h, 0.9), concreteMat);
    pillar.position.set(px, h / 2, pz);
    g.add(pillar);
  }

  const wallFront = new THREE.Mesh(new THREE.BoxGeometry(w - 1.4, 1.25, 0.5), concreteMat);
  wallFront.position.set(0, 0.62, -d / 2 + 0.3);
  const wallBack = new THREE.Mesh(new THREE.BoxGeometry(w - 1.4, 1.25, 0.5), concreteMat);
  wallBack.position.set(0, 0.62, d / 2 - 0.3);
  g.add(wallFront, wallBack);

  for (let row = 0; row < 2; row++) {
    for (let i = -3; i <= 3; i++) {
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.36, 0.55), sandbagMat);
      bag.position.set(i * 0.9 + (row % 2) * 0.3, 0.22 + row * 0.34, d / 2 + 1.0);
      g.add(bag);
    }
  }

  g.position.set(x, y - 0.15, z);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(g);
}

function buildTacticalCover(scene, concreteMat, sandbagMat) {
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x4b5336, roughness: 0.85 });
  const spots = [
    [-22, -16, 0.2], [22, -18, -0.3], [-20, 18, 0.1], [24, 16, -0.2],
    [0, -32, 0], [0, 32, 0], [-36, 4, 0.8], [36, -4, -0.8],
    [-14, -48, 0.15], [14, 48, -0.15]
  ];
  for (const [x, z, rot] of spots) {
    const y = getTerrainHeight(x, z);
    const g = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(4.8, 1.25, 0.55), concreteMat);
    wall.position.y = 0.62;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.25, 2.2), concreteMat);
    wing.position.set(2.15, 0.62, 0.9);
    const crate = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.85, 0.9), crateMat);
    crate.position.set(-1.3, 0.42, 0.85);
    g.add(wall, wing, crate);
    g.position.set(x, y - 0.1, z);
    g.rotation.y = rot;
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    scene.add(g);

    // Sandbag cover wall beside each tactical spot
    const sb = new THREE.Group();
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 5; col++) {
        const bag = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.34, 0.46), sandbagMat);
        bag.position.set((col - 2.5) * 0.8 + (row % 2) * 0.3, 0.17 + row * 0.32, 0);
        sb.add(bag);
      }
    }
    const sy = getTerrainHeight(x - 3.6, z + 1.5);
    sb.position.set(x - 3.6, sy - 0.05, z + 1.5);
    sb.rotation.y = rot + 0.35;
    sb.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    scene.add(sb);
  }
}

export function buildBorderTerrain(scene, renderer) {
  createSkyAndMountains(scene);
  const maxAniso = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
  const { albedoTex, bumpTex } = createHighResGroundMaps(maxAniso);

  const size = MAP_HALF_SIZE * 2;
  const segments = 140; // Balanced for 60 FPS on mobile
  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = [];

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setY(i, y);

    const noise = (Math.sin(x * 0.35) + Math.cos(z * 0.35)) * 0.03;
    if (y < -1.5) colors.push(0.26, 0.48, 0.66);
    else if (y < 0.8) colors.push(0.32 + noise, 0.42 + noise, 0.28);
    else if (y < 5.5) colors.push(0.44 + noise, 0.40 + noise, 0.35);
    else if (y < 10.5) colors.push(0.55 + noise, 0.55 + noise, 0.57);
    else colors.push(0.95, 0.97, 1.0);
  }

  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const terrainMesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: albedoTex,
      bumpMap: bumpTex,
      bumpScale: 0.72,
      roughness: 0.88,
      metalness: 0.05
    })
  );
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  buildInstancedNature(scene, bumpTex);

  // Animated Reflective Glacial River
  const waterTex = createWaterTexture();
  const riverMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(size, 36),
    new THREE.MeshStandardMaterial({
      color: 0x62b4de,
      map: waterTex,
      roughness: 0.08,
      metalness: 0.65,
      transparent: true,
      opacity: 0.80
    })
  );
  riverMesh.rotation.x = -Math.PI / 2;
  riverMesh.position.set(0, -1.65, 0);
  riverMesh.receiveShadow = true;
  scene.add(riverMesh);

  // LAC Border Perimeter Fence
  const postMat = new THREE.MeshStandardMaterial({ color: 0x3b424d, roughness: 0.5, metalness: 0.6 });
  const wireMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  for (let x = -124; x <= 124; x += 10) {
    if (Math.abs(x) < 10) continue;
    const z = Math.sin(x * 0.03) * 14 + 6;
    const y = getTerrainHeight(x, z);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 3.2, 6), postMat);
    post.position.set(x, y + 1.6, z);
    post.castShadow = true;
    scene.add(post);
  }
  const linePts = [];
  for (let x = -130; x <= 130; x += 5) {
    const z = Math.sin(x * 0.03) * 14 + 6;
    linePts.push(new THREE.Vector3(x, getTerrainHeight(x, z) + 2.6, z));
  }
  scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(linePts), wireMat));

  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x5c6268, bumpMap: bumpTex, bumpScale: 0.28, roughness: 0.88 });
  const sandbagMat = new THREE.MeshStandardMaterial({ color: 0x917f5e, roughness: 0.95 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x333940, roughness: 0.6, metalness: 0.35 });

  buildOpenBunker(scene, -45, -20, 8, 3.4, 8, concreteMat, roofMat, sandbagMat);
  buildOpenBunker(scene, 45, 20, 8, 3.4, 8, concreteMat, roofMat, sandbagMat);
  buildOpenBunker(scene, 0, 0, 12, 3.2, 6, concreteMat, roofMat, sandbagMat);
  buildOpenBunker(scene, -24, -72, 5, 7.2, 5, concreteMat, roofMat, sandbagMat);
  buildOpenBunker(scene, 24, 72, 5, 7.2, 5, concreteMat, roofMat, sandbagMat);
  buildTacticalCover(scene, concreteMat, sandbagMat);

  buildMilitaryVehicle(scene, -16, -64, 0.3, 0x3f4a32);
  buildMilitaryVehicle(scene, 18, 64, Math.PI - 0.2, 0x453b35);

  // Radio Comms Tower with Blinking Beacon at Bharat Base
  const towerY = getTerrainHeight(-12, -78);
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.35, 16, 6), postMat);
  tower.position.set(-12, towerY + 8, -78);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff2222 }));
  beacon.position.set(-12, towerY + 16.2, -78);
  scene.add(tower, beacon);

  // Indian Tricolor Outpost Flag
  const flagY = getTerrainHeight(0, -76);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 9.5, 8), postMat);
  pole.position.set(-8, flagY + 4.75, -76);
  scene.add(pole);

  const saffron = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.72, 0.08), new THREE.MeshStandardMaterial({ color: 0xff9933 }));
  saffron.position.set(-6.3, flagY + 9.0, -76);
  const white = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.72, 0.08), new THREE.MeshStandardMaterial({ color: 0xffffff }));
  white.position.set(-6.3, flagY + 8.28, -76);
  const green = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.72, 0.08), new THREE.MeshStandardMaterial({ color: 0x138808 }));
  green.position.set(-6.3, flagY + 7.56, -76);
  scene.add(saffron, white, green);

  const snowCount = 900;
  const snowPos = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    snowPos[i * 3] = (Math.random() - 0.5) * 240;
    snowPos[i * 3 + 1] = Math.random() * 45;
    snowPos[i * 3 + 2] = (Math.random() - 0.5) * 240;
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snowPoints = new THREE.Points(
    snowGeo,
    new THREE.PointsMaterial({ color: 0xffffff, size: 0.26, transparent: true, opacity: 0.65 })
  );
  scene.add(snowPoints);

  return { snowPoints, waterTex, beacon };
}
