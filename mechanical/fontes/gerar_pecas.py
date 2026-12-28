# Medidor Trest v9 (haste fixa): pecas para impressao 3D. mm. Gera STL ja na posicao de impressao, STEP e STL de montagem.
import cadquery as cq, math, sys, re, os
from shapely.geometry import LineString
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
SX=171.9; DZ=3.1; SH=-20.1; RF=.6; PB=-24.1; PT_=-21.0
PT=[(156,-32),(187,-32),(194,-22.5),(213.8,-22.5),(213.8,22.5),(194,22.5),(187,32),(156,32)]
LUG=[(152.7,-25,1,0),(152.7,25,1,0),(192.8,-28.5,-.8,.6),(192.8,28.5,-.8,-.6)]
def foot(off,z0,z1):
    w=cq.Workplane().polyline(PT).close()
    if off: w=w.offset2D(off)
    return w.extrude(z1-z0).translate((0,0,z0)).edges('|Z').fillet(max(5+off,.4))
def lugs(z0,z1,r=4.4,taper=0):
    o=None
    for x,y,a,b in LUG:
        g=LineString([(x,y),(x+a*6,y+b*6)]).buffer(r,quad_segs=12)
        q=cq.Workplane().polyline(list(g.exterior.coords)[:-1]).close().extrude(z1-z0,taper=taper).translate((0,0,z0)); o=q if o is None else o.union(q)
    return o
def each(f):
    o=None
    for x,y,*_ in LUG: q=f(x,y); o=q if o is None else o.union(q)
    return o
# ---- casca (impressa com o topo na mesa)
sh=foot(0,SH,3).faces('>Z').edges().chamfer(1.4)
sh=sh.union(lugs(PT_,-10.5))
for x,y,a,b in LUG:                                                     # saia de 45 graus sob as orelhas: sem suporte
    g=list(LineString([(x,y),(x+a*6,y+b*6)]).buffer(4.4,quad_segs=8).exterior.coords)[:-1]; h=8.0
    sh=sh.union(cq.Workplane().workplane(offset=-10.6).polyline(g).close().workplane(offset=h).polyline([(u+a*h,v+b*h) for u,v in g]).close().loft(ruled=True))
sh=sh
sh=sh.union(box(br.XB,160,-br.W/2,br.W/2,SH,3).edges('|X').chamfer(1))
sh=sh.cut(foot(-2.8,-30,RF)).cut(cx(0,-2.5,140,165,2.0))
for y,z in br.SCR4: sh=sh.cut(cx(y,z,140,165,1.75)).cut(cx(y,z,156,164,3.2))
ZB=-11.0; ZT=ZB+1.6
def P(bx,by): return 164+by,19-bx
for bx,by in((3.5,43),(34.5,43)): x,y=P(bx,by); sh=sh.union(cyl(x,y,ZT,1,2.7)).union(cyl(x,y,ZB-1.2,ZT+.1,1.2))
x,y=P(7.3,2.1); sh=sh.union(cyl(x,y,ZT,1,2.6)).cut(cyl(x,y,ZT-1,-1.5,1.05)); H3=(x,y)
BT=P(33.5,22); LD=P(14.75,23.3)
sh=sh.cut(cyl(*BT,-3,5,3.6)).cut(cyl(*BT,RF-.1,1.4,7.1)).cut(cyl(*LD,-3,5,1.65))
for x,y,*_ in LUG: sh=sh.cut(cyl(x,y,-30,-11,1.25))
svg=open(os.environ.get('LOGO',os.path.join(REPO,'marca','trest-logo.svg'))).read(); g1=svg.split('<g fill="#1C1C1E">')[1].split('</g>')[0]
R=[tuple(float(v) for v in m) for m in re.findall(r'<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/>',g1)]
KL=50/1440; XL=169.7; lo=None
for X,Y,w,h in R:
    q=box(XL-(Y+h-974.5)*KL,XL-(Y-974.5)*KL,-(X+w-1000)*KL,-(X-1000)*KL,2.2,4); lo=q if lo is None else lo.union(q)
