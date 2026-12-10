import * as THREE from 'three';

export function createBuggyMesh() {
  const root = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x3f4a32, roughness: 0.72, metalness: 0.25 });
  const cageMat = new THREE.MeshStandardMaterial({ color: 0x1e2226, roughness: 0.5, metalness: 0.7 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x525860, metalness: 0.6, roughness: 0.4 });
  const gunMat = new THREE.MeshStandardMaterial({ color: 0x1a1d21, metalness: 0.8, roughness: 0.25 });

  // Lower Armored Chassis + Sloped Hood
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.75, 4.4), hullMat);
  chassis.position.y = 0.82;
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.45, 1.3), hullMat);
  hood.position.set(0, 1.15, -1.45);
  hood.rotation.x = 0.14;

  // Roll Cage Pillars & Roof Platform
  for (const [px, pz] of [[-0.95, -0.75], [0.95, -0.75], [-0.95, 1.15], [0.95, 1.15]]) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.35, 8), cageMat);
    pillar.position.set(px, 1.75, pz);
    root.add(pillar);
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.12, 2.1), hullMat);
  roof.position.set(0, 2.42, 0.2);

  // 4 Off-Road Tires + Rims
  for (const [wx, wz] of [[-1.22, -1.45], [1.22, -1.45], [-1.22, 1.45], [1.22, 1.45]]) {
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.38, 16), tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.position.set(wx, 0.52, wz);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.40, 10), rimMat);
    rim.rotation.z = Math.PI / 2;
    rim.position.set(wx, 0.52, wz);
    root.add(tire, rim);
  }

  // Headlights
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  for (const lx of [-0.68, 0.68]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.08), lightMat);
    hl.position.set(lx, 1.0, -2.21);
    root.add(hl);
  }

  // Independent 360-degree Roof Turret Heavy Machine Gun
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.set(0, 2.52, 0.2);

  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.14, 16), cageMat);
  const shield = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.55, 0.08), hullMat);
  shield.position.set(0, 0.36, -0.35);

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.72), gunMat);
  receiver.position.set(0, 0.42, -0.15);

  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x1a1d21, metalness: 0.85, roughness: 0.2, emissive: 0x000000 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 1.15, 10), barrelMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.44, -0.95);
  barrel.name = 'turretBarrel';

  const ammoBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 0.34), hullMat);
  ammoBox.position.set(-0.26, 0.38, -0.12);

  turret.add(ring, shield, receiver, barrel, ammoBox);
  root.add(chassis, hood, roof, turret);
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return root;
}
