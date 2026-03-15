/**
 * ParticleEarth.jsx  — SCROLL-CONTROLLED VERSION
 *
 * Install:
 *   npm install three @react-three/fiber @react-three/drei
 *
 * NO ScrollControls, NO OrbitControls.
 * Scroll is driven by a plain wheel + touch listener on the wrapper div.
 * A shared `scrollRef` (0–1) is passed as a prop into the Canvas tree so
 * every component reads it directly inside useFrame — zero React re-renders.
 *
 * Scroll map  (0 → 1):
 *   0.00 – 0.10  particles fade in
 *   0.10 – 0.40  galaxy → globe gather
 *   0.40 – 0.55  globe spins, arcs / nodes / atmosphere appear
 *   0.55 – 0.65  arcs fully visible
 *   0.65 – 1.00  saturn ring assembles, arcs fade out
 */

import { useRef, useMemo, useState, useEffect, useCallback } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'

// ─── Config ───────────────────────────────────────────────────────────────────
const PARTICLE_COUNT = 28000
const STAR_COUNT     = 3500
const PARTICLE_SIZE  = 0.009
const STAR_SIZE      = 0.018
const ARC_SEGMENTS   = 60
const ARC_LIFT       = 0.35

// Scroll thresholds (0–1)
const T_FADE_START   = 0.00
const T_FADE_END     = 0.10
const T_GATHER_START = 0.10
const T_GATHER_END   = 0.40
const T_SPIN_START   = 0.40
const T_ARC_FULL     = 0.55
const T_RING_START   = 0.65
const T_RING_FULL    = 1.00

// ─── Ring ─────────────────────────────────────────────────────────────────────
const RING_PARTICLE_COUNT = 12000
const RING_INNER          = 1.45
const RING_OUTER          = 2.2
const RING_TILT           = 0.12
const RING_COLORS         = ['#60c8ff','#4ab0f0','#80d8ff','#b8eaff','#ffffff','#3090d8']

// ─── Colors ───────────────────────────────────────────────────────────────────
const LAND_COLOR     = '#60c8ff'
const OCEAN_COLOR    = '#0a1a3a'
const BRIGHT_DOT     = '#ffffff'
const STAR_COLOR     = '#a8d4ff'
const ARC_COLOR      = '#ff6060'
const ARC_HEAD_COLOR = '#ffffff'

const hexToRgb01 = h => ({
  r: parseInt(h.slice(1,3),16)/255,
  g: parseInt(h.slice(3,5),16)/255,
  b: parseInt(h.slice(5,7),16)/255,
})

// ─── Easing ───────────────────────────────────────────────────────────────────
const easeInOutQuart = t => t<0.5 ? 8*t*t*t*t : 1-Math.pow(-2*t+2,4)/2
const easeOutCubic   = t => 1-Math.pow(1-t,3)
const easeInOutCubic = t => t<0.5 ? 4*t*t*t : 1-Math.pow(-2*t+2,3)/2
const norm = (s,lo,hi) => Math.max(0,Math.min(1,(s-lo)/(hi-lo)))

const HUBS = [
  {id:'na',lat:40, lon:-100},{id:'sa',lat:-10,lon:-55},
  {id:'eu',lat:52, lon:12  },{id:'af',lat:5,  lon:22 },
  {id:'as',lat:35, lon:100 },{id:'au',lat:-25,lon:135},
]
const ARC_ROUTES  = [[0,2],[0,1],[2,4],[2,3],[1,3],[3,4],[4,5],[0,4],[2,5]]
const ARC_CONFIGS = ARC_ROUTES.map((_,i)=>({
  speed:       0.28+(i%3)*0.08,
  trailLen:    0.18+(i%4)*0.05,
  startOffset: i/ARC_ROUTES.length,
}))
const NODES = [
  {id:'countries', lat:45,  lon:-100,icon:'⚑',label:'15 Countries',  delay:0.00,side:'left' },
  {id:'clinics',   lat:52,  lon:20,  icon:'✚',label:'20,456 Clinics',delay:0.03,side:'right'},
  {id:'treatments',lat:-20, lon:-50, icon:'⬡',label:'320 Treatments',delay:0.06,side:'right'},
]

// ─── Helpers ──────────────────────────────────────────────────────────────────
const latLonToXYZ = (lat,lon) => {
  const la=(lat*Math.PI)/180, lo=(lon*Math.PI)/180
  return new THREE.Vector3(Math.cos(la)*Math.sin(lo), Math.sin(la), Math.cos(la)*Math.cos(lo))
}
function slerp(a,b,t){
  const dot=Math.max(-1,Math.min(1,a.dot(b))), omega=Math.acos(dot)
  if(Math.abs(omega)<0.0001) return a.clone().lerp(b,t).normalize()
  const s=Math.sin(omega)
  return new THREE.Vector3(
    a.x*Math.sin((1-t)*omega)/s+b.x*Math.sin(t*omega)/s,
    a.y*Math.sin((1-t)*omega)/s+b.y*Math.sin(t*omega)/s,
    a.z*Math.sin((1-t)*omega)/s+b.z*Math.sin(t*omega)/s,
  )
}
const buildArcPoints = (fh,th,seg=ARC_SEGMENTS) => {
  const a=latLonToXYZ(fh.lat,fh.lon).normalize(), b=latLonToXYZ(th.lat,th.lon).normalize()
  return Array.from({length:seg+1},(_,i)=>{
    const t=i/seg, p=slerp(a,b,t)
    return p.normalize().multiplyScalar(1+Math.sin(t*Math.PI)*ARC_LIFT)
  })
}

