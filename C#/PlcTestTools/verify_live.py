import json, re, sys, time, urllib.request, urllib.parse
# 사용법: python -X utf8 verify_live.py [폴더ID=7] [PLC ID=default] — 실제 PLC 읽기 전용 교차 검증
B='http://127.0.0.1:5050'
FOLDER = sys.argv[1] if len(sys.argv) > 1 else '7'
PLC = sys.argv[2] if len(sys.argv) > 2 else 'default'
def get(p): return json.loads(urllib.request.urlopen(B+p, timeout=20).read().decode('utf-8'))
# 1) 폴링이 1052개를 잡을 때까지 대기
for i in range(40):
    st=get('/api/admin/monitor/pollstatus')
    g=[x for x in st['live']['groups'] if x['plcId']==PLC]
    if g and g[0]['chunkTotal']>0: break
    time.sleep(3)
print('poll group:', g[0] if g else None)
print('intervalMs', st['live']['intervalMs'], 'chunkSize', st['live']['chunkSize'], 'lastCycleMs', st['live']['lastCycleDurationMs'])
hist=[h['ms'] for h in st['live']['durationHistory']][-10:]
print('recent cycle ms', hist)
fails=[f for f in st['failures'] if f['plcId']==PLC] if 'failures' in st else []
print('failures(default):', len(fails), fails[:3])
time.sleep(3)
# 2) 폴더 7 값
v=get('/api/foldertag/values?folderId='+FOLDER)
tags=v.get('tags') or v.get('values')
print('folder', FOLDER, 'tags', len(tags), 'null values', sum(1 for t in tags if t.get('value') is None))
# 3) 워드별 직접 읽기와 교차 검증 (서버의 같은 연결 사용)
words={}
for t in tags:
    m=re.match(r'^D(\d+)', t['address']); words.setdefault(int(m.group(1)), None)
for w in words:
    r=get('/api/foldertag/read/by-address?'+urllib.parse.urlencode({'plcId':PLC,'address':f'D{w}'}))
    words[w]=r['value'] if r.get('success') else None
mis=[]; nz=0
for t in tags:
    m=re.match(r'^D(\d+)(?:\.([0-9A-F]))?$', t['address'])
    wv=words[int(m.group(1))]
    exp = ((wv>>int(m.group(2),16))&1) if m.group(2) else wv
    if t.get('value')!=exp: mis.append((t['address'], t.get('value'), exp))
    if t.get('value'): nz+=1
print('cross-check mismatches', len(mis), mis[:10])
print('non-zero tag values', nz, [ (t['address'],t['value']) for t in tags if t.get('value')][:20])
