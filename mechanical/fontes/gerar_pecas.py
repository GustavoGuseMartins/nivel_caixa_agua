# Medidor Trest v11 (haste fixa, sensor A02YYUW com carcaca dentro da caixa): pecas para impressao 3D. mm. Gera STL ja na posicao de impressao, STEP e STL de montagem.
import cadquery as cq, math, sys, re, os
from shapely.geometry import LineString,Polygon
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import haste as br
from haste import box,cyl,cx,ext
AQUI=os.path.dirname(os.path.abspath(__file__)); REPO=os.path.dirname(os.path.dirname(AQUI))
O=os.environ.get('SAIDA',os.path.join(REPO,'build','mechanical'))+'/'; A_=O+'montagem/'
for d in('stl/outras_larguras','step/outras_larguras'): os.makedirs(O+d,exist_ok=True)
os.makedirs(A_,exist_ok=True)
FLIP=lambda w:w.rotate((0,0,0),(1,0,0),180)
def exp(w,f): cq.exporters.export(w,f,tolerance=.02,angularTolerance=.1)
def asm(n,w): exp(w,A_+n+'.stl')
def prn(n,w,rot=lambda w:w):
    exp(w,O+'step/'+n+'.step'); q=rot(w);b=q.val().BoundingBox();q=q.translate((-b.center.x,-b.center.y,-b.zmin)); exp(q,O+'stl/'+n+'.stl')
    b=q.val().BoundingBox(); print('%-26s %5.1f x %5.1f x %5.1f  %6.1f cm3  solidos %d valido %s'%(n,b.xlen,b.ylen,b.zlen,q.val().Volume()/1000,q.solids().size(),q.val().isValid()))
def iv(a,b): return round(sum(s.Volume() for s in a.intersect(b).solids().vals()),2)
# sensor com carcaca: 63,6 x 29,6 x 12,5 mm, abas com furos a 72,6 mm; costas em ZS, cabo virado para a haste
SX=185.8; SY=0; XS=SX-14.8; ZS=-13.0                                    # centro do sensor; face de onde sai o cabo; costas, 2 mm abaixo da placa
RF=.6; PT_=ZS-12.5; PB=PT_-3; SH=PT_+.6                                 # teto; topo e base do fundo; borda da casca
PT=[(150,-21),(164,-34.8),(203.4,-34.8),(213.8,-24),(213.8,24),(203.4,34.8),(164,34.8),(150,21)]
LUG=[(154,-31,.7,.7,6),(154,31,.7,-.7,6),(198.4,-39,0,1,8),(198.4,39,0,-1,8)]
def base(off,z0,z1):
    w=cq.Workplane().polyline(PT).close()
    if off: w=w.offset2D(off)
    return w.extrude(z1-z0).translate((0,0,z0)).edges('|Z').fillet(max(4+off,.4))
BX,BY=8.8,45.2                                                          # ressalto onde ficam as abas do sensor
def foot(off,z0,z1):
    return base(off,z0,z1).union(box(SX-BX-off,SX+BX+off,-BY-off,BY+off,z0,z1).edges('|Z').fillet(max(4+off,.4)))
def tongue(x,y,a,b,n,r=4.4): return list(LineString([(x,y),(x+a*n,y+b*n)]).buffer(r,quad_segs=10).exterior.coords)[:-1]
def lugs(z0,z1,r=4.4):
    o=None
    for l in LUG:
        q=cq.Workplane().polyline(tongue(*l,r)).close().extrude(z1-z0).translate((0,0,z0)); o=q if o is None else o.union(q)
    return o
def each(f):
    o=None
    for x,y,*_ in LUG: q=f(x,y); o=q if o is None else o.union(q)
    return o
# ---- casca (impressa com o topo na mesa)
def perfil(pts,x0,x1,r=6,d=0):                                          # secao YZ com cantos redondos, esticada em X
    g=Polygon(pts).buffer(-r,join_style=2).buffer(r,quad_segs=10).buffer(-d,quad_segs=10).simplify(.01)
    return cq.Workplane('YZ').polyline(list(g.exterior.coords)[:-1]).close().extrude(x1-x0).translate((x0,0,0))