// ─── Continent polygons ───────────────────────────────────────────────────────
const CONTINENT_POLYGONS = [
  ["North America",[[72,-168],[78,-95],[83,-60],[76,-20],[67,-45],[58,-54],[46,-52],[37,-76],[30,-85],[25,-97],[16,-100],[12,-87],[16,-83],[20,-75],[15,-61],[10,-85],[15,-95],[14,-105],[32,-119],[49,-125],[58,-137],[60,-145],[62,-165],[65,-168],[72,-168]]],
  ["South America",[[12,-77],[5,-80],[-4,-81],[-10,-75],[-18,-70],[-30,-71],[-40,-72],[-55,-70],[-56,-67],[-50,-64],[-43,-55],[-37,-54],[-28,-48],[-22,-40],[-12,-37],[-5,-35],[0,-50],[4,-52],[10,-59],[12,-69],[12,-77]]],
  ["Europe",       [[71,30],[70,55],[65,60],[60,30],[55,20],[50,40],[45,28],[41,29],[37,15],[37,5],[43,3],[48,-5],[50,0],[54,5],[58,5],[60,-5],[62,0],[60,10],[62,20],[65,20],[71,30]]],
  ["Africa",       [[37,-10],[32,35],[12,45],[0,42],[-25,35],[-34,20],[-30,15],[-28,10],[-15,12],[-12,0],[-5,-8],[0,-10],[12,-15],[20,-17],[30,-15],[37,-10]]],
  ["Asia",         [[65,60],[57,40],[50,40],[45,28],[40,27],[38,35],[30,35],[27,45],[30,60],[37,75],[32,85],[27,90],[23,95],[15,98],[12,105],[12,120],[22,125],[30,125],[35,135],[45,145],[50,145],[55,135],[60,125],[65,110],[70,90],[72,70],[65,60]]],
  ["Australia",    [[-10,112],[-20,115],[-30,115],[-40,115],[-38,140],[-28,153],[-15,145],[-10,135],[-10,112]]],
  ["Antarctica",   [[-65,-180],[-70,-120],[-80,-60],[-75,0],[-80,60],[-70,120],[-65,180],[-60,180],[-60,-180],[-65,-180]]],
  ["Greenland",    [[83,-60],[78,-20],[67,-45],[58,-54],[60,-40],[70,-30],[80,-35],[83,-60]]],
]
function pointInPoly(lat,lon,poly){
  let inside=false,n=poly.length
  for(let i=0,j=n-1;i<n;j=i++){
    const[yi,xi]=poly[i],[yj,xj]=poly[j]
    if((yi>lat)!==(yj>lat)&&lon<((xj-xi)*(lat-yi))/(yj-yi)+xi)inside=!inside
  }
  return inside
}
const isLand=(lat,lon)=>CONTINENT_POLYGONS.some(([,p])=>pointInPoly(lat,lon,p))
const toLonLat=(x,y,z)=>[Math.asin(Math.max(-1,Math.min(1,y)))*(180/Math.PI),Math.atan2(x,z)*(180/Math.PI)]

// ─── Galaxy disk scatter ──────────────────────────────────────────────────────
function galaxyDiskPosition(i){
  let s=i*2654435761
  const rng=()=>{s=(s^(s>>>16))*2246822519;s=(s^(s>>>13))*3266489917;s=(s^(s>>>16))>>>0;return s/4294967296}
  const type=rng()
  if(type<0.05){
    const phi=Math.acos(1-2*rng()),theta=rng()*Math.PI*2,r=Math.pow(rng(),2)*1.2
    return[Math.sin(phi)*Math.cos(theta)*r,Math.cos(phi)*r*0.15,Math.sin(phi)*Math.sin(theta)*r]
  }else if(type<0.65){
    const arm=Math.floor(rng()*2),t=Math.pow(rng(),0.6)
    const a=arm*Math.PI+t*Math.PI*2.4+rng()*0.6,d=t*7.5+rng()*0.8,sp=(rng()-0.5)*0.35
    return[Math.cos(a)*d,sp*(1-t*0.5),Math.sin(a)*d]
  }else if(type<0.84){
    const a=rng()*Math.PI*2,r=rng()*9
    return[Math.cos(a)*r,-(rng()*2.5+0.2),Math.sin(a)*r]
  }else{
    const phi=Math.acos(1-2*rng()),theta=rng()*Math.PI*2,r=4+rng()*5
    return[Math.sin(phi)*Math.cos(theta)*r,Math.abs(Math.cos(phi))*r*0.4+rng()*0.5,Math.sin(phi)*Math.sin(theta)*r]
  }
}

// ─── StarField ────────────────────────────────────────────────────────────────
function StarField(){
  const geo=useMemo(()=>{
    const pos=new Float32Array(STAR_COUNT*3),col=new Float32Array(STAR_COUNT*3),sc=hexToRgb01(STAR_COLOR)
    for(let i=0;i<STAR_COUNT;i++){
      const r=18+Math.random()*22,t=Math.random()*Math.PI*2,p=Math.acos(2*Math.random()-1)
      pos[i*3]=r*Math.sin(p)*Math.cos(t);pos[i*3+1]=r*Math.sin(p)*Math.sin(t);pos[i*3+2]=r*Math.cos(p)
      const b=0.4+Math.random()*0.6;col[i*3]=sc.r*b;col[i*3+1]=sc.g*b;col[i*3+2]=sc.b*b
    }
    const g=new THREE.BufferGeometry()
    g.setAttribute('position',new THREE.BufferAttribute(pos,3))
    g.setAttribute('color',   new THREE.BufferAttribute(col,3))
    return g
  },[])
  return(
    <points geometry={geo}>
      <pointsMaterial size={STAR_SIZE} vertexColors transparent opacity={0.85} depthWrite={false} sizeAttenuation/>
    </points>
  )
}

