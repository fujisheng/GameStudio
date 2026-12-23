export const EMBED_SCROLL_MSG_METRICS = "gs-embed-metrics";
export const EMBED_SCROLL_MSG_SCROLL_TO = "gs-embed-scroll-to";
export const EMBED_SCROLL_MSG_WHEEL = "gs-embed-wheel";

const CHANNEL_SAFE_RE = /[^a-zA-Z0-9_-]/g;

export function sanitizeEmbedScrollChannel(raw: string): string {
  const cleaned = raw.replace(CHANNEL_SAFE_RE, "").slice(0, 64);
  return cleaned || "gs_embed";
}

export function buildEmbedScrollBridgeSnippet(channelId: string): string {
  const safeChannel = sanitizeEmbedScrollChannel(channelId);
  return `<style data-gs-embed-scroll-style>
html,body{scrollbar-width:none;-ms-overflow-style:none;overscroll-behavior:auto;}
html::-webkit-scrollbar,body::-webkit-scrollbar{display:none;width:0;height:0;}
</style>
<script data-gs-embed-scroll-bridge>
(function(){
  var CHANNEL=${JSON.stringify(safeChannel)};
  var rafId=0;
  function sendMetrics(){
    rafId=0;
    try{
      var doc=document.documentElement||{};
      var body=document.body||{};
      var scrollTop=window.scrollY||doc.scrollTop||body.scrollTop||0;
      var scrollLeft=window.scrollX||doc.scrollLeft||body.scrollLeft||0;
      var scrollHeight=Math.max(doc.scrollHeight||0,body.scrollHeight||0);
      var scrollWidth=Math.max(doc.scrollWidth||0,body.scrollWidth||0);
      var clientHeight=doc.clientHeight||window.innerHeight||0;
      var clientWidth=doc.clientWidth||window.innerWidth||0;
      window.parent.postMessage({
        type:"${EMBED_SCROLL_MSG_METRICS}",
        channel:CHANNEL,
        scrollTop:scrollTop,
        scrollHeight:scrollHeight,
        clientHeight:clientHeight,
        scrollLeft:scrollLeft,
        scrollWidth:scrollWidth,
        clientWidth:clientWidth
      },"*");
    }catch(_){}
  }
  function schedule(){
    if(!rafId){rafId=window.requestAnimationFrame(sendMetrics);}
  }
  window.addEventListener("load",schedule,{passive:true});
  window.addEventListener("resize",schedule,{passive:true});
  window.addEventListener("scroll",schedule,{passive:true});
  window.addEventListener("wheel",function(e){
    if(e.ctrlKey||e.metaKey)return;
    e.preventDefault();
    try{
      window.parent.postMessage({
        type:"${EMBED_SCROLL_MSG_WHEEL}",
        channel:CHANNEL,
        deltaX:e.deltaX||0,
        deltaY:e.deltaY||0,
        deltaMode:e.deltaMode||0
      },"*");
    }catch(_){}
  },{passive:false});
  window.addEventListener("message",function(e){
    var d=e&&e.data;
    if(!d||d.channel!==CHANNEL||d.type!=="${EMBED_SCROLL_MSG_SCROLL_TO}")return;
    var left=typeof d.left==="number"&&isFinite(d.left)?d.left:window.scrollX||0;
    var top=typeof d.top==="number"&&isFinite(d.top)?d.top:window.scrollY||0;
    window.scrollTo({left:left,top:top,behavior:"instant"});
    schedule();
  });
  if(typeof ResizeObserver!=="undefined"){
    var ro=new ResizeObserver(schedule);
    if(document.documentElement)ro.observe(document.documentElement);
    document.addEventListener("DOMContentLoaded",function(){
      if(document.body)ro.observe(document.body);
      schedule();
    },{once:true});
  }
  if(typeof MutationObserver!=="undefined"){
    var mo=new MutationObserver(schedule);
    mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true});
  }
  schedule();
  setTimeout(sendMetrics,180);
  setTimeout(sendMetrics,600);
})();
</script>`;
}

export function injectEmbedScrollBridgeHtml(html: string, channelId: string): string {
  const snippet = buildEmbedScrollBridgeSnippet(channelId);
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${snippet}</body>`);
  }
  return `${html}${snippet}`;
}

/**
 * 仅对同源或 /sandbox/ 路由安全附加 opt-in 滚动桥参数，外部 URL 保持原样。
 */
export function appendEmbedScrollParams(url: string, channelId: string): string {
  const trimmed = url.trim();
  if (!trimmed) return trimmed;
  const safeChannel = sanitizeEmbedScrollChannel(channelId);
  const isRelative = trimmed.startsWith("/") && !trimmed.startsWith("//");
  let isSameOrigin = false;
  if (!isRelative && typeof window !== "undefined") {
    try {
      const parsed = new URL(trimmed, window.location.origin);
      isSameOrigin =
        parsed.origin === window.location.origin ||
        parsed.pathname.startsWith("/sandbox/");
    } catch {
      return trimmed;
    }
  }
  if (!isRelative && !isSameOrigin) {
    return trimmed;
  }
  const sep = trimmed.includes("?") ? "&" : "?";
  return `${trimmed}${sep}gsEmbedScroll=1&gsEmbedChannel=${encodeURIComponent(safeChannel)}`;
}
