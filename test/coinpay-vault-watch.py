import os,subprocess,tempfile,time,json
from pathlib import Path
root=Path(__file__).resolve().parent.parent/'bin'
cases=[
 ('legacy-clear',{'mode':'legacy','sealedSigningRows':0},'',0,None),
 ('legacy-sealed',{'mode':'legacy','sealedSigningRows':5},'',1,'signing mismatch'),
 ('vault-unknown',{'mode':'operator-vault','sealedSigningRows':5},'',1,'state is unknown'),
 ('vault-locked',{'mode':'operator-vault','sealedSigningRows':5},'operator keys locked',1,'vault is LOCKED'),
 ('probe-failed',{'mode':'probe-error'},'',1,'could not be verified'),
]
for name,probe,logs,want,phrase in cases:
 with tempfile.TemporaryDirectory() as temp:
  t=Path(temp);b=t/'bin';b.mkdir();state=t/'state';sent=t/'sent';fixture=t/'probe';fixture.write_text(json.dumps(probe));probe_input=t/'input.mjs';probe_input.write_text('')
  mocks={
   'docker':'#!/bin/sh\ncase "$1" in exec) cat "$WATCH_TEST_JSON";; logs) printf "%s\\n" "$WATCH_TEST_LOGS";; inspect) echo 2026-10-01T00:00:00Z;; esac\n',
   'alert':'#!/bin/sh\nprintf "%s\\n" "$*" >> "$WATCH_TEST_SENT"\n',
   'mail':'#!/bin/sh\necho "$*" | tr "\\n" " " >> "$WATCH_TEST_MAILED"; echo >> "$WATCH_TEST_MAILED"\necho \'{"transport":"smtp","id":"<t@x>"}\'\n',
  }
  for command,body in mocks.items():p=b/command;p.write_text(body);p.chmod(0o755)
  s=(root/'coinpay-vault-watch').read_text();s='\n'.join(l for l in s.splitlines() if not l.startswith('export PATH='));s=s.replace('S="$HOME/.local/state/coinpay-vault-watch"',f'S="{state}"')
  script=t/'watch';script.write_text(s)
  env={**os.environ,'PATH':str(b)+':'+os.environ['PATH'],'WATCH_TEST_JSON':str(fixture),'WATCH_TEST_LOGS':logs,'WATCH_TEST_SENT':str(sent),'COINPAY_WATCH_PROBE':str(probe_input),'COINPAY_WATCH_RELAYERS':'0','WATCH_TEST_MAILED':str(t/'mailed')}
  subprocess.run(['bash',str(script)],env=env,check=name!='probe-failed',capture_output=True)
  lines=sent.read_text().splitlines() if sent.exists() else []
  assert len(lines)==want,(name,lines)
  if phrase:assert phrase in lines[0],(name,lines)
  mailed=(t/'mailed').read_text().splitlines() if (t/'mailed').exists() else []
  assert len(mailed)==want,(name,mailed)
  for m in mailed:assert '-a riotcoder --via smtp' in m and 'resend' not in m,m
  if name=='legacy-sealed':assert 'Unlock the CoinPay operator vault' not in lines[0]
  if want:
   subprocess.run(['bash',str(script)],env=env,capture_output=True)
   assert len(sent.read_text().splitlines())==1,'repeat was not throttled'
  print('PASS',name)

# Relayer floats: a report stands in for the RPCs. Columns: name native balance warn settle (wei).
def relayer_run(t,report,args=()):
  b=t/'bin';b.mkdir(exist_ok=True);state=t/'state'
  for command,body in {'docker':'#!/bin/sh\ncase "$1" in exec) echo \'{"mode":"legacy","sealedSigningRows":0}\';; esac\n',
                       'alert':'#!/bin/sh\nprintf "%s\\n" "$*" >> "$WATCH_TEST_SENT"\n',
                       'mail':'#!/bin/sh\necho "$*" | tr "\\n" " " >> "$WATCH_TEST_MAILED"; echo >> "$WATCH_TEST_MAILED"\necho ok\n'}.items():
    p=b/command;p.write_text(body);p.chmod(0o755)
  s=(root/'coinpay-vault-watch').read_text();s='\n'.join(l for l in s.splitlines() if not l.startswith('export PATH='));s=s.replace('S="$HOME/.local/state/coinpay-vault-watch"',f'S="{state}"')
  (t/'watch').write_text(s);(t/'report').write_text(report);(t/'input.mjs').write_text('')
  env={**os.environ,'PATH':str(b)+':'+os.environ['PATH'],'WATCH_TEST_SENT':str(t/'sent'),'WATCH_TEST_MAILED':str(t/'mailed'),
       'COINPAY_WATCH_PROBE':str(t/'input.mjs'),'COINPAY_WATCH_RELAYER_REPORT':str(t/'report')}
  subprocess.run(['bash',str(t/'watch'),*args],env=env,capture_output=True)
  read=lambda f:(t/f).read_text().splitlines() if (t/f).exists() else []
  return read('mailed'),read('sent')
with tempfile.TemporaryDirectory() as temp:
  t=Path(temp)
  ok='Polygon POL 2000000000000000000 840000000000000000 42000000000000000\n'
  mailed,sent=relayer_run(t,'Base ETH 20000000000000 33000000000000 1650000000000\n'+ok)
  assert len(mailed)==1 and 'float is low' in mailed[0] and not sent,(mailed,sent)
  mailed,sent=relayer_run(t,'Base ETH 20000000000000 33000000000000 1650000000000\n'+ok)
  assert len(mailed)==1,'low float repeated within 24h'
  mailed,sent=relayer_run(t,'Base ETH 50000000000000 33000000000000 1650000000000\n'+ok)
  assert not (t/'state'/'relayer-Base').exists(),'recovered float kept its stamp'
  print('PASS relayer-low')
with tempfile.TemporaryDirectory() as temp:
  t=Path(temp)
  mailed,sent=relayer_run(t,'Ethereum ETH 2658433974000 565510000000000 28275500000000\n')
  assert len(mailed)==1 and 'EMPTY' in mailed[0] and len(sent)==1 and 'coinpay-relayer-empty' in sent[0],(mailed,sent)
  print('PASS relayer-empty')
with tempfile.TemporaryDirectory() as temp:
  t=Path(temp)
  mailed,sent=relayer_run(t,'',('--test',))
  assert len(mailed)==1 and 'TEST' in mailed[0] and '-a riotcoder --via smtp' in mailed[0] and not sent,(mailed,sent)
  print('PASS test-message')