// ─── Atmosphere ───────────────────────────────────────────────────────────────
function Atmosphere({scrollRef}){
  const meshRef=useRef()
  useFrame(({clock})=>{
    const mat=meshRef.current?.material;if(!mat)return
    const s=scrollRef.current
    mat.opacity=easeOutCubic(norm(s,T_SPIN_START,T_ARC_FULL))*(0.13+Math.sin(clock.getElapsedTime()*0.6)*0.03)
  })
  return(
    <mesh ref={meshRef}>
      <sphereGeometry args={[1.08,64,64]}/>
      <meshBasicMaterial color="#1155cc" transparent opacity={0} side={THREE.BackSide} depthWrite={false}/>
    </mesh>
  )
}

// ─── HubDot ───────────────────────────────────────────────────────────────────
function HubDot({position,scrollRef,staggerOffset=0}){
  const meshRef=useRef(),glowRef=useRef()
  useFrame(({clock})=>{
    const s=scrollRef.current
    const fadeIn=easeOutCubic(norm(s,T_SPIN_START+staggerOffset*0.01,T_ARC_FULL))*(1-norm(s,T_RING_START,T_RING_FULL))
    const pulse=0.5+Math.sin(clock.getElapsedTime()*2.2+staggerOffset)*0.5
    if(meshRef.current)meshRef.current.material.opacity=fadeIn
    if(glowRef.current)glowRef.current.material.opacity=fadeIn*pulse*0.45
  })
  return(
    <group position={position}>
      <mesh ref={glowRef}><sphereGeometry args={[0.026,16,16]}/><meshBasicMaterial color={ARC_COLOR} transparent opacity={0} depthWrite={false}/></mesh>
      <mesh ref={meshRef}><sphereGeometry args={[0.013,16,16]}/><meshBasicMaterial color={ARC_HEAD_COLOR} transparent opacity={0}/></mesh>
    </group>
  )
}

// ─── Single Arc ───────────────────────────────────────────────────────────────
function GreatCircleArc({fromHub,toHub,config,arcIdx,scrollRef}){
  const lineRef=useRef(),headRef=useRef(),progressRef=useRef(config.startOffset)
  const arcRgb=useMemo(()=>hexToRgb01(ARC_COLOR),[])
  const headRgb=useMemo(()=>hexToRgb01(ARC_HEAD_COLOR),[])
  const allPoints=useMemo(()=>buildArcPoints(fromHub,toHub,ARC_SEGMENTS),[fromHub,toHub])
  const geo=useMemo(()=>{
    const g=new THREE.BufferGeometry()
    g.setAttribute('position',new THREE.BufferAttribute(new Float32Array((ARC_SEGMENTS+1)*3),3))
    g.setAttribute('color',   new THREE.BufferAttribute(new Float32Array((ARC_SEGMENTS+1)*3),3))
    g.setDrawRange(0,0)
    return g
  },[])
  useFrame(({clock})=>{
    const s=scrollRef.current
    const fadeAlpha=easeOutCubic(norm(s,T_SPIN_START+arcIdx*0.005,T_ARC_FULL))*(1-norm(s,T_RING_START,T_RING_FULL))
    if(fadeAlpha<=0){geo.setDrawRange(0,0);if(headRef.current)headRef.current.material.opacity=0;return}
    progressRef.current+=config.speed*(1/60)
    if(progressRef.current>1+config.trailLen)progressRef.current=-config.trailLen
    const progress=progressRef.current
    const trailStart=Math.max(0,progress-config.trailLen),trailEnd=Math.min(1,progress)
    if(trailEnd<=trailStart){geo.setDrawRange(0,0);if(headRef.current)headRef.current.material.opacity=0;return}
    const totalPts=allPoints.length
    const startIdx=Math.floor(trailStart*(totalPts-1)),endIdx=Math.ceil(trailEnd*(totalPts-1))
    const count=Math.max(0,endIdx-startIdx+1)
    const posArr=geo.attributes.position.array,colArr=geo.attributes.color.array
    for(let i=0;i<count;i++){
      const pt=allPoints[Math.min(startIdx+i,totalPts-1)]
      posArr[i*3]=pt.x;posArr[i*3+1]=pt.y;posArr[i*3+2]=pt.z
      const frac=i/Math.max(count-1,1),a=frac*fadeAlpha,hf=Math.pow(frac,3)
      colArr[i*3]=arcRgb.r*a+headRgb.r*(1-arcRgb.r)*hf*a
      colArr[i*3+1]=arcRgb.g*a+headRgb.g*(1-arcRgb.g)*hf*a
      colArr[i*3+2]=arcRgb.b*a+headRgb.b*(1-arcRgb.b)*hf*a
    }
    geo.attributes.position.needsUpdate=true;geo.attributes.color.needsUpdate=true
    geo.setDrawRange(0,count)
    if(headRef.current&&progress>=0&&progress<=1){
      const hp=allPoints[endIdx]??allPoints[totalPts-1]
      headRef.current.position.set(hp.x,hp.y,hp.z)
      const pulse=0.7+Math.sin(clock.getElapsedTime()*5+config.startOffset*10)*0.3
      headRef.current.material.opacity=fadeAlpha*pulse
      headRef.current.scale.setScalar(0.8+pulse*0.3)
    }else if(headRef.current)headRef.current.material.opacity=0
  })
  return(
    <>
      <line ref={lineRef} geometry={geo}><lineBasicMaterial vertexColors transparent opacity={1} depthWrite={false} linewidth={1}/></line>
      <mesh ref={headRef}><sphereGeometry args={[0.018,12,12]}/><meshBasicMaterial color={ARC_HEAD_COLOR} transparent opacity={0} depthWrite={false}/></mesh>
    </>
  )
}