# teto baixo dos lados da placa, para nao sobrar vao acima do sensor
SEC=[(-60,-60),(-60,-36.4),(-20.6,3),(23.6,3),(60,-33.4),(60,-60)]
sh=base(0,SH,3).intersect(perfil(SEC,140,220))
ZL=PT_+7.5; ZA=-8.4
sh=sh.union(lugs(PT_,ZL))
for l in LUG:                                                          # saia de 45 graus sob as orelhas: sem suporte
    x,y,a,b,n=l; g=tongue(*l); h=11.5
    sh=sh.union(cq.Workplane().workplane(offset=ZL-.1).polyline(g).close().workplane(offset=h).polyline([(u+a*h,v+b*h) for u,v in g]).close().loft(ruled=True))
for q in(-1,1):                                                        # ressaltos das abas, com teto a 45 graus
    w=perfil([(0,-60),(q*BY,-60),(q*BY,ZA),(q*(BY-11),ZA+11),(0,ZA+11)],SX-BX,SX+BX,4)
    sh=sh.union(w.intersect(foot(0,SH,3)))
sh=sh.union(box(br.XB,154,-br.W/2,br.W/2,SH,3).edges('|X').chamfer(1))
CAV=base(-2.6,-40,RF).intersect(perfil(SEC,140,220,6,2.4))
sh=sh.cut(CAV).cut(foot(-2.2,-40,ZS+2.4).intersect(box(SX-20,SX+20,-60,60,-40,3))).cut(box(140,240,-60,60,-40,PT_)).cut(cx(0,-2.5,134,160,2.0))
for y,z in br.SCR4: sh=sh.cut(cx(y,z,134,160,1.75)).cut(cx(y,z,150,158,3.2))
sh=sh.cut(box(148.6,154,-4,4,-22,-11).edges('|X').fillet(2))            # folga para a ponta do cabo do sensor
ZB=-11.0; ZT=ZB+1.6
def P(bx,by): return 164+by,19-bx
for bx,by in((3.5,43),(34.5,43)): x,y=P(bx,by); sh=sh.union(cyl(x,y,ZT,1,2.7)).union(cyl(x,y,ZB-1.2,ZT+.1,1.2))
x,y=P(7.3,2.1); sh=sh.union(cyl(x,y,ZT,1,2.6)).cut(cyl(x,y,ZT-1,-1.5,1.05)); H3=(x,y)
BT=P(33.5,22); LD=P(14.75,23.3)
sh=sh.cut(cyl(*BT,-3,5,3.6)).cut(cyl(*BT,RF-.1,1.4,7.1)).cut(cyl(*LD,-3,5,1.65))
for x,y,*_ in LUG: sh=sh.cut(cyl(x,y,-60,PT_+6.5,2.05))
svg=open(os.environ.get('LOGO',os.path.join(REPO,'marca','trest-logo.svg'))).read(); g1=svg.split('<g fill="#1C1C1E">')[1].split('</g>')[0]
R=[tuple(float(v) for v in m) for m in re.findall(r'<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/>',g1)]
KL=41/1440; XL=170.5; lo=None
for X,Y,w,h in R:
    q=box(XL-(Y+h-974.5)*KL,XL-(Y-974.5)*KL,1.5-(X+w-1000)*KL,1.5-(X-1000)*KL,2.2,4); lo=q if lo is None else lo.union(q)
sh=sh.cut(lo)                                                          # logo em baixo relevo, 0,8 mm
asm('shell',sh); prn('01_caixa_corpo',sh,FLIP)
# ---- fundo da caixa
pl=foot(0,PB,PT_).union(lugs(PB,PT_)).faces('<Z').edges().chamfer(.5)
for q in(-1,1):
    pl=pl.union(cyl(SX,q*36.3,PT_-.1,ZS-4,4)).cut(cyl(SX,q*36.3,ZS-10.5,0,2.05))           # apoio da aba, com inserto
    pl=pl.cut(cyl(SX,q*17,-60,0,9.2)).cut(cq.Workplane().circle(9.2).workplane(offset=1).circle(10.2).loft().translate((SX,q*17,PT_-1+.001)))
