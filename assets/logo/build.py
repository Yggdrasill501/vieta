import math
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen
OUT=__import__("os").path.dirname(__import__("os").path.abspath(__file__))+"/"
RED="#E10600"; INK="#111111"; LIGHT="#F2F0EB"
def curls(cx, cy, rx, ry, a0, a1, n, rbase):
    out=[]
    for i in range(n):
        t=math.radians(a0+(a1-a0)*i/(n-1))
        r=rbase*(1+0.15*math.sin(i*2.3))
        out.append((cx+rx*math.cos(t), cy+ry*math.sin(t), r))
    return out
hc=curls(280,250,104,120,212,412,13,23)+[(352,362,18)]
F=lambda v: f"{v:.1f}".rstrip("0").rstrip(".")
face=("M200 168C188 190 182 214 180 240L146 304C143 309 146 314 154 315L167 317"
 "C165 324 160 330 159 334C158 338 162 340 167 341C162 344 159 350 162 355C165 359 172 358 173 364"
 "C172 370 163 378 164 388C166 398 176 403 192 403C208 404 226 404 242 404L346 404L346 374L330 200Z")
curl_circles="".join(f'<circle cx="{F(x)}" cy="{F(y)}" r="{F(r)}"/>' for x,y,r in hc)
def spiral(x,y,r):
    r1=r*0.5
    return f'<path d="M{F(x-r1)} {F(y)}A{F(r1)} {F(r1)} 0 1 1 {F(x)} {F(y+r1)}"/>'
curl_lines="".join(spiral(x,y,r) for x,y,r in hc)
ear='<path d="M282 272C292 258 316 262 316 286C316 304 306 316 294 320C286 322 282 314 284 306"/>'
HEAD_T="translate(28 -28) scale(0.83)"
torso=("M224 300C222 326 218 342 208 352C180 356 140 362 118 384C104 398 100 418 106 432"
 "C150 444 200 456 232 462L298 462C340 455 388 442 420 430C428 410 422 386 402 372"
 "C372 362 350 350 340 334C330 318 324 300 320 278Z")
drape='<path d="M118 386C160 400 200 420 236 460"/>'
socle='<path d="M236 462H294L286 476H244Z"/><rect x="214" y="478" width="102" height="18" rx="2"/>'
BAR="92,166.2 430,130.7 420,173.8 82,209.3"   # tilt 6 deg, ends cut parallel
def emblem(ink, mid):
    """Bust + bar in a 512 user space (shifted up 18 to centre vertically)."""
    return f'''<defs>
  <mask id="{mid}" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
   <rect width="512" height="512" fill="#fff"/>
   <g fill="none" stroke="#000" stroke-linecap="round">
    <g transform="{HEAD_T}" stroke-width="5">{curl_lines}{ear}</g>
    <g stroke-width="4.5">{drape}</g>
   </g>
  </mask>
 </defs>
 <g transform="translate(0 -18)">
  <g fill="{ink}" mask="url(#{mid})">
   <g transform="{HEAD_T}"><path d="{face}"/><ellipse cx="282" cy="250" rx="98" ry="116"/>{curl_circles}</g>
   <path d="{torso}"/>{socle}
  </g>
  <polygon fill="{RED}" points="{BAR}"/>
 </g>'''
HDR='<svg xmlns="http://www.w3.org/2000/svg"'
def logo(ink, name, title):
    s=f'''{HDR} viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="{title}">
 <title>{title}</title>
 {emblem(ink,"vieta-carve")}
</svg>
'''
    open(OUT+name,"w").write(s)