// ─── All Arcs ─────────────────────────────────────────────────────────────────
function GreatCircleArcs({scrollRef}){
  const hubPos=useMemo(()=>HUBS.map(h=>latLonToXYZ(h.lat,h.lon).normalize()),[])
  return(
    <>
      {hubPos.map((pos,idx)=>(
        <HubDot key={HUBS[idx].id} position={pos} scrollRef={scrollRef} staggerOffset={idx}/>
      ))}
      {ARC_ROUTES.map(([a,b],ri)=>(
        <GreatCircleArc key={ri} fromHub={HUBS[a]} toHub={HUBS[b]} config={ARC_CONFIGS[ri]} arcIdx={ri} scrollRef={scrollRef}/>
      ))}
    </>
  )
}

// ─── NodeDot ──────────────────────────────────────────────────────────────────
function NodeDot({position,scrollRef,nodeScrollDelay}){
  const meshRef=useRef(),glowRef=useRef()
  useFrame(({clock})=>{
    const s=scrollRef.current
    const fadeIn=easeOutCubic(norm(s,T_SPIN_START+nodeScrollDelay,T_ARC_FULL))*(1-norm(s,T_RING_START,T_RING_FULL))
    const pulse=0.6+Math.sin(clock.getElapsedTime()*2.5)*0.4
    if(meshRef.current)meshRef.current.material.opacity=fadeIn
    if(glowRef.current)glowRef.current.material.opacity=fadeIn*pulse*0.4
  })
  return(
    <group position={position}>
      <mesh ref={glowRef}><sphereGeometry args={[0.022,16,16]}/><meshBasicMaterial color="#60c8ff" transparent opacity={0} depthWrite={false}/></mesh>
      <mesh ref={meshRef}><sphereGeometry args={[0.012,16,16]}/><meshBasicMaterial color="#ffffff" transparent opacity={0}/></mesh>
    </group>
  )
}

// ─── Saturn Ring ──────────────────────────────────────────────────────────────
const FALL_THRESHOLD = 0.72   // normalized radius where falling begins (0=inner, 1=outer)
const MAX_FALL       = 0.18   // max fall distance in world units (keep small!)
const FALL_SPEED_MIN = 0.002
const FALL_SPEED_MAX = 0.007
 