gr=lambda e,z0,z1: foot(-.6+e,z0,z1).cut(foot(-2.1-e,z0-1,z1+1))
pl=pl.cut(gr(0,PT_-.6,PT_+1))                                           # canal da junta
for x,y,*_ in LUG: pl=pl.cut(cyl(x,y,-60,-10,1.75))
asm('plate',pl); prn('02_caixa_fundo',pl)
# ---- haste
BK=br.bracket(); asm('bracket',BK); HA,HB=br.halves(); asm('ha',HA); asm('hb',HB)
prn('03_haste_metade_A',HA,lambda w:w.rotate((0,0,0),(1,0,0),90)); prn('04_haste_metade_B',HB,lambda w:w.rotate((0,0,0),(1,0,0),-90))
# ---- fundo da caixinha do conector, 3 diametros de P4 femea
JX=-6.25; ZP=-63.0
def fundinho(dj):
    f=box(-14.5,2,-17,17,ZP,ZP+2.4).edges('|Z').chamfer(1).union(cyl(JX,0,-81,ZP+1,8.2).faces('<Z').edges().chamfer(.6))
    f=f.cut(cyl(JX,0,-90,-74,6.7)).cut(cyl(JX,0,-90,-50,dj/2+.15))
    for y in(-13,13): f=f.cut(cyl(JX,y,-90,-50,1.75))
    return f
for d in(10,11,12): prn('05_conector_fundo_P4femea_%dmm'%d,fundinho(d),FLIP)
fd=fundinho(11); asm('fundinho',fd)
def anel(dp):
    r=cyl(JX,0,-81,-74.1,6.8).union(cyl(JX,0,-82.2,-81,8.2).faces('<Z').edges().chamfer(.4)).cut(cyl(JX,0,-90,-60,dp/2-.35))
    for z in(-79.6,-77.4,-75.2): r=r.cut(cyl(JX,0,z-.6,z+.6,dp/2+.35))
    return r
for d in(9,10,11): prn('06_TPU_anel_plugue_%dmm'%d,anel(d))
rg=anel(10); asm('ring',rg)
# ---- haste em outras larguras de borda e borracha do pe
import importlib
def metades(lb):
    os.environ['BORDA']=str(lb); importlib.reload(br); return br.halves()
for lb in(20,24,28,36,40,44):
    a,b=metades(lb); prn('outras_larguras/haste_A_borda_%d'%lb,a,lambda w:w.rotate((0,0,0),(1,0,0),90)); prn('outras_larguras/haste_B_borda_%d'%lb,b,lambda w:w.rotate((0,0,0),(1,0,0),-90))
