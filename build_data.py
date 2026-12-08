"""Fetch NOAA PSL OISST v2.1 monthly SST at 1-degree sampled cells, derive a fixed 1991-2020 calendar-month baseline and export offline map frames."""
from pathlib import Path
import requests, numpy as np, json, time, io
from PIL import Image
root=Path(__file__).resolve().parent
out=root/'data'; out.mkdir(exist_ok=True)
cache=root/'source-cache'; cache.mkdir(exist_ok=True)
base='https://psl.noaa.gov/thredds/dodsC/Datasets/noaa.oisst.v2.highres/sst.mon.mean.nc.dods'
# Source time index 0 = September 1981, one entry per calendar month.
def time_index(y,m=1):return (y-1981)*12+m-9
arrays=[]
for year in range(1991,2026):
    path=cache/f'oisst-monthly-{year}-sampled.npy'
    if path.exists(): a=np.load(path)
    else:
        i=time_index(year)
        url=f'{base}?sst[{i}:1:{i+11}][0:4:719][0:4:1439]'
        for attempt in range(5):
            try:
                response=requests.get(url,timeout=110);response.raise_for_status()
                binary=response.content.split(b'Data:\n',1)[1]
                if len(binary)<3110408:raise ValueError('Short OPeNDAP response')
                a=np.frombuffer(binary,dtype='>f4',count=12*180*360,offset=8).astype('float32').reshape((12,180,360))
                a[a < -100]=np.nan
                np.save(path,a)
                break
            except Exception as e:
                if attempt==4: raise
                print('retry',year,e,flush=True);time.sleep(2*(attempt+1))
    print('year',year,'valid',int(np.isfinite(a).sum()),flush=True)
    arrays.append(a)
all_sst=np.stack(arrays) # years, months, latitude ascending, longitude 0..360
baseline=np.nanmean(all_sst[:30],axis=0)
np.save(out/'baseline_1991_2020_1degree.npy',baseline)
anom=all_sst[9:]-baseline[None,:,:,:]
# Arrange image as longitude -180 to 180, latitude north to south.
anom=np.roll(anom,180,axis=-1)[:,:,::-1,:]
# signed tenths of degrees in byte raster, 127 = zero, 0 reserved for no data.
packed=np.where(np.isfinite(anom),np.clip(np.rint(anom*10)+127,1,255),0).astype('uint8')
# ramp: cold navy/blue, neutral muted, warm ochre -> amber -> red
stops=[(-4,(45,70,117)),(-2,(69,119,161)),(-1,(118,168,184)),(-.2,(177,198,192)),(0,(213,211,187)),(.5,(235,185,119)),(1,(234,139,84)),(2,(208,84,69)),(3,(149,45,67)),(5,(104,34,63))]
xs=np.array([x for x,_ in stops]); cols=np.array([c for _,c in stops]); lut=np.array([tuple(int(np.interp((i-127)/10,xs,cols[:,k])) for k in range(3))+(int(236 if i else 0),) for i in range(256)],dtype='uint8')
frames=[]; means=[]; strong=[]
for yi in range(26):
  for mi in range(12):
    year=2000+yi; name=f'{year}{mi+1:02d}';a=packed[yi,mi]
    Image.fromarray(lut[a],mode='RGBA').save(out/f'a-{name}.png',optimize=True)
    frames.append(name)
    valid=np.isfinite(anom[yi,mi]); means.append(round(float(np.nanmean(anom[yi,mi])),2))
    strong.append(round(float(np.sum((anom[yi,mi]>=1)&valid)/np.sum(valid)*100),1))
# Decade layers: count years with 3+ months above +1 C, out of decade years.
periods=[('2000–2009',0,10),('2010–2019',10,20),('2020–2025',20,26),('2000–2025',0,26)]
counts={}
for name,start,end in periods:
    years=np.sum((anom[start:end]>=1)&np.isfinite(anom[start:end]),axis=1)>=3
    per=np.sum(years,axis=0)
    mask=np.any(np.isfinite(anom[start:end]),axis=(0,1))
    # Normalize by period length, so equal hues always mean equal shares of years.
    share=np.where(mask,np.rint(per/(end-start)*255),0).astype('uint8')
    stops_p=[(0,(170,193,191)),(.25,(218,173,111)),(.5,(224,128,77)),(.75,(174,74,73)),(1,(107,37,68))]
    sx=np.array([q for q,_ in stops_p]); sy=np.array([q for _,q in stops_p]); palette=np.array([tuple(int(np.interp(i/255,sx,sy[:,k])) for k in range(3))+(225,) for i in range(256)],dtype='uint8')
    rgba=palette[share]; rgba[~mask]=0

    Image.fromarray(rgba,mode='RGBA').save(out/f'recur-{start}-{end-1}.png',optimize=True)
    counts[f'{start}-{end-1}']={'years':end-start,'max':int(per.max()),'positive_cells':int(np.sum(per>0))}
# Spot grid every 6 degrees, same nearest 1-degree sampled cells as heat raster.
lat_indices=list(range(3,180,6));lon_indices=list(range(3,360,6))
spots=[]
for iy in lat_indices:
  for ix in lon_indices:
    ts=packed[:,:,iy,ix].reshape(-1)
    if np.sum(ts>0)<280:continue
    spots.append({'lat':round(89.875-iy,3),'lon':round(-179.875+ix,3),'v':ts.tolist()})
# Also save a sparse single-time lookup and full 26-year vectors for chart and point layer.
metadata={'source':'NOAA OISST v2.1, PSL monthly mean, 1-degree center-sampled from original 0.25-degree grid','source_url':'https://psl.noaa.gov/data/gridded/data.noaa.oisst.v2.highres.html','opendap':base,'baseline':'1991–2020 calendar-month mean at each sampled ocean cell','metric':'monthly mean SST minus calendar-month climatology, degC','sampling':'one native 0.25-degree center every 4 original pixels; no neighborhood area averaging','frames':frames,'global_mean_unweighted':means,'share_ge_1_unweighted':strong,'recurrence':counts,'recurrence_rule':'A year qualifies at a cell when at least three of its twelve monthly anomalies are >= +1.0 C; each map color encodes qualifying years / years in selected period, not marine heatwave events','spot_step_degrees':6,'spot_count':len(spots)}
(out/'metadata.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2),encoding='utf-8')
(out/'story-data.js').write_text('window.OCEAN_DATA='+json.dumps({'frames':frames,'means':means,'strong':strong,'spots':spots,'periods':counts},separators=(',',':'))+';',encoding='utf-8')
print('DONE',len(frames),'frames',len(spots),'spots',sum(p.stat().st_size for p in out.glob('*.png'))/1e6,'MB PNG',flush=True)
