import sys,os,math,numpy as np,cadquery as cq,gmsh
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import haste as br
from skfem import *; from skfem.helpers import *; from skfem.models.elasticity import linear_elasticity,lame_parameters
import scipy.sparse.linalg as sl
import tempfile
TMP=os.path.join(tempfile.mkdtemp(),'conjunto.step')
mode=sys.argv[1]
E,nu=2000.,.36; RHO=1.07e-6; g=9.81
if mode=='novo': geo=br.bracket(True); x0=br.XB; boxs=br.box(x0,213.8,-32,32,-20.1,3)
else:
    b=br.box
    geo=b(-3.5,60,-15,15,0,3).union(b(33,111,-13,13,-9,3)).union(b(-3.5,0,-15,15,-46,3)).union(cq.Workplane('XZ').polyline([(88,-8),(111,-8),(111,-20)]).close().extrude(6).translate((0,3,0)))
    geo=geo.cut(b(28,112,-3.5,3.5,-5.5,-1.5))
    for y in(-2,2): geo=geo.cut(b(-2.6,34,y-.95,y+.95,.6,2.4)).cut(b(-2.6,-.7,y-.95,y+.95,-48,2.4))
    x0=111; boxs=b(x0,213.8,-32,32,-20.1,3)
m_br=geo.val().Volume()*RHO
m_box=float(sys.argv[2])
full=geo.union(boxs).intersect(br.box(-50,300,0,50,-100,50))
cq.exporters.export(full,TMP)
gmsh.initialize();gmsh.option.setNumber('General.Terminal',0);gmsh.model.occ.importShapes(TMP);gmsh.model.occ.synchronize()
h=float(sys.argv[3])
f=gmsh.model.mesh.field
f.add('Box',1);[f.setNumber(1,k,v) for k,v in dict(VIn=h,VOut=2.6*h,XMin=-5,XMax=br.LB+28,YMin=-1,YMax=40,ZMin=-12,ZMax=4,Thickness=15).items()]
f.add('Box',2);[f.setNumber(2,k,v) for k,v in dict(VIn=2.6*h,VOut=9,XMin=-5,XMax=158,YMin=-1,YMax=40,ZMin=-70,ZMax=4,Thickness=20).items()]
f.add('Min',3);f.setNumbers(3,'FieldsList',[1,2]);f.setAsBackgroundMesh(3)
for o in('MeshSizeExtendFromBoundary','MeshSizeFromPoints','MeshSizeFromCurvature'): gmsh.option.setNumber('Mesh.'+o,0)
gmsh.model.mesh.generate(3)
t,c,_=gmsh.model.mesh.getNodes();P=np.array(c).reshape(-1,3).T;mp={k:i for i,k in enumerate(t)}
et,_,en=gmsh.model.mesh.getElements(3);T=np.array([mp[k] for k in en[0]]).reshape(-1,4).T;gmsh.finalize()
u,inv=np.unique(T,return_inverse=True);m=MeshTet(P[:,u],inv.reshape(T.shape))
ib=Basis(m,ElementVector(ElementTetP2()));lam,mu=lame_parameters(E,nu)
K=linear_elasticity(lam,mu).assemble(ib)
Vb=boxs.val().Volume()
@LinearForm
def grav(v,w):
    x=w.x; r=np.where(x[0]>x0,m_box/Vb,RHO); return -r*g*v[2]
fb=ib.boundary(facets=m.facets_satisfying(lambda x:x[0]>213.7,boundaries_only=True))
A=23.1*32.
@LinearForm
def tip(v,w): return -(1/ (A*2))*v[2]   # 1 N no total (metade no modelo)
Fg=grav.assemble(ib);Ft=tip.assemble(fb)
X=ib.doflocs;comp=np.zeros(ib.N,int)
for k in range(3):
    comp[ib.nodal_dofs[k]]=k;comp[ib.edge_dofs[k]]=k
bnd=np.zeros(ib.N,bool);bnd[ib.get_dofs().flatten()]=True
D=(comp==1)&(X[1]<1e-6)
if mode=='novo':
    D|=(comp==0)&bnd&(abs(X[0])<1e-6)&(X[2]<-1.4)&(X[2]>-8)             # gancho na aba
    D|=(comp==2)&bnd&(abs(X[2])<1e-6)&(X[0]>br.LB-8.5)&(X[0]<br.LB-1.5)               # apoio na borda
    xf=np.array([br.wall(z)+br.PAD for z in X[2]])
    foot=(comp==0)&bnd&(abs(X[0]-xf)<1e-3)&(X[2]<-28);D|=foot
