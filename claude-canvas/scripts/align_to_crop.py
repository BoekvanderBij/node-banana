# nb-script: {"title": "Align to crop", "description": "Image 1 = a generation, image 2 = the crop it was made from. Returns the generation at the crop's size, warped so its unchanged room lies exactly on the crop's. Put it between the generate node and Mask to changes when frames or edges show twice after Paste back.", "params": [{"name": "max_shift", "default": "60", "description": "largest shift in px of the crop that counts as the same spot"}]}
"""Aligns a generation onto the crop it was made from (fork-only, 22 Dec 2026).

Why: a model returns its own aspect ratio and redraws the room a few px off, by a different amount
in different parts of the frame (sofa 07, NB3 21:9 on an NB 2.1 21:9 crop: +10 px at the left
window, -6 px at the right one). Mask to changes keeps the crop outside the change and the
generation inside it, so wherever its edge crosses a window frame or a table leg, the two copies
meet with a step. Its own homography corrects one global offset only.

How: 1. the generation is resized to the crop; 2. SIFT features are matched between the two, and a
match is kept when it agrees with its neighbours within 4 px (so the new product, which matches
nothing, drops out); 3. a smooth cubic displacement field is fitted to the kept matches, held
constant beyond the area they cover; 4. the generation is warped once with it. The new product
moves only with the room around it and keeps its shape.
"""
import json, os, sys
import cv2
import numpy as np


def profile_shift(A,B,axis,R=12):
    # A,B grey float tiles; axis=1 -> x shift from column profiles of |d/dx|
    if axis==1: ga=np.abs(np.diff(A,axis=1)).mean(0); gb=np.abs(np.diff(B,axis=1)).mean(0)
    else: ga=np.abs(np.diff(A,axis=0)).mean(1); gb=np.abs(np.diff(B,axis=0)).mean(1)
    if ga.max()<4: return None
    ga=ga-ga.mean(); gb=gb-gb.mean(); n=len(ga)
    best=(-2,0); cs=[]
    for s in range(-R,R+1):
        a=ga[R:n-R]; b=gb[R+s:n-R+s]
        c=float(np.dot(a,b)/(np.linalg.norm(a)*np.linalg.norm(b)+1e-6)); cs.append(c)
        if c>best[0]: best=(c,s)
    c,s=best
    if c<0.85: return None
    i=s+R
    if 0<i<len(cs)-1:
        l,m,r=cs[i-1],cs[i],cs[i+1]; den=l-2*m+r
        if den<0: s=s+0.5*(l-r)/den
    # reject ambiguous (periodic) profiles: second peak far away nearly as high
    far=[cs[k] for k in range(len(cs)) if abs(k-i)>3]
    if far and max(far)>c-0.08: return None
    return s,c
def field(a,b,axis,H,W,L=256,Sh=48,R=12):
    Wt=48 if axis==1 else L; Ht=L if axis==1 else 48
    st=24
    ys=list(range(0,H-Ht+1,st if axis==0 else Sh)); xs=list(range(0,W-Wt+1,Sh if axis==0 else st))
    f=np.zeros((len(ys),len(xs)),np.float32); w=np.zeros_like(f)
    for j,y in enumerate(ys):
        for i,x in enumerate(xs):
            r=profile_shift(a[y:y+Ht,x:x+Wt],b[y:y+Ht,x:x+Wt],axis,R)
            if r: f[j,i],w[j,i]=r[0],r[1]
    return f,w,ys,xs,Wt,Ht
def smooth_to_full(f,w,ys,xs,Wt,Ht,H,W,sig):
    k=cv2.GaussianBlur(w,(0,0),sig[0],sigmaY=sig[1])+1e-6
    s=cv2.GaussianBlur(f*w,(0,0),sig[0],sigmaY=sig[1])/k
    s*=np.clip(k/0.2,0,1)
    X,Y=np.meshgrid(np.arange(W,dtype=np.float32),np.arange(H,dtype=np.float32))
    gx=(X-Wt/2-xs[0])/(xs[1]-xs[0]); gy=(Y-Ht/2-ys[0])/(ys[1]-ys[0])
    return cv2.remap(s,gx,gy,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)