sh=sh.cut(lo)                                                          # logo em baixo relevo, 0,8 mm
asm('shell',sh); prn('01_caixa_corpo',sh,FLIP)
# ---- fundo da caixa
pl=foot(0,PB,PT_).union(lugs(PB,PT_)).faces('<Z').edges().chamfer(.6)
pl=pl.union(foot(-3.2,PT_-.1,-19.3).cut(foot(-4.6,-30,0)))
for s in(-1,1): pl=pl.union(cyl(SX,s*17,PB+1,-20.9,11)).cut(cyl(SX,s*17,-30,-15,9.2))
for x,y,*_ in LUG: pl=pl.cut(cyl(x,y,-30,-15,1.75)).cut(cyl(x,y,-30,PB+1.4,3.1))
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
g=foot(-.5,PT_-.0,PT_+1.2).cut(foot(-2.6,-30,0)); asm('gask',g.translate((0,0,0))); prn('08_TPU_junta_da_caixa',g)
cg=box(-14.0,1.5,-16.5,16.5,0,.8).cut(box(-11.5,-1.6,-8.2,8.2,-1,2))
for y in(-13,13): cg=cg.cut(cyl(JX,y,-1,2,1.8))
asm('cgask',cg.translate((0,0,ZP+2.4))); prn('09_TPU_junta_do_conector',cg)
bt=cyl(*BT,RF,1.3,6.9).union(cyl(*BT,1.2,3.9,3.25).faces('>Z').edges().chamfer(.5)).union(cyl(*BT,-7.6,RF+.1,1.7)); asm('btn',bt); prn('10_TPU_botao',bt,FLIP)
ld=cyl(*LD,ZT+1.1,3.0,1.5).union(cyl(*LD,RF-1,RF,2.7)); asm('led',ld); prn('11_TRANSPARENTE_tubo_de_luz',ld,FLIP)
# ---- gabaritos
gb=ext([(-4,4),(66,4),(66,0),(0,0),(0,-44),(-4,-44)],34)
for i in range(1,14): gb=gb.cut(box(5*i-.4,5*i+.4,15.8 if i%2 else 14.5,18,-1,5))
prn('G1_gabarito_borda',gb,lambda w:w.rotate((0,0,0),(1,0,0),-90))
gs=box(0,24.5,0,58.5,0,1.6)
for s in(-1,1): gs=gs.cut(cyl(12.25,29.25+s*17,-1,3,9.2))
prn('G2_gabarito_sensor',gs)
gp=box(0,108,0,20,0,3)
for i,d in enumerate((9,9.5,10,10.5,11,11.5,12)): gp=gp.cut(cyl(9+15*i,12.5,-1,4,d/2+.1)).cut(cq.Workplane().text(str(d).replace('.',','),4,3).translate((9+15*i,2.8,2.4)))
prn('G3_gabarito_P4',gp)
# ---- so para a montagem (nao imprimir)
hs=None
for y,z in br.SCR4: q=cx(y,z,156.1,159,2.75).union(cx(y,z,148.2,156.2,1.5)); hs=q if hs is None else hs.union(q)
asm('hscr',hs); asm('resin',cx(0,-2.5,152,158.9,1.98))
asm('scr',each(lambda x,y: cyl(x,y,PB-.5,PB+1.4,2.75).union(cyl(x,y,PB+1.3,PB+11.4,1.45))))
asm('h3s',cyl(*H3,ZB-1.6,ZB,2.3).union(cyl(*H3,ZB-.1,ZT+5,1.0)))
csc=None
for y in(-13,13): q=cyl(JX,y,ZP-1.9,ZP,2.75).union(cyl(JX,y,ZP-.1,ZP+10,1.45)); csc=q if csc is None else csc.union(q)
asm('cscr',csc)
b0=box
asm('tact',b0(30.9,36.1,19.4,24.6,1.6,2.8)); asm('tactp',cyl(33.5,22,2.7,3.1,1.5)); asm('tactm',b0(30.2,36.8,19.9,20.7,1.6,1.8).union(b0(30.2,36.8,23.3,24.1,1.6,1.8)))
asm('j2s',b0(.55,8.25,13.1,25.1,1.6,7.1).cut(b0(-1,6,14.1,24.1,2.6,6.1))); asm('j2p',b0(-3.2,5.8,14.3,23.9,2.8,5.9))
sp=box(SX-11.6,SX+11.6,-28.6,28.6,-18.4,-17.4).edges('|Z').fillet(1.5); asm('spcb',sp)
sb=sf=None
for s in(-1,1):
    q=cyl(SX,s*17,-25.4,-18.4,9);f=cyl(SX,s*17,-27.4,-24.9,6.25); sb=q if sb is None else sb.union(q);sf=f if sf is None else sf.union(f)
asm('sbar',sb);asm('sface',sf); scn=box(SX-4,SX+2,-6,4,-17.4,-12.7).union(box(SX-9,SX-3,15,24,-17.4,-13.9)); asm('scon',scn)
JF=-74.0
jk=cyl(JX,0,JF,JF+20,5.5).edges().fillet(.5).cut(cyl(JX,0,JF-1,JF+10.6,2.95)); asm('jack',jk); jm=cyl(JX,0,JF+1.2,JF+11,1.0); asm('jmet',jm)
z0=JF-.1; pb=cyl(JX,0,z0-17,z0,5.0).faces('<Z').edges().chamfer(1).union(cyl(JX,0,z0-29,z0-16,3.5))
for i in range(4): pb=pb.cut(cyl(JX,0,z0-20-2.4*i,z0-18.9-2.4*i,5).cut(cyl(JX,0,-150,-50,2.6)))
asm('plugb',pb); pm=cyl(JX,0,z0-.1,z0+9.6,2.75).cut(cyl(JX,0,z0+1,z0+11,1.25)); asm('plugm',pm)
def half(w,c=-1.3): return w.cut(box(-60,260,-80,c,-130,30))
for n,w,c in(('bracket',BK,-1.3),('shell',sh,-1.3),('plate',pl,-1.3),('fundinho',fd,-1.3),('jack',jk,0),('ring',rg,0),('plugb',pb,0),('plugm',pm,0),('jmet',jm,0)): asm('c_'+n,half(w,c))
# ---- conferencias
B=cq.importers.importStep(os.path.join(REPO,'hardware','docs','monitor_nivel_v0_placa.step'));B=cq.Workplane(cq.Compound.makeCompound(B.vals())).rotate((0,0,0),(0,0,1),-90).translate((164,19,ZB))
sens=sp.union(sb).union(scn)
print('placa x casca',iv(B,sh),'fundo',iv(B,pl),'sensor',iv(B,sens),'botao',iv(B,bt),'| sensor x casca',iv(sens,sh),'fundo',iv(sens,pl),'par',iv(hs,sens),'| casca x haste',iv(sh,BK),'x fundo',iv(sh,pl),'botao x casca',iv(bt,sh),'luz x casca',iv(ld,sh),'junta x fundo',iv(g,pl),'junta x casca (aperto)',iv(g,sh))
print('fundinho x haste',iv(fd,BK),'jack x haste',iv(jk,BK),'jack x fundinho',iv(jk,fd),'plug x fundinho',iv(pb,fd),'metades',iv(HA,HB),'borracha x haste',iv(ext([(br.wall(-59),-59),(br.wall(-59)+1.99,-59),(br.wall(-27)+1.99,-27),(br.wall(-27),-27)],32),BK))