logo(INK,"logo.svg","Vieta")
logo(LIGHT,"logo-dark.svg","Vieta")
# mark: bar alone, chunkier proportion for small sizes, same tilt and end-cut angle
k=math.tan(math.radians(6)); h=20; cut=h*10/42
def y(x,off): return 32-(x-32)*k+off
pts=[(8,y(8,-h/2)),(60,y(60,-h/2)),(60-cut,y(60-cut,h/2)),(8-cut,y(8-cut,h/2))]
cx=sum(p[0] for p in pts)/4; dx=32-cx
pts=[(px+dx,py) for px,py in pts]
open(OUT+"mark.svg","w").write(f'''{HDR} viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="Vieta">
 <title>Vieta</title>
 <polygon fill="{RED}" points="{" ".join(f"{F(px)},{F(py)}" for px,py in pts)}"/>
</svg>
''')
# wordmark: emblem + "vieta" in Poppins Bold, converted to paths
font=TTFont("/usr/share/fonts/truetype/google-fonts/Poppins-Bold.ttf")
gs=font.getGlyphSet(); cmap=font.getBestCmap(); upm=font["head"].unitsPerEm
def text_path(txt, size, x0, base, track=0):
    sc=size/upm; pen=SVGPathPen(gs); x=x0; bp=BoundsPen(gs)
    for ch in txt:
        g=cmap[ord(ch)]
        tp=TransformPen(pen,(sc,0,0,-sc,x,base)); gs[g].draw(tp)
        gs[g].draw(TransformPen(bp,(sc,0,0,-sc,x,base)))
        x+=gs[g].width*sc+track
    return pen.getCommands(), bp.bounds
GLITCH_PAD=12
def bar_points(x0, cy, length, h, tilt=6):
    """The bar: tilted `tilt` degrees, both ends cut parallel (same proportions as the mark)."""
    k=math.tan(math.radians(tilt)); cut=h*10/42
    yy=lambda x,off: cy-(x-(x0+length/2))*k+off
    return [(x0+cut,yy(x0+cut,-h/2)),(x0+length+cut,yy(x0+length+cut,-h/2)),(x0+length,yy(x0+length,h/2)),(x0,yy(x0,h/2))]
def wordmark(ink, name):
    # Bar (the mark) to the left of "vieta"; the bust stays in logo*.svg for later use.
    d,b=text_path("vieta",200,0,0,-4)
    th=b[3]-b[1]; H=round(th*1.5)
    base=H/2-(b[1]+b[3])/2
    xh=gs[cmap[ord("x")]]; xb=BoundsPen(gs); xh.draw(TransformPen(xb,(200/upm,0,0,-200/upm,0,base)))
    cy=(xb.bounds[1]+xb.bounds[3])/2          # bar centred on the x-height
    h=(xb.bounds[3]-xb.bounds[1])*0.42; length=h*3.4
    pts=bar_points(8,cy,length,h)
    xmax=max(x for x,_ in pts); gap=h*0.75
    tx=xmax+gap-b[0]
    d,tb=text_path("vieta",200,tx,base,-4)
    W=xmax+gap+(b[2]-b[0])+8+GLITCH_PAD
    # Vaporwave glitch, kept subtle: a red ghost offset behind the letters (chromatic split)
    # and two thin horizontal slices of the letters shifted sideways. Slices overlap the rest by
    # 0.8 units so no anti-aliasing seam shows.
    top,bot=tb[1],tb[3]; th=bot-top
    bands=[(top+th*0.46,th*0.05,7),(top+th*0.74,th*0.03,-5)]   # (y, height, x-shift)
    outside=f'<path clip-rule="evenodd" d="M0 0H{F(W)}V{H}H0Z' + "".join(
        f'M0 {F(y)}H{F(W)}V{F(y+h)}H0Z' for y,h,_ in bands) + '"/>'
    slices="".join(
        f'<g clip-path="url(#{name[:-4]}-band{i})"><path transform="translate({dx} 0)" fill="{ink}" d="{d}"/></g>'
        for i,(_,_,dx) in enumerate(bands))
    defs="".join(f'<clipPath id="{name[:-4]}-band{i}"><rect x="0" y="{F(y-0.8)}" width="{F(W)}" height="{F(h+1.6)}"/></clipPath>'
        for i,(y,h,_) in enumerate(bands))
    s=f'''{HDR} viewBox="0 0 {F(W)} {H}" width="{round(W)}" height="{H}" role="img" aria-label="Vieta">
 <title>Vieta</title>
 <defs><clipPath id="{name[:-4]}-rest">{outside}</clipPath>{defs}</defs>
 <polygon fill="{RED}" points="{" ".join(f"{F(px)},{F(py)}" for px,py in pts)}"/>
 <path transform="translate(-4.5 1.5)" fill="{RED}" d="{d}"/>
 <g clip-path="url(#{name[:-4]}-rest)"><path fill="{ink}" d="{d}"/></g>
 {slices}
</svg>
'''
    open(OUT+name,"w").write(s)
wordmark(INK,"wordmark.svg")
wordmark(LIGHT,"wordmark-dark.svg")