function SaturnRing({ scrollRef }) {
  const ringRef      = useRef()
  const bandRefs     = useRef([])
  const ringGroupRef = useRef()
 
  const nodeWorldPos = useMemo(
    () => NODES.map(n => latLonToXYZ(n.lat, n.lon).normalize()),
    []
  )
 
  // ── ring destination positions + colors (identical to original) ─────────────
  const { ringTo, ringColors, ringNR } = useMemo(() => {
    const to   = new Float32Array(RING_PARTICLE_COUNT * 3)
    const cols = new Float32Array(RING_PARTICLE_COUNT * 3)
    const nr   = new Float32Array(RING_PARTICLE_COUNT) // normalized radius per particle
    for (let i = 0; i < RING_PARTICLE_COUNT; i++) {
      const angle = Math.random() * Math.PI * 2
      const r     = RING_INNER + Math.pow(Math.random(), 0.7) * (RING_OUTER - RING_INNER)
      const j     = (Math.random() - 0.5) * 0.04
      to[i * 3]     = Math.cos(angle) * r
      to[i * 3 + 1] = j
      to[i * 3 + 2] = Math.sin(angle) * r
      nr[i]         = (r - RING_INNER) / (RING_OUTER - RING_INNER)
 
      const bc  = hexToRgb01(RING_COLORS[i % RING_COLORS.length])
      const v   = 0.5 + Math.random() * 0.5
      const bri = v * Math.max(0.2, 1 - Math.abs(nr[i] - 0.5) * 1.2)
      cols[i * 3]     = bc.r * bri
      cols[i * 3 + 1] = bc.g * bri
      cols[i * 3 + 2] = bc.b * bri
    }
    return { ringTo: to, ringColors: cols, ringNR: nr }
  }, [])
 
  // ── per-particle fall metadata (only used for outer particles) ──────────────
  const fallMeta = useMemo(() => {
    const speed  = new Float32Array(RING_PARTICLE_COUNT)
    const phase  = new Float32Array(RING_PARTICLE_COUNT) // stagger start time
    const tFreq  = new Float32Array(RING_PARTICLE_COUNT) // twinkle frequency
    const tPhase = new Float32Array(RING_PARTICLE_COUNT) // twinkle phase
    for (let i = 0; i < RING_PARTICLE_COUNT; i++) {
      // Only outer particles fall, but fill all so indexing stays simple
      const outerFactor = Math.max(0, (ringNR[i] - FALL_THRESHOLD) / (1 - FALL_THRESHOLD))
      speed[i]  = (FALL_SPEED_MIN + Math.random() * (FALL_SPEED_MAX - FALL_SPEED_MIN)) * outerFactor
      phase[i]  = Math.random() * 3.5        // seconds before this particle starts falling
      tFreq[i]  = 2.0 + Math.random() * 5.0 // twinkle cycles/sec
      tPhase[i] = Math.random() * Math.PI * 2
    }
    return { speed, phase, tFreq, tPhase }
  }, [ringNR])
 
  // ── gather start positions (same as original) ───────────────────────────────
  const initialPos = useMemo(() => {
    const pos = new Float32Array(RING_PARTICLE_COUNT * 3)
    for (let i = 0; i < RING_PARTICLE_COUNT; i++) {
      const np = nodeWorldPos[i % 3]
      const sc = 0.15
      pos[i * 3]     = np.x + (Math.random() - 0.5) * sc
      pos[i * 3 + 1] = np.y + (Math.random() - 0.5) * sc
      pos[i * 3 + 2] = np.z + (Math.random() - 0.5) * sc
    }
    return pos
  }, [nodeWorldPos])
 
  const ringGeo = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(initialPos.slice(), 3))
    g.setAttribute('color',    new THREE.BufferAttribute(ringColors, 3))
    return g
  }, [initialPos, ringColors])
 
  // ── frame loop ───────────────────────────────────────────────────────────────
  useFrame(({ clock }) => {
    const s     = scrollRef.current
    const ringT = norm(s, T_RING_START, T_RING_FULL)
    if (ringT <= 0) return
 
    if (ringGroupRef.current)
      ringGroupRef.current.rotation.y = clock.getElapsedTime() * 0.12
 
    const t   = clock.getElapsedTime()
    const rpa = ringGeo.attributes.position.array
 
    for (let i = 0; i < RING_PARTICLE_COUNT; i++) {
      // ── original gather lerp (same as before) ──────────────────────────────
      const stagger = (i / RING_PARTICLE_COUNT) * 0.35
      const pt      = Math.max(0, Math.min((ringT - stagger) / (1 - stagger), 1))
      const et      = easeInOutCubic(pt)
 
      const gx = initialPos[i * 3]     + (ringTo[i * 3]     - initialPos[i * 3])     * et
      const gy = initialPos[i * 3 + 1] + (ringTo[i * 3 + 1] - initialPos[i * 3 + 1]) * et
      const gz = initialPos[i * 3 + 2] + (ringTo[i * 3 + 2] - initialPos[i * 3 + 2]) * et
 
      // ── only outer-edge particles fall ────────────────────────────────────
      const isOuter = ringNR[i] >= FALL_THRESHOLD && fallMeta.speed[i] > 0
 
      if (isOuter) {
        // wait until gather is mostly done AND particle's own phase delay passes
        const gatherReady = Math.min(1, Math.max(0, (ringT - (stagger + 0.35)) / 0.25))
        const timeActive  = Math.max(0, t - fallMeta.phase[i])
        const fallDist    = (timeActive * fallMeta.speed[i] * 60) % MAX_FALL
 
        rpa[i * 3]     = gx
        rpa[i * 3 + 1] = gy - fallDist * gatherReady  // small downward drip
        rpa[i * 3 + 2] = gz
      } else {
        // inner particles: stay exactly at gathered position
        rpa[i * 3]     = gx
        rpa[i * 3 + 1] = gy
        rpa[i * 3 + 2] = gz
      }
    }
 
    ringGeo.attributes.position.needsUpdate = true
 
    // ── ring opacity: outer particles get twinkle, inner stay solid ──────────
    if (ringRef.current) {
      const baseOpacity   = Math.min(easeInOutCubic(ringT) * 0.8, 0.75)
      // gentle global shimmer just on the outer zone (still one material, so subtle)
      const twinkle       = 0.88 + Math.sin(t * 3.1) * 0.12
      ringRef.current.material.opacity = baseOpacity * twinkle
    }
 
    // ── band rings (unchanged) ────────────────────────────────────────────────
    bandRefs.current.forEach((mat, b) => {
      if (!mat) return
      const bd = 0.7 + b * 0.25
      const bt = Math.max(0, Math.min((ringT - bd) / (1 - bd), 1))
      mat.opacity =
        easeOutCubic(bt) *
        (0.08 - b * 0.015) *
        (0.8 + Math.sin(t * 0.8 + b) * 0.2)
    })
  })
 
  const bandRadii = useMemo(
    () => [0, 1, 2, 3].map(b => RING_INNER + (b / 3) * (RING_OUTER - RING_INNER) * 0.9),
    []
  )
 
  return (
    <group ref={ringGroupRef} rotation={[RING_TILT, 0, 0.1]}>
      <points ref={ringRef} geometry={ringGeo}>
        <pointsMaterial
          size={0.008}
          vertexColors
          transparent
          opacity={0}
          depthWrite={false}
          sizeAttenuation
        />
      </points>
      {bandRadii.map((r, b) => (
        <mesh key={b} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[r, 0.006 - b * 0.001, 4, 120]} />
          <meshBasicMaterial
            ref={el => { if (el) bandRefs.current[b] = el }}
            color="#60c8ff"
            transparent
            opacity={0}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  )
}
 

// ─── NodesTracker ─────────────────────────────────────────────────────────────
function NodesTracker({scrollRef,onPositionsUpdate,groupRotationRef}){
  const{camera,size}=useThree()
  const nodeWorldPos=useMemo(()=>NODES.map(n=>latLonToXYZ(n.lat,n.lon)),[])
  useFrame(()=>{
    const s=scrollRef.current
    const positions=nodeWorldPos.map((localPos,idx)=>{
      const r=groupRotationRef.current,rotY=r?.y??0,rotX=r?.x??0
      const cosY=Math.cos(rotY),sinY=Math.sin(rotY),cosX=Math.cos(rotX),sinX=Math.sin(rotX)
      const x=localPos.x*cosY+localPos.z*sinY,z=-localPos.x*sinY+localPos.z*cosY
      const y2=localPos.y*cosX-z*sinX,z2=localPos.y*sinX+z*cosX
      const worldPos=new THREE.Vector3(x,y2,z2)
      const proj=worldPos.clone().project(camera)
      const sx=(proj.x+1)/2*size.width,sy=(-proj.y+1)/2*size.height
      const camDir=new THREE.Vector3(0,0,1).applyQuaternion(camera.quaternion)
      const visible=worldPos.dot(camDir.negate().normalize())<0.1
      const fadeIn=easeOutCubic(norm(s,T_SPIN_START+NODES[idx].delay,T_ARC_FULL))*(1-norm(s,T_RING_START,T_RING_FULL))
      return{x:sx,y:sy,opacity:fadeIn*(visible?1:0),visible}
    })
    onPositionsUpdate(positions)
  })
  return null
}

// ─── ArcRotationSync ─────────────────────────────────────────────────────────
function ArcRotationSync({arcGroupRef,groupRotationRef}){
  useFrame(()=>{
    if(!arcGroupRef.current)return
    const r=groupRotationRef.current
    arcGroupRef.current.rotation.x=r?.x??0
    arcGroupRef.current.rotation.y=r?.y??0
  })
  return null
}

// ─── ParticleCloud ────────────────────────────────────────────────────────────
function ParticleCloud({scrollRef,groupRotationRef,onPhaseChange}){
  const pointsRef=useRef(),geoRef=useRef()
  const landRgb=useMemo(()=>hexToRgb01(LAND_COLOR),[])
  const oceanRgb=useMemo(()=>hexToRgb01(OCEAN_COLOR),[])
  const brightRgb=useMemo(()=>hexToRgb01(BRIGHT_DOT),[])
  const{fromPos,toPos,stagger,colors}=useMemo(()=>{
    const from=new Float32Array(PARTICLE_COUNT*3),to=new Float32Array(PARTICLE_COUNT*3)
    const stag=new Float32Array(PARTICLE_COUNT),cols=new Float32Array(PARTICLE_COUNT*3)
    for(let i=0;i<PARTICLE_COUNT;i++){
      const phi=Math.acos(1-2*(i/PARTICLE_COUNT)),theta=Math.PI*(1+Math.sqrt(5))*i
      const sx=Math.sin(phi)*Math.cos(theta),sy=Math.cos(phi),sz=Math.sin(phi)*Math.sin(theta)
      to[i*3]=sx;to[i*3+1]=sy;to[i*3+2]=sz
      const[gx,gy,gz]=galaxyDiskPosition(i);from[i*3]=gx;from[i*3+1]=gy;from[i*3+2]=gz
      stag[i]=Math.random()*0.45
      const[lat,lon]=toLonLat(sx,sy,sz),land=isLand(lat,lon)
      if(land){
        const ib=Math.random()<0.08,c=ib?brightRgb:landRgb,v=ib?1:0.65+Math.random()*0.35
        cols[i*3]=c.r*v;cols[i*3+1]=c.g*v;cols[i*3+2]=c.b*v
      }else{
        const v=0.06+Math.random()*0.08
        cols[i*3]=oceanRgb.r*v;cols[i*3+1]=oceanRgb.g*v+0.04;cols[i*3+2]=oceanRgb.b*v+0.12
      }
    }
    return{fromPos:from,toPos:to,stagger:stag,colors:cols}
  },[landRgb,oceanRgb,brightRgb])
  const emptyPos=useMemo(()=>new Float32Array(PARTICLE_COUNT*3),[])
  const nodePositions=useMemo(()=>NODES.map(n=>latLonToXYZ(n.lat,n.lon)),[])

  useEffect(()=>{
    if(!geoRef.current)return
    const arr=geoRef.current.attributes.position.array
    for(let i=0;i<fromPos.length;i++)arr[i]=fromPos[i]
    geoRef.current.attributes.position.needsUpdate=true
  },[fromPos])

  const phaseRef=useRef('FADE')

  useFrame(()=>{
    const pts=pointsRef.current,geo=geoRef.current;if(!pts||!geo)return
    const mat=pts.material,arr=geo.attributes.position.array
    const s=scrollRef.current

    // opacity
    mat.opacity=easeOutCubic(norm(s,T_FADE_START,T_FADE_END))

    // gather: morph galaxy → globe
    const gatherT=norm(s,T_GATHER_START,T_GATHER_END)
    if(gatherT>0){
      for(let i=0;i<PARTICLE_COUNT;i++){
        const tl=Math.max(0,Math.min((gatherT-stagger[i])/(1-stagger[i]),1)),t=easeInOutQuart(tl)
        arr[i*3]=fromPos[i*3]+(toPos[i*3]-fromPos[i*3])*t
        arr[i*3+1]=fromPos[i*3+1]+(toPos[i*3+1]-fromPos[i*3+1])*t
        arr[i*3+2]=fromPos[i*3+2]+(toPos[i*3+2]-fromPos[i*3+2])*t
      }
      geo.attributes.position.needsUpdate=true
    }

    // rotation — always accumulate so globe keeps spinning
    if(s>=T_SPIN_START){pts.rotation.y+=0.0025;pts.rotation.x+=0.00018}
    else if(s>=T_GATHER_START){pts.rotation.y+=0.0008;pts.rotation.x+=0.0001}
    if(groupRotationRef)groupRotationRef.current={x:pts.rotation.x,y:pts.rotation.y}

    // phase callback (avoid triggering on every frame)
    const newPhase=s>=T_SPIN_START?'SPIN':s>=T_GATHER_START?'GATHER':'FADE'
    if(newPhase!==phaseRef.current){phaseRef.current=newPhase;onPhaseChange?.(newPhase)}
  })

  return(
    <>
      <points ref={pointsRef}>
        <bufferGeometry ref={geoRef}>
          <bufferAttribute attach="attributes-position" count={PARTICLE_COUNT} array={emptyPos} itemSize={3}/>
          <bufferAttribute attach="attributes-color"    count={PARTICLE_COUNT} array={colors}   itemSize={3}/>
        </bufferGeometry>
        <pointsMaterial size={PARTICLE_SIZE} vertexColors transparent opacity={0} depthWrite={false} sizeAttenuation/>
      </points>
      {nodePositions.map((pos,idx)=>(
        <NodeDot key={NODES[idx].id} position={pos} scrollRef={scrollRef} nodeScrollDelay={NODES[idx].delay}/>
      ))}
    </>
  )
}

// ─── Scene ────────────────────────────────────────────────────────────────────
function Scene({scrollRef,onPhaseChange,onNodePositions}){
  const groupRotationRef=useRef({x:0,y:0}),arcGroupRef=useRef()
  return(
    <>
      <StarField/>
      <group>
        <Atmosphere scrollRef={scrollRef}/>
        <group ref={arcGroupRef}><GreatCircleArcs scrollRef={scrollRef}/></group>
        <ArcRotationSync arcGroupRef={arcGroupRef} groupRotationRef={groupRotationRef}/>
        <SaturnRing scrollRef={scrollRef}/>
        <ParticleCloud scrollRef={scrollRef} groupRotationRef={groupRotationRef} onPhaseChange={onPhaseChange}/>
        <NodesTracker scrollRef={scrollRef} onPositionsUpdate={onNodePositions} groupRotationRef={groupRotationRef}/>
      </group>
    </>
  )
}

// ─── Overlay UI ───────────────────────────────────────────────────────────────
function ScrollHint({visible}){
  return(
    <div style={{position:'absolute',bottom:60,left:'50%',transform:'translateX(-50%)',display:'flex',flexDirection:'column',alignItems:'center',gap:8,opacity:visible?1:0,transition:'opacity 0.8s ease',pointerEvents:'none'}}>
      <span style={{fontFamily:'"Courier New",monospace',fontSize:9,letterSpacing:5,color:'rgba(120,200,255,0.5)',textTransform:'uppercase'}}>Scroll to explore</span>
      <div style={{width:20,height:34,border:'1.5px solid rgba(96,200,255,0.35)',borderRadius:10,display:'flex',justifyContent:'center',padding:'4px 0'}}>
        <div style={{width:3,height:8,borderRadius:2,background:'rgba(96,200,255,0.7)',animation:'scrollDot 1.6s ease-in-out infinite'}}/>
      </div>
      <style>{`@keyframes scrollDot{0%,100%{transform:translateY(0);opacity:1}60%{transform:translateY(10px);opacity:0.2}}`}</style>
    </div>
  )
}
function ProgressBar({phase}){
  const stages=[{key:'FADE',label:'INIT'},{key:'GATHER',label:'ASSEMBLE'},{key:'SPIN',label:'EXPLORE'}]
  const idx=stages.findIndex(s=>s.key===phase)
  return(
    <div style={{position:'absolute',top:28,left:32,display:'flex',alignItems:'center',gap:16,pointerEvents:'none'}}>
      {stages.map((s,i)=>(
        <div key={s.key} style={{display:'flex',alignItems:'center',gap:8}}>
          <div style={{width:6,height:6,borderRadius:'50%',background:i<=idx?'#60c8ff':'rgba(96,200,255,0.2)',boxShadow:i===idx?'0 0 10px 3px rgba(96,200,255,0.8)':'none',transition:'all 0.6s ease'}}/>
          <span style={{fontFamily:'"Courier New",monospace',fontSize:9,letterSpacing:4,color:i<=idx?'rgba(96,200,255,0.8)':'rgba(96,200,255,0.2)',transition:'color 0.6s ease'}}>{s.label}</span>
          {i<stages.length-1&&<div style={{width:24,height:1,background:i<idx?'rgba(96,200,255,0.5)':'rgba(96,200,255,0.1)',transition:'background 0.6s ease'}}/>}
        </div>
      ))}
    </div>
  )
}
function Legend({visible}){
  const items=[
    {dot:'#60c8ff',glow:'rgba(96,200,255,0.7)', label:'CONTINENT'  },
    {dot:'#ffffff',glow:'rgba(255,255,255,0.8)',label:'CITY LIGHTS'},
    {dot:'#0a1a3a',glow:'rgba(30,80,180,0.4)',  label:'OCEAN'      },
    {dot:'#ff6060',glow:'rgba(255,96,96,0.5)',  label:'ARC ROUTE'  },
    {dot:'#80d8ff',glow:'rgba(128,216,255,0.6)',label:'SATURN RING'},
  ]
  return(
    <div style={{position:'absolute',top:28,right:28,display:'flex',flexDirection:'column',gap:10,opacity:visible?1:0,transition:'opacity 1.8s ease',pointerEvents:'none'}}>
      {items.map(({dot,glow,label})=>(
        <div key={label} style={{display:'flex',alignItems:'center',gap:9}}>
          <div style={{width:8,height:8,borderRadius:'50%',background:dot,boxShadow:`0 0 8px 3px ${glow}`,flexShrink:0}}/>
          <span style={{fontFamily:'"Courier New",monospace',fontSize:9,letterSpacing:4,color:'rgba(140,200,255,0.6)'}}>{label}</span>
        </div>
      ))}
    </div>
  )
}
function NodeTooltip({node,screenPos}){
  if(!screenPos)return null
  const{x,y,opacity}=screenPos,isLeft=node.side==='left',ll=80,lo=isLeft?-(ll+148):ll+8
  return(
    <div style={{position:'absolute',left:x,top:y,opacity,transition:'opacity 0.3s ease',pointerEvents:'none',transform:'translate(-50%,-50%)'}}>
      <svg style={{position:'absolute',top:'50%',left:isLeft?-ll:0,transform:'translateY(-50%)',overflow:'visible',width:ll,height:2,pointerEvents:'none'}} viewBox={`0 0 ${ll} 2`} preserveAspectRatio="none">
        <line x1={isLeft?ll:0} y1="1" x2={isLeft?0:ll} y2="1" stroke="rgba(96,200,255,0.6)" strokeWidth="1" strokeDasharray="3 2"/>
      </svg>
      <div style={{position:'absolute',width:6,height:6,borderRadius:'50%',background:'#ffffff',boxShadow:'0 0 8px 3px rgba(96,200,255,0.8)',top:'50%',left:'50%',transform:'translate(-50%,-50%)'}}/>
      <div style={{position:'absolute',left:lo,top:'50%',transform:'translateY(-50%)',background:'rgba(8,20,48,0.85)',border:'1px solid rgba(96,200,255,0.35)',borderRadius:8,padding:'8px 14px',display:'flex',alignItems:'center',gap:8,backdropFilter:'blur(12px)',boxShadow:'0 0 20px rgba(30,100,255,0.2)',whiteSpace:'nowrap',width:140}}>
        <span style={{fontSize:14,color:'rgba(160,210,255,0.9)',flexShrink:0}}>{node.icon}</span>
        <span style={{fontFamily:'"Segoe UI",system-ui,sans-serif',fontSize:13,fontWeight:600,color:'#e8f4ff',letterSpacing:0.3}}>{node.label}</span>
      </div>
    </div>
  )
}

// ─── Root Export ──────────────────────────────────────────────────────────────
export default function ParticleEarth({width='100%',height='100vh'}){
  const [phase,setPhase]           = useState('FADE')
  const [nodePositions,setNodePositions] = useState(NODES.map(()=>null))
  const handleNodePositions = useCallback(p=>setNodePositions([...p]),[])

  // scrollRef.current = smoothed 0-1 value read each frame by 3-D components
  const scrollRef    = useRef(0)
  const rawScrollRef = useRef(0)   // raw target before lerp damping
  const wrapperRef   = useRef()

  // ── Event listeners on wrapper div ────────────────────────────────────────
  useEffect(()=>{
    const el=wrapperRef.current;if(!el)return

    const onWheel=e=>{
      e.preventDefault()
      // deltaMode 0 = pixels, 1 = lines, 2 = pages
      const multiplier = e.deltaMode===1 ? 40 : e.deltaMode===2 ? 400 : 1
      const delta=(e.deltaY*multiplier)/2000   // tune /2000 for speed
      rawScrollRef.current=Math.max(0,Math.min(1,rawScrollRef.current+delta))
    }

    let touchY=0
    const onTouchStart=e=>{touchY=e.touches[0].clientY}
    const onTouchMove=e=>{
      e.preventDefault()
      const dy=(touchY-e.touches[0].clientY)/window.innerHeight
      rawScrollRef.current=Math.max(0,Math.min(1,rawScrollRef.current+dy))
      touchY=e.touches[0].clientY
    }

    el.addEventListener('wheel',      onWheel,     {passive:false})
    el.addEventListener('touchstart',  onTouchStart,{passive:true })
    el.addEventListener('touchmove',   onTouchMove, {passive:false})
    return()=>{
      el.removeEventListener('wheel',     onWheel)
      el.removeEventListener('touchstart',onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
    }
  },[])

  // ── Damping rAF loop — smooths rawScrollRef → scrollRef ──────────────────
  useEffect(()=>{
    let id
    const loop=()=>{
      scrollRef.current+=(rawScrollRef.current-scrollRef.current)*0.07
      id=requestAnimationFrame(loop)
    }
    id=requestAnimationFrame(loop)
    return()=>cancelAnimationFrame(id)
  },[])

  return(
    <div
      ref={wrapperRef}
      style={{
        position:'relative', width, height,
        background:'radial-gradient(ellipse at 50% 50%,#050d1f 0%,#000408 100%)',
        overflow:'hidden',
        touchAction:'none',   // prevents browser scroll on touch so our handler fires
      }}
    >
      <Canvas
        camera={{position:[0,0,3.2],fov:52}}
        gl={{antialias:true,toneMapping:THREE.NoToneMapping}}
        style={{width:'100%',height:'100%'}}
      >
        <color attach="background" args={['#00040a']}/>
        <Scene scrollRef={scrollRef} onPhaseChange={setPhase} onNodePositions={handleNodePositions}/>
      </Canvas>

      {phase==='SPIN'&&NODES.map((node,idx)=>(
        <NodeTooltip key={node.id} node={node} screenPos={nodePositions[idx]}/>
      ))}
      <ProgressBar phase={phase}/>
      <Legend visible={phase==='SPIN'}/>
      <ScrollHint visible={phase==='FADE'}/>
    </div>
  )
}