else: D|=bnd&(((abs(X[2])<1e-6)|(abs(X[2]-3)<1e-6)))&(X[0]>1.6)&(X[0]<31)

xq=ib.global_coordinates().value;import time

import scipy.sparse as sp
def prep():
    global lu,C,c,I,ks
    c=np.where(contact)[0];ks=50.;fix=D&~contact;I=np.where(~fix)[0];pos=-np.ones(ib.N,int);pos[I]=np.arange(len(I))
    dd=np.zeros(ib.N);dd[c]=ks
    lu=sl.splu((K+sp.diags(dd))[I][:,I].tocsc(),permc_spec='MMD_AT_PLUS_A',options=dict(SymmetricMode=True),diag_pivot_thresh=0.0)
    B=np.zeros((len(I),len(c)));B[pos[c],np.arange(len(c))]=1
    C=np.vstack([lu.solve(B[:,a:a+64])[pos[c]].T for a in range(0,len(c),64)]).T if 0 else np.hstack([lu.solve(B[:,a:a+64])[pos[c]] for a in range(0,len(c),64)])
def run(F,D,contact):
    fu=lu.solve(F[I]);full=np.zeros(ib.N);full[I]=fu;u0=full[c];n=len(c);sg=sgn[c]
    G=np.linalg.inv(np.eye(n)-C*ks);u1=G@u0;A=G@C   # u_c = u1 + A*lam (sem as molas)
    act=np.ones(n,bool)
    for it in range(200):
        l=np.zeros(n);k=np.where(act)[0];l[k]=np.linalg.solve(A[np.ix_(k,k)],-u1[k]);uc=u1+A@l
        bad=act&(sg*l<-1e-6);pen=(~act)&(sg*uc<-1e-7)
        if not bad.any() and not pen.any(): break
        if it<15: act[bad]=False;act[pen]=True
        else:
            if bad.any(): act[np.where(bad)[0][np.argmin((sg*l)[bad])]]=False
            else: act[np.where(pen)[0][np.argmin((sg*uc)[pen])]]=True
    FF=F.copy();FF[c]+=l+ks*uc;U=np.zeros(ib.N);U[I]=lu.solve(FF[I]);R=K@U-F
    a=np.zeros(ib.N,bool);a[c[act]]=True
    d=ib.interpolate(U).grad;e=.5*(d+np.swapaxes(d,0,1));st=2*mu*e+lam*np.einsum('ii...',e)*np.eye(3)[:,:,None,None]
    return U,np.linalg.eigvalsh(np.moveaxis(st,(0,1),(-2,-1)))[...,-1],R,a,it
Z=dict(gancho=(-4,3),lingua=(3,br.LB),raiz=(br.LB,br.LB+10),haste=(br.LB+10,150))
if mode=='novo':
    hook=D&(comp==0)&~foot; rim=D&(comp==2); contact=hook|rim|foot
    sgn=np.where(hook,-1.,1.)
else: contact=np.zeros(ib.N,bool);sgn=1
prep();print('contatos',len(c),flush=True)
P1=sys.argv[4].split(',')
for f_ in P1:
    U,p1,R,act,it=run(Fg+float(f_)*Ft,D,contact)
    i=np.where((comp==2)&(X[0]>213.7))[0];o=[]
    for n,(a,b) in Z.items():
        k=(xq[0]>a)&(xq[0]<b);o.append(f'{n} max {p1[k].max():.1f} p99.9 {np.quantile(p1[k],.999):.1f}')
    print(mode,'dofs',ib.N,'carga',f_,'desce %.2f mm'%-U[i].min(),o,'iter',it)
    if mode=='novo': flush=1;print('  reac borda %.0f pe %.0f gancho %.0f; z do pe %.0f'%(2*R[rim&act].sum(),2*R[foot&act].sum(),2*R[hook&act].sum(),(R*X[2])[foot&act].sum()/R[foot&act].sum()))
