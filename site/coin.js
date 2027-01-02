/* The Jozzy Buck: a struck gold coin in real 3D, made with three.js (threejs.org). Drag to turn it, tap to flip it.
   It draws only while it moves, so it costs nothing at rest. */
import{WebGLRenderer,Scene,PerspectiveCamera,Group,Mesh,CylinderGeometry,CircleGeometry,TorusGeometry,PlaneGeometry,MeshStandardMaterial,MeshBasicMaterial,CanvasTexture,RepeatWrapping,SRGBColorSpace,ACESFilmicToneMapping,PMREMGenerator,DirectionalLight,Color,DoubleSide}from'three';
const still=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
const r=new WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});r.outputColorSpace=SRGBColorSpace;r.toneMapping=ACESFilmicToneMapping;r.toneMappingExposure=1.3;r.setPixelRatio(Math.min(devicePixelRatio||1,2));
const scene=new Scene,cam=new PerspectiveCamera(24,1,.1,30);cam.position.z=6.1;
/* Gold shows only what is around it, so it gets a small room: a warm ceiling light, a tall side window, a thin strip behind, a dark floor */
{const room=new Scene;room.background=new Color('#8a7350');const box=(w,h,x,y,z,c,k)=>{const m=new Mesh(new PlaneGeometry(w,h),new MeshBasicMaterial({color:new Color(c).multiplyScalar(k),side:DoubleSide}));m.position.set(x,y,z);m.lookAt(0,0,0);room.add(m)};
box(7,4,0,6,2,'#fff1d2',5);box(2.2,8,-6,1,3,'#ffffff',4.5);box(1,8,6,0,-1,'#ffd9a0',5);box(8,1.2,0,-1,7,'#ffffff',1.6);box(12,12,0,-7,0,'#4a3413',1);const g=new PMREMGenerator(r);scene.environment=g.fromScene(room,.035).texture;g.dispose()}
const key=new DirectionalLight('#fff4de',2.4);key.position.set(-2,3,5);scene.add(key);
/* The struck design is drawn as a height map: light stands out, dark sinks in */
const S=640,face=draw=>{const c=document.createElement('canvas');c.width=c.height=S;const x=c.getContext('2d');x.fillStyle='#777';x.fillRect(0,0,S,S);x.translate(S/2,S/2);x.textAlign='center';x.textBaseline='middle';x.fillStyle=x.strokeStyle='#fff';
const ring=(t,rad,size,low)=>{x.font=`800 ${size}px Board`;const a=[...t],w=a.map(q=>x.measureText(q).width+size*.14),L=w.reduce((p,q)=>p+q,0);let g=-L/rad/2;a.forEach((q,i)=>{const h=w[i]/rad;x.save();x.rotate(low?-(g+h/2):g+h/2);x.translate(0,low?rad:-rad);x.fillText(q,0,0);x.restore();g+=h})};
x.lineWidth=5;x.beginPath();x.arc(0,0,S*.335,0,7);x.stroke();draw(x,ring);const t=new CanvasTexture(c);t.anisotropy=8;/* the field is a little darker than the raised design, so it reads when small */const k=document.createElement('canvas');k.width=k.height=S;const y=k.getContext('2d');y.fillStyle='#c98a1e';y.fillRect(0,0,S,S);y.globalCompositeOperation='lighten';y.filter='none';const im=x.getImageData(0,0,S,S),o=y.getImageData(0,0,S,S);for(let i=0;i<im.data.length;i+=4){const v=Math.max(0,(im.data[i]-119)/136);o.data[i]+=(255-o.data[i])*v;o.data[i+1]+=(222-o.data[i+1])*v;o.data[i+2]+=(128-o.data[i+2])*v}y.putImageData(o,0,0);const q=new CanvasTexture(k);q.colorSpace=SRGBColorSpace;q.anisotropy=8;return[t,q]};
const heads=face((x,ring)=>{ring('JOZZY BUCKS',S*.392,62);ring('50 A WEEK',S*.392,46,1);x.font='900 300px Board';x.fillText('JB',0,16)});
const tails=face((x,ring)=>{ring('MATCHDAY',S*.392,62);ring('EST 2026',S*.392,46,1);x.lineWidth=7;x.strokeRect(-122,-150,244,300);x.beginPath();x.moveTo(-122,0);x.lineTo(122,0);x.stroke();x.beginPath();x.arc(0,0,46,0,7);x.stroke();x.beginPath();x.arc(0,0,8,0,7);x.fill();for(const s of[-1,1]){x.strokeRect(-62,s>0?104:-150,124,46);x.strokeRect(-28,s>0?132:-150,56,18)}});
const ridge=(()=>{const c=document.createElement('canvas');c.width=8;c.height=4;const x=c.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,8,4);x.fillStyle='#fff';x.fillRect(2,0,4,4);const t=new CanvasTexture(c);t.wrapS=t.wrapT=RepeatWrapping;t.repeat.set(110,1);return t})();
const gold=o=>new MeshStandardMaterial({color:'#ffc94d',metalness:1,roughness:.34,...o}),coin=new Group,T=.085;
const edge=new Mesh(new CylinderGeometry(1,1,T*2,128,1,true),gold({bumpMap:ridge,bumpScale:3,roughness:.36}));edge.rotation.x=Math.PI/2;coin.add(edge);
for(const[s,m]of[[1,heads],[-1,tails]]){const f=new Mesh(new CircleGeometry(.93,128),gold({color:'#ffffff',map:m[1],bumpMap:m[0],bumpScale:5}));f.position.z=s*(T-.012);if(s<0)f.rotation.set(Math.PI,0,0);coin.add(f);const rim=new Mesh(new TorusGeometry(.955,.046,20,128),gold({roughness:.24}));rim.position.z=s*(T-.02);coin.add(rim)}
scene.add(coin);
/* Rest pose: a slight turn so the edge and the relief can be seen */
const RX=.14,RY=-.38;let rx=RX,ry=RY,vy=0,tx=RX,ty=RY,hop=0,side=1,host=null,on=0,last=0,fl=null,drag=null,moved=0,seen=true;
const draw=()=>{coin.rotation.set(rx,ry,0);coin.position.y=hop;r.render(scene,cam)};
function frame(t){on=0;const dt=Math.min(.05,(t-last)/1000||.016);last=t;let busy=false;
if(fl){const p=Math.min(1,(t-fl.t)/fl.d),e=p<1?1-Math.pow(1-p,2.2):1;rx=fl.x+(fl.to-fl.x)*e;hop=Math.sin(Math.PI*p)*.34;cam.position.z=6.1+Math.sin(Math.PI*p)*1.5;ry=fl.y+(RY-fl.y)*e;if(p<1)busy=true;else{const d=fl.done;fl=null;rx=side?RX:RX+Math.PI;tx=rx;ty=ry=RY;vy=0;cam.position.z=6.1;d()}}
else if(drag)busy=true;else{ry+=vy*dt;vy*=Math.exp(-dt*2.6);if(Math.abs(vy)<1.2){const k=1-Math.exp(-dt*5),turn=Math.round((ry-ty)/(2*Math.PI))*2*Math.PI+ty;ry+=(turn-ry)*k;vy*=Math.exp(-dt*5);if(Math.abs(turn-ry)>.002)busy=true;else ry=ty}else busy=true}
draw();if(busy&&seen&&!document.hidden)wake()}
function wake(){if(!on){on=requestAnimationFrame(frame)}}
const io=new IntersectionObserver(e=>{seen=e.at(-1).isIntersecting;if(seen){last=performance.now();wake()}});
const el=r.domElement;el.setAttribute('aria-hidden','true');el.addEventListener('webglcontextlost',e=>{e.preventDefault();host?.classList.remove('on');el.remove();host=null});
el.addEventListener('pointerdown',e=>{drag={x:e.clientX,t:e.timeStamp};moved=0;vy=0;el.setPointerCapture(e.pointerId);last=performance.now();wake()});
el.addEventListener('pointermove',e=>{if(!drag)return;const d=(e.clientX-drag.x)*.016*(side?1:-1),dt=Math.max(1,e.timeStamp-drag.t)/1000;ry+=d;vy=vy*.6+d/dt*.4;moved+=Math.abs(e.clientX-drag.x);drag={x:e.clientX,t:e.timeStamp}});
for(const k of['pointerup','pointercancel'])el.addEventListener(k,()=>{drag=null;vy=Math.max(-22,Math.min(22,vy))});
export const dragged=()=>moved>8;
export function attach(h){if(host==h)return;host=h;h.append(el);io.disconnect();io.observe(h);const s=h.clientWidth;r.setSize(s,s,false);h.classList.add('on');draw()}
/* Lands heads up (1) or tails up (0) */
export function flip(s=1){if(still()){side=s;rx=s?RX:RX+Math.PI;ry=RY;draw();return Promise.resolve()}if(fl)return Promise.resolve();const base=Math.floor(rx/(2*Math.PI))*2*Math.PI,to=base+2*Math.PI*4+(s?RX:RX+Math.PI);side=s;return new Promise(done=>{fl={t:performance.now(),d:1150,x:rx,y:ry,to,done:()=>{rx%=2*Math.PI;done()}};last=performance.now();wake()})}