metades(32)
for t in(2,4): prn('07_TPU_borracha_do_pe_%dmm'%t,box(0,32,0,33,0,t).edges('|Z').chamfer(1))
asm('pad',ext([(br.wall(-59),-59),(br.wall(-59)+2,-59),(br.wall(-27)+2,-27),(br.wall(-27),-27)],32)); asm('c_pad',ext([(br.wall(-59),-59),(br.wall(-59)+2,-59),(br.wall(-27)+2,-27),(br.wall(-27),-27)],32).cut(box(-60,260,-80,-1.3,-130,30)))
# ---- vedacoes, botao e luz
g=gr(-.1,PT_-.6,PT_+.9); asm('gask',g); prn('08_TPU_junta_da_caixa',g)
cg=box(-14.0,1.5,-16.5,16.5,0,.8).cut(box(-11.5,-1.6,-8.2,8.2,-1,2))
for y in(-13,13): cg=cg.cut(cyl(JX,y,-1,2,1.8))
asm('cgask',cg.translate((0,0,ZP+2.4))); prn('09_TPU_junta_do_conector',cg)
bt=cyl(*BT,RF,1.3,6.9).union(cyl(*BT,1.2,3.9,3.25).faces('>Z').edges().chamfer(.5)).union(cyl(*BT,-7.6,RF+.1,1.7)); asm('btn',bt); prn('10_TPU_botao',bt,FLIP)
ld=cyl(*LD,ZT+1.1,3.0,1.5).union(cyl(*LD,RF-1,RF,2.7)); asm('led',ld); prn('11_TRANSPARENTE_tubo_de_luz',ld,FLIP)
# ---- gabaritos
gb=ext([(-4,4),(66,4),(66,0),(0,0),(0,-44),(-4,-44)],34)
for i in range(1,14): gb=gb.cut(box(5*i-.4,5*i+.4,15.8 if i%2 else 14.5,18,-1,5))
prn('G1_gabarito_borda',gb,lambda w:w.rotate((0,0,0),(1,0,0),-90))
gs=box(-17.5,17.5,-43,43,0,1.6).edges('|Z').fillet(3).cut(box(-15.15,15.15,-32.15,32.15,-1,3).edges('|Z').fillet(3)).cut(box(-30,-10,-5.4,5.4,-1,3))
for q in(-1,1): gs=gs.cut(cyl(0,q*36.3,-1,3,1.75))
prn('G2_gabarito_sensor',gs)
gp=box(0,108,0,20,0,3)
for i,d in enumerate((9,9.5,10,10.5,11,11.5,12)): gp=gp.cut(cyl(9+15*i,12.5,-1,4,d/2+.1)).cut(cq.Workplane().text(str(d).replace('.',','),4,3).translate((9+15*i,2.8,2.4)))
prn('G3_gabarito_P4',gp)
# ---- so para a montagem (nao imprimir)
hs=None
for y,z in br.SCR4: q=cx(y,z,150.1,153,2.75).union(cx(y,z,142.2,150.2,1.5)); hs=q if hs is None else hs.union(q)
asm('hscr',hs); asm('resin',cx(0,-2.5,146,152.7,1.98))
scs=each(lambda x,y: cyl(x,y,PB-3,PB,2.75).union(cyl(x,y,PB-.1,PT_+5,1.45))); asm('scr',scs)
eas=cyl(SX,36.3,ZS,ZS+1.8,2.75).union(cyl(SX,36.3,ZS-8,ZS+.1,1.45)); eas=eas.union(eas.mirror('XZ')); asm('escr',eas)
asm('h3s',cyl(*H3,ZB-1.6,ZB,2.3).union(cyl(*H3,ZB-.1,ZT+5,1.0)))
csc=None
for y in(-13,13): q=cyl(JX,y,ZP-1.9,ZP,2.75).union(cyl(JX,y,ZP-.1,ZP+10,1.45)); csc=q if csc is None else csc.union(q)
asm('cscr',csc)
b0=box
asm('tact',b0(30.9,36.1,19.4,24.6,1.6,2.8)); asm('tactp',cyl(33.5,22,2.7,3.1,1.5)); asm('tactm',b0(30.2,36.8,19.9,20.7,1.6,1.8).union(b0(30.2,36.8,23.3,24.1,1.6,1.8)))
asm('j2s',b0(.55,8.25,13.1,25.1,1.6,7.1).cut(b0(-1,6,14.1,24.1,2.6,6.1))); asm('j2p',b0(-3.2,5.8,14.3,23.9,2.8,5.9))
sb=box(XS,XS+29.6,SY-31.8,SY+31.8,ZS-12.5,ZS).edges('|Z').fillet(3).faces('<Z').edges().chamfer(.8)
sb=sb.union(cq.Workplane().slot2D(84.6,12,90).extrude(4).translate((SX,SY,ZS-4)))
for q in(-1,1): sb=sb.union(cyl(SX,SY+q*17,ZS-16.5,ZS-12,9)).cut(cyl(SX,SY+q*36.3,-60,0,1.6))
sf=cyl(SX,SY-17,ZS-18.5,ZS-16.4,6.25).union(cyl(SX,SY+17,ZS-18.5,ZS-16.4,6.25)); asm('sbar',sb); asm('sface',sf)
sg=cq.Workplane('YZ').circle(4.3).workplane(offset=-13).circle(2.75).loft().translate((XS-1,SY,ZS-4.3)).union(cx(SY,ZS-4.3,XS-1.2,XS+1,2.6)); asm('sgrom',sg)
JF=-74.0
jk=cyl(JX,0,JF,JF+20,5.5).edges().fillet(.5).cut(cyl(JX,0,JF-1,JF+10.6,2.95)); asm('jack',jk); jm=cyl(JX,0,JF+1.2,JF+11,1.0); asm('jmet',jm)
z0=JF-.1; pb=cyl(JX,0,z0-17,z0,5.0).faces('<Z').edges().chamfer(1).union(cyl(JX,0,z0-29,z0-16,3.5))
for i in range(4): pb=pb.cut(cyl(JX,0,z0-20-2.4*i,z0-18.9-2.4*i,5).cut(cyl(JX,0,-150,-50,2.6)))
asm('plugb',pb); pm=cyl(JX,0,z0-.1,z0+9.6,2.75).cut(cyl(JX,0,z0+1,z0+11,1.25)); asm('plugm',pm)
def half(w,c=-1.3): return w.cut(box(-60,260,-80,c,-130,30))
for n,w,c in(('bracket',BK,-1.3),('shell',sh,-1.3),('plate',pl,-1.3),('sbar',sb,-1.3),('sgrom',sg,-1.3),('fundinho',fd,-1.3),('jack',jk,0),('ring',rg,0),('plugb',pb,0),('plugm',pm,0),('jmet',jm,0)): asm('c_'+n,half(w,c))
# ---- conferencias
B=cq.importers.importStep(os.path.join(REPO,'hardware','docs','monitor_nivel_v0_placa.step'));B=cq.Workplane(cq.Compound.makeCompound(B.vals())).rotate((0,0,0),(0,0,1),-90).translate((164,19,ZB))
sens=sb.union(sf).union(sg)
print('placa x casca',iv(B,sh),'fundo',iv(B,pl),'sensor',iv(B,sens),'botao',iv(B,bt),'| sensor x casca',iv(sens,sh),'fundo',iv(sens,pl),'par',iv(hs,sens),'| casca x haste',iv(sh,BK),'x fundo',iv(sh,pl),'botao x casca',iv(bt,sh),'luz x casca',iv(ld,sh),'junta x fundo',iv(g,pl),'junta x casca (aperto)',iv(g,sh))
print('fundinho x haste',iv(fd,BK),'jack x haste',iv(jk,BK),'jack x fundinho',iv(jk,fd),'plug x fundinho',iv(pb,fd),'metades',iv(HA,HB),'borracha x haste',iv(ext([(br.wall(-59),-59),(br.wall(-59)+1.99,-59),(br.wall(-27)+1.99,-27),(br.wall(-27),-27)],32),BK))