def line_fix(crop, gen, log):
    H,W=crop.shape[:2]
    gc=cv2.cvtColor(crop,cv2.COLOR_BGR2GRAY).astype(np.float32); gg=cv2.cvtColor(gen,cv2.COLOR_BGR2GRAY).astype(np.float32)
    sc=cv2.Sobel(cv2.GaussianBlur(gc,(0,0),1.2),cv2.CV_32F,1,0,ksize=3); sg=cv2.Sobel(cv2.GaussianBlur(gg,(0,0),1.2),cv2.CV_32F,1,0,ksize=3)
    segs=cv2.createLineSegmentDetector(cv2.LSD_REFINE_STD).detect(cv2.GaussianBlur(gc,(0,0),1.0).astype(np.uint8))[0]
    num=np.zeros((H,W),np.float32); den=np.zeros((H,W),np.float32)
    X=np.arange(W,dtype=np.float32)
    used=0
    for x1,y1,x2,y2 in (segs.reshape(-1,4) if segs is not None else []):
        if y1>y2: x1,y1,x2,y2=x2,y2,x1,y1
        if abs(y2-y1)<200 or abs(x2-x1)>0.12*(y2-y1): continue
        b=(x2-x1)/(y2-y1); a=x1-b*y1
        ym=int((y1+y2)/2); xm=int(round(a+b*ym))
        if not (3<xm<W-4): continue
        sign=np.sign(sc[ym,xm-2:xm+3].sum())
        # 1. the line must sit on the generation too where the crop shows it (within 2 px)
        ok=0;tot=0;strs=[]
        for y in range(int(y1),int(y2),8):
            p=a+b*y; lo=int(p)-6; hi=int(p)+7
            if lo<0 or hi>W: continue
            pr=sg[y,lo:hi]*sign; i=int(np.argmax(pr)); tot+=1
            if pr[i]>15 and abs(lo+i-p)<=2: ok+=1; strs.append(pr[i])
        if tot==0 or ok<0.7*tot: continue
        smin=max(15,0.4*float(np.median(strs)))
        # 2. follow it on the generation past the segment's end, near where the line should be
        dev=[]; y=int(y2)+1; miss=0; prev=0.0
        while y<H-1 and miss<12:
            p=a+b*y; c=p+prev; lo=int(round(c))-3; hi=int(round(c))+4
            if lo<0 or hi>W: break
            pr=sg[y,lo:hi]*sign; i=int(np.argmax(pr))
            if pr[i]>smin and 0<i<len(pr)-1 and abs(lo+i-p)<=12:
                l,m,r=pr[i-1],pr[i],pr[i+1]; d2=l-2*m+r; sub=0.5*(l-r)/d2 if d2<0 else 0
                prev=lo+i+sub-p; dev.append((y,prev)); miss=0
            else: miss+=1
            y+=1
        if len(dev)<40: continue
        ys=np.array([d[0] for d in dev],np.float32); ds=np.array([d[1] for d in dev],np.float32)
        # smooth deviation along the line, anchored at 0 where the line leaves the crop's reference
        ys=np.r_[np.float32(y2),ys]; ds=np.r_[np.float32(0),ds]
        k=np.polyfit(ys-y2,ds,2,w=np.r_[20,np.ones(len(ds)-1)])
        yy=np.arange(int(y2),int(ys[-1])+1); dd=np.polyval(k,yy-y2)
        if np.abs(dd).max()<0.75: continue
        used+=1; log.append('line x%.0f y%.0f-%.0f: generation off by up to %.1f px over %d rows'%(a+b*y2,y1,y2,float(np.abs(dd).max()),len(yy)))
        tail=np.arange(1,121); dd=np.r_[dd,dd[-1]*np.exp(-tail/40.0)]; yy=np.r_[yy,yy[-1]+tail]
        for y,d in zip(yy,dd):
            if y>=H: break
            p=a+b*y; w=np.exp(-0.5*((X-p)/45.0)**2)
            num[y]+=w*d; den[y]+=w
    if not used: return None
    field=num/np.maximum(den,1e-3)*np.clip(den,0,1)
    return cv2.GaussianBlur(field,(0,0),3)

job = json.load(open(sys.argv[1], encoding="utf-8"))
if len(job["images"]) < 2:
    sys.exit("Connect two images: 1 = the generation, 2 = the crop it was made from.")
max_shift = float(job["params"].get("max_shift") or 60)

