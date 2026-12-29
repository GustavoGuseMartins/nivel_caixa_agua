# Haste fixa (v11). X = da beirada externa para o centro da caixa d'agua; Z = 0 no topo da borda. mm
import cadquery as cq, math, os
from shapely.geometry import LineString
def box(x0,x1,y0,y1,z0,z1): return cq.Workplane().box(x1-x0,y1-y0,z1-z0,centered=False).translate((x0,y0,z0))
def cyl(x,y,z0,z1,r): return cq.Workplane().circle(r).extrude(z1-z0).translate((x,y,z0))
def cx(y,z,x0,x1,r): return cq.Workplane('YZ').circle(r).extrude(x1-x0).translate((x0,y,z))
def ext(pts,w): return cq.Workplane('XZ').polyline(pts).close().extrude(w).translate((0,w/2,0))
W=34.0; T=4.0          # largura; espessura da lingua e da perna
FONTE=os.environ.get('FONTE','/usr/share/fonts/opentype/inter/Inter-Bold.otf')   # texto '12 V'; sem o arquivo, usa a fonte padrao
if not os.path.exists(FONTE): FONTE=None
XB=146                 # face que recebe a caixa
LB=float(os.environ.get('BORDA','32'))   # largura da borda: de fora ate a parede interna, 12 mm abaixo do topo
INC=.2                 # inclinacao media da parede (fichas: 0,11 a 0,27)
PAD=2.0                # espessura da borracha do pe
wall=lambda z:LB+max(0,(-z-12))*INC
SCR4=[(y,z) for y in(-10,10) for z in(-3.2,-15.2)]
CH=1.6; CW=3.2         # canal fechado para 2 fios PTFE 24 AWG (1,2 mm)
def path():
    r=3.2;c=(-2+r,2-r);arc=[(c[0]+r*math.cos(math.radians(t)),c[1]+r*math.sin(math.radians(t))) for t in range(180,89,-6)]
    return [(-2,-49)]+arc+[(LB+6,2),(LB+28,1),(106,-1.2),(XB-4,-2.5),(XB+1,-2.5)]
def bracket(simple=False):
    f0=(wall(-60)+PAD,-60);f1=(wall(-26)+PAD,-26)
    p=ext([(-T,T),(LB+12,T),(LB+38,3),(XB,3),(XB,-19.5),(XB-7,-19.5),(f0[0]+6,-60),f0,f1,(LB+2.5,-10),(LB+1,-4),(LB+1,0),(0,0),(0,-46),(-T,-46)],W)
    B=cq.selectors.BoxSelector
    e=lambda p,x,z,r: p.edges(B((x-.3,-30,z-.3),(x+.3,30,z+.3))).fillet(r)
    p=e(p,XB-7,-19.5,6); p=e(p,f0[0]+6,-60,2)
    p=p.cut(ext([(LB+10.5,-8),(122,-8),(122,-16.8),(LB+15.5,-49.5)],60).edges('|Y').fillet(4))
    p=e(p,-T,T,3); p=e(p,0,0,1.5); p=e(p,LB+1,0,1.2)
    if not simple:
        blk=box(-14.5,2,-W/2,W/2,-60,-45).edges('|Z').chamfer(1)
        p=p.union(blk).cut(box(-12.3,-.8,-9,9,-61,-47.5))
        for y in(-13,13): p=p.cut(cyl(-6.25,y,-61,-52,1.25))
        p=p.cut(cq.Workplane(cq.Plane(origin=(-14.0,0,-52.5),xDir=(0,-1,0),normal=(-1,0,0))).text('12 V',6,2,fontPath=FONTE))
    poly=LineString(path()).buffer(CH/2,cap_style=2,join_style=1).simplify(.01)
    p=p.cut(cq.Workplane('XZ').polyline(list(poly.exterior.coords)[:-1]).close().extrude(CW).translate((0,CW/2,0)))
    for y,z in SCR4: p=p.cut(cx(y,z,XB-6.5,XB+1,2.05))
    return p
PINS=[(LB+16.2,-54),(LB+7,-19),(134.5,-9.5)]
def halves():
    b=bracket();big=lambda y0,y1:box(-60,200,y0,y1,-120,30)
    A,B_=b.intersect(big(-40,0)),b.intersect(big(0,40))
    cy=lambda x,z,y0,y1,r:cq.Workplane('XZ').circle(r).extrude(-(y1-y0)).translate((x,y0,z))
    for x,z in PINS: A=A.union(cy(x,z,-1,3.6,1.4).faces('>Y').edges().chamfer(.4));B_=B_.cut(cy(x,z,-1,4.2,1.55))
    return A,B_
