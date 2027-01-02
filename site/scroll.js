/* Smooth mouse-wheel scrolling on computers (lenis.dev). Phones and tablets keep their own scrolling, so they never download this. */
import Lenis from 'lenis';
const L=new Lenis({autoRaf:true,lerp:.14,prevent:n=>n.tagName=='SELECT'});
export const to=(y,now)=>L.scrollTo(y,{immediate:!!now,force:true,duration:.6});