gen = cv2.imread(job["images"][0], cv2.IMREAD_COLOR)
crop = cv2.imread(job["images"][1], cv2.IMREAD_COLOR)
if gen is None or crop is None:
    sys.exit("Cannot read the images.")
H, W = crop.shape[:2]
gen = cv2.resize(gen, (W, H), interpolation=cv2.INTER_LANCZOS4)

sift = cv2.SIFT_create(60000, contrastThreshold=0.01)
k1, d1 = sift.detectAndCompute(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), None)
k2, d2 = sift.detectAndCompute(cv2.cvtColor(gen, cv2.COLOR_BGR2GRAY), None)
if d1 is None or d2 is None:
    sys.exit("No features found in one of the images.")
pairs = cv2.BFMatcher().knnMatch(d1, d2, k=2)
good = [a for a, b in (m for m in pairs if len(m) == 2) if a.distance < 0.8 * b.distance]
p = np.float32([k1[a.queryIdx].pt for a in good]).reshape(-1, 2)
v = np.float32([k2[a.trainIdx].pt for a in good]).reshape(-1, 2) - p
keep = np.hypot(v[:, 0], v[:, 1]) < max_shift
p, v = p[keep], v[keep]

# keep a match only when its neighbours (250 px) move the same way, within 4 px
R = 250.0
ok = np.zeros(len(p), bool)
for i in range(len(p)):
    near = np.hypot(p[:, 0] - p[i, 0], p[:, 1] - p[i, 1]) < R
    if near.sum() >= 4:
        med = np.median(v[near], axis=0)
        ok[i] = np.hypot(*(v[i] - med)) < 4
p, v = p[ok], v[ok]
if len(p) < 12:
    sys.exit("Too few unchanged spots matched (%d) to align; is image 2 the crop of image 1?" % len(p))

deg = 3 if len(p) >= 60 else 1


def feats(x, y):
    x = x / W - 0.5
    y = y / H - 0.5
    return np.stack([x ** i * y ** j for i in range(deg + 1) for j in range(deg + 1 - i)], -1)


A = feats(p[:, 0], p[:, 1])
reg = 1e-3 * np.eye(A.shape[1])
coef = [np.linalg.solve(A.T @ A + reg, A.T @ v[:, c]) for c in range(2)]
fit = np.stack([A @ coef[0], A @ coef[1]], 1)
res = np.hypot(*(v - fit).T)

lo, hi = p.min(0), p.max(0)
X, Y = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
F = feats(np.clip(X, lo[0], hi[0]), np.clip(Y, lo[1], hi[1]))
dx = (F @ coef[0]).astype(np.float32)
dy = (F @ coef[1]).astype(np.float32)
out = cv2.remap(gen, X + dx, Y + dy, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)


# 2. fine pass: shifts of straight edges, from edge profiles in narrow tiles (x from tall tiles, y from wide ones)
gr = lambda im: cv2.GaussianBlur(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32), (0, 0), 1.0)
a2, b2 = gr(crop), gr(out)
fx, wx, ysx, xsx, Wtx, Htx = field(a2, b2, 1, H, W)
fy, wy, ysy, xsy, Wty, Hty = field(a2, b2, 0, H, W)
mx = smooth_to_full(fx, wx, ysx, xsx, Wtx, Htx, H, W, (1.0, 2.0))
my = smooth_to_full(fy, wy, ysy, xsy, Wty, Hty, H, W, (2.0, 1.0))
out = cv2.remap(out, X + mx, Y + my, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)
# 3. straight lines: where the room hid part of a straight edge, the generation continues it on the room's line
log = []
lf = line_fix(crop, out, log)
if lf is not None:
    out = cv2.remap(out, X + lf, Y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)

path = os.path.join(job["outDir"], "aligned.png")
cv2.imwrite(path, out)
print(json.dumps({"images": [path], "text": "aligned to %dx%d on %d matched spots; shift x %.1f to %.1f px, y %.1f to %.1f px; left after warp: median %.1f px, 90th percentile %.1f px; fine pass x %.1f to %.1f px, y %.1f to %.1f px; %d straight lines continued"
                  % (W, H, len(p), float(dx.min()), float(dx.max()), float(dy.min()), float(dy.max()), float(np.median(res)), float(np.percentile(res, 90)), float(mx.min()), float(mx.max()), float(my.min()), float(my.max()), len(log))}))
