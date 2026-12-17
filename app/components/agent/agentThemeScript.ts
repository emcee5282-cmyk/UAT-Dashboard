// Inline, runs before the agent app paints. Same logic as the design's
// head script ('system' = the old "Auto" setting), plus theme-color and
// the saved language on <html lang>.
export const AGENT_THEME_SCRIPT = `(function(){var m='light';try{m=localStorage.getItem('theme')||'light'}catch(e){}
var d=m==='dark'||(m==='system'&&window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches);
document.documentElement.setAttribute('data-theme',d?'dark':'light');
var t=document.querySelector('meta[name="theme-color"]');if(t)t.setAttribute('content',d?'#0E1015':'#FFFFFF');
try{var l=localStorage.getItem('lang');if(l==='bn'||l==='en')document.documentElement.lang=l}catch(e){}})();`;