print('cabo x fundo',iv(sg,pl),'parafusos x fundo',iv(scs,pl),'x sensor',iv(scs,sens),'x haste',iv(scs,BK),'abas: parafuso x casca',iv(eas,sh),'x placa',iv(eas,B),'fundo x haste',iv(pl,BK),'sensor x haste',iv(sens,BK),'cabecas da haste x fundo',iv(hs,pl),'x casca',iv(hs,sh),'x placa',iv(hs,B))
bb=sh.union(pl).union(sens).val().BoundingBox();print('conjunto X %.1f Y %.1f Z %.1f a %.1f; face do sensor %.1f'%(bb.xlen,bb.ylen,bb.zmin,bb.zmax,ZS-18.5))
vazio=lambda c: sum(x.Volume() for x in c.solids().vals())
c0=CAV.union(foot(-2.2,-40,ZS+2.4).intersect(box(SX-20,SX+20,-60,60,-40,3))).intersect(box(100,300,-60,60,PT_,3))
vt=vazio(c0); vp=vazio(B); vs=iv(sens,c0)+iv(pl,c0)+iv(eas,c0); vc=3.1416*1.8**2*300
print('por dentro %.1f cm3: placa %.1f, sensor e apoios %.1f, sobra do cabo %.1f, livre %.0f%%'%(vt/1e3,vp/1e3,vs/1e3,vc/1e3,100*(1-(vp+vs+vc)/vt)))
