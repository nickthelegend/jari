/**
 * The landing's real-time 3D object: Pumasi's split token. A porcelain half (what the user keeps)
 * and a black ceramic half (the solver's share) held by chrome rims, with tally notches carved in
 * the faces. It turns toward the pointer and the halves part on hover. Loaded lazily in its own
 * chunk; the landing shows the generated still until this reports ready, and never mounts it
 * under reduced motion or without WebGL. The render loop stops while the hero is off screen.
 */
import { useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";

const R = 1.35;
const H = 0.34;

function Half({ side, hovered }: { side: -1 | 1; hovered: React.MutableRefObject<boolean> }) {
  const g = useRef<THREE.Group>(null);
  const porcelain = side < 0;
  const body = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: porcelain ? "#f2f2f0" : "#141414",
        roughness: porcelain ? 0.3 : 0.08,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: porcelain ? 0.12 : 0.05,
        sheen: porcelain ? 0.2 : 0,
      }),
    [porcelain],
  );
  const chrome = useMemo(() => new THREE.MeshStandardMaterial({ color: "#d9d9d9", metalness: 1, roughness: 0.14 }), []);
  const notchMat = useMemo(() => new THREE.MeshStandardMaterial({ color: porcelain ? "#141414" : "#cfcfcf", metalness: porcelain ? 0 : 1, roughness: porcelain ? 0.6 : 0.2 }), [porcelain]);
  // half cylinder: theta 0..PI is +x, PI..2PI is -x; rotated so the faces look at the camera
  const thetaStart = porcelain ? Math.PI : 0;
  const notches = porcelain ? [-0.32, -0.56, -0.8, -1.04] : [0.42];
  useFrame((_, dt) => {
    if (!g.current) return;
    const target = hovered.current ? side * 0.16 : side * 0.035;
    g.current.position.x = THREE.MathUtils.damp(g.current.position.x, target, 6, dt);
  });
  return (
    <group ref={g}>
      <mesh material={body} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[R, R, H, 96, 1, false, thetaStart, Math.PI]} />
      </mesh>
      {/* the cut face along the split */}
      <mesh material={body} position={[0, 0, 0]} rotation={[0, side < 0 ? Math.PI / 2 : -Math.PI / 2, 0]}>
        <planeGeometry args={[H, R * 2]} />
      </mesh>
      {/* chrome rim, one half-torus per face */}
      {[H / 2, -H / 2].map((z) => (
        <mesh key={z} material={chrome} position={[0, 0, z]} rotation={[0, 0, porcelain ? Math.PI / 2 : -Math.PI / 2]}>
          <torusGeometry args={[R - 0.02, 0.045, 16, 96, Math.PI]} />
        </mesh>
      ))}
      {notches.map((x) => (
        <mesh key={x} material={notchMat} position={[x, 0, H / 2 + 0.005]}>
          <boxGeometry args={[0.075, Math.sqrt(Math.max(0.1, R * R - x * x)) * 1.15, 0.03]} />
        </mesh>
      ))}
    </group>
  );
}

function Token() {
  const root = useRef<THREE.Group>(null);
  const hovered = useRef(false);
  // Narrow stages (phones) get a smaller token lifted above the surplus chip.
  const aspect = useThree((s) => s.viewport.aspect);
  const fit = Math.min(1, aspect / 1.12);
  const lift = aspect < 1.05 ? 0.32 : 0;
  useFrame((state, dt) => {
    const g = root.current;
    if (!g) return;
    const t = state.clock.elapsedTime;
    g.rotation.y = THREE.MathUtils.damp(g.rotation.y, -0.42 + state.pointer.x * 0.55, 4, dt);
    g.rotation.x = THREE.MathUtils.damp(g.rotation.x, 0.18 - state.pointer.y * 0.32, 4, dt);
    g.position.y = lift + Math.sin(t * 1.1) * 0.05;
  });
  return (
    <group ref={root} scale={fit} onPointerOver={() => (hovered.current = true)} onPointerOut={() => (hovered.current = false)}>
      <Half side={-1} hovered={hovered} />
      <Half side={1} hovered={hovered} />
    </group>
  );
}

export default function HeroToken({ onReady, active = true }: { onReady?: () => void; active?: boolean }) {
  return (
    <Canvas
      frameloop={active ? "always" : "never"}
      dpr={[1, 1.5]}
      camera={{ position: [0, 0.1, 6.6], fov: 34 }}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      onCreated={({ gl }) => {
        gl.setClearColor(0x000000, 0);
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        requestAnimationFrame(() => onReady?.());
      }}
      aria-hidden="true"
    >
      <ambientLight intensity={0.15} />
      <directionalLight position={[4, 5, 3]} intensity={2.2} />
      <Token />
      <ContactShadows frames={1} position={[0, -1.65, 0]} opacity={0.55} scale={6} blur={2.6} far={3} color="#000000" />
      <Environment resolution={256}>
        <Lightformer form="rect" intensity={6} position={[3.5, 4, 3]} rotation={[0, -0.7, 0]} scale={[6, 1.6, 1]} />
        <Lightformer form="rect" intensity={3} position={[-5, 0.5, 2]} rotation={[0, 1.2, 0]} scale={[1.2, 6, 1]} />
        <Lightformer form="rect" intensity={2} position={[0, -3, 3]} rotation={[1.2, 0, 0]} scale={[6, 1, 1]} />
        <Lightformer form="ring" intensity={2.4} position={[0, 2, -5]} scale={3} />
      </Environment>
    </Canvas>
  );
}
