/* Movement, loaded after the first scores are on screen so it never slows them down. Every animation answers something that happened: a tap, a new day, a score.
   Built on GSAP (gsap.com). Follows its performance advice: only transforms and opacity, only what is on screen, and nothing at all for people who ask for less motion. */
import gsap from 'gsap';
const still=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
const seen=(els,max)=>{const o=[];for(const e of els){const r=e.getBoundingClientRect();if(r.bottom>0&&r.top<innerHeight)o.push(e);if(o.length==max)break}return o};
/* Number plates swing down onto the board */
export function hang(root){if(still())return;const E=seen(root.querySelectorAll('.pt'),48);if(E.length)gsap.fromTo(E,{rotationX:-92,transformPerspective:420,transformOrigin:'50% 0%'},{rotationX:0,duration:.5,ease:'back.out(1.7)',stagger:{amount:Math.min(.35,E.length*.03)},clearProps:'transform,transformOrigin'})}
/* A score changed: the old plate drops off and the new one swings in */
export function change(root){if(still())return;for(const e of seen(root.querySelectorAll('.pt[data-was]'),12)){const r=e.getBoundingClientRect(),c=getComputedStyle(e),old=e.cloneNode(true);old.textContent=e.dataset.was;e.removeAttribute('data-was');Object.assign(old.style,{position:'fixed',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',margin:0,zIndex:8,background:c.backgroundColor,color:c.color});old.setAttribute('aria-hidden','true');document.body.append(old);
 gsap.to(old,{y:90,rotation:gsap.utils.random(-28,28),autoAlpha:0,duration:.75,ease:'power2.in',onComplete:()=>old.remove()});gsap.fromTo(e,{rotationX:-92,transformPerspective:420,transformOrigin:'50% 0%'},{rotationX:0,duration:.7,delay:.18,ease:'back.out(2.2)',clearProps:'transform,transformOrigin'})}}
/* The yellow bar under the open tab */
export function slide(el,from,to){gsap.killTweensOf(el);if(still())return gsap.set(el,{x:to[0],scaleX:to[1]});gsap.fromTo(el,{x:from[0],scaleX:from[1]},{x:to[0],scaleX:to[1],duration:.38,ease:'power3.out'})}
/* Comparison bars fill when a tab is opened */
export function bars(root){if(still())return;const B=seen(root.querySelectorAll('.bar'),24);if(B.length)gsap.fromTo(B,{scaleX:.02},{scaleX:1,duration:.55,ease:'power3.out',stagger:.025,clearProps:'transform'})}
/* Placing a bet: the stub tears off the ticket */
export function tear(slip){if(still()||!slip)return;const r=slip.getBoundingClientRect(),t=slip.cloneNode(true);t.setAttribute('aria-hidden','true');t.inert=true;for(const e of t.querySelectorAll('[id]'))e.removeAttribute('id');Object.assign(t.style,{position:'fixed',left:r.left+'px',top:r.top+'px',width:r.width+'px',bottom:'auto',margin:0,zIndex:8});document.body.append(t);
 const s=t.querySelector('.stub');gsap.timeline({onComplete:()=>t.remove()}).to(s,{rotation:5,y:6,transformOrigin:'0% 0%',duration:.22,ease:'power2.out'}).to(s,{y:innerHeight-r.top,x:-30,rotation:24,duration:.6,ease:'power2.in'}).to(t.querySelector('.tk'),{y:-40,autoAlpha:0,duration:.35,ease:'power2.in'},'-=.3')}
export function pop(b){if(!still())gsap.fromTo(b,{scale:.5,rotation:-40},{scale:1,rotation:0,duration:.5,ease:'back.out(3)',clearProps:'transform'})}
export function bug(el){if(!still())gsap.fromTo(el,{yPercent:-60,autoAlpha:0},{yPercent:0,autoAlpha:1,duration:.28,ease:'power2.out',clearProps:'all'})}
/* A number that runs from what it was to what it is */
export function count(el,a,b,fmt){if(!el||a==b)return;if(still())return;const o={v:a};el.textContent=fmt(a);gsap.to(o,{v:b,duration:.9,ease:'power2.inOut',onUpdate:()=>{el.textContent=fmt(Math.round(o.v*10)/10)},onComplete:()=>{el.textContent=fmt(b)}})}
