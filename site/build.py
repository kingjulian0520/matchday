# Builds the website into the repository's public folder: a small page, one minified script with its own unique name, the service worker and the security rules.
import base64,hashlib,json,pathlib,re,subprocess
# Run: python3 site/build.py (needs npm install once, for esbuild)
HERE=pathlib.Path(__file__).resolve().parent;OUT=HERE.parent/'public';ESB=str(HERE.parent/'node_modules/.bin/esbuild')
L=json.load(open(HERE/'leagues.json'))
def mini(text,loader):return subprocess.run([ESB,'--minify','--target=safari17.5,chrome123,firefox120','--loader='+loader],input=text,capture_output=True,text=True,check=True).stdout.strip()
src=(HERE/'app.js').read_text().replace('/*LEAGUES*/{}',json.dumps(L,ensure_ascii=False,separators=(',',':')));head=(HERE/'head.html').read_text()

# the two small libraries are bundled into their own files, loaded only after the first scores
def bundle(n):
    for f in OUT.glob(n+'.*.js'):f.unlink()
    js=subprocess.run([ESB,'--bundle','--minify','--format=esm','--target=safari17.5,chrome123,firefox120','--legal-comments=inline',str(HERE/(n+'.js'))],capture_output=True,text=True,check=True).stdout;f=f"{n}.{hashlib.sha256(js.encode()).hexdigest()[:10]}.js";(OUT/f).write_text(js);return '/'+f
motion,scroll,coin=bundle('motion'),bundle('scroll'),bundle('coin');src=src.replace('/*MOTION*/',motion).replace('/*SCROLL*/',scroll).replace('/*COIN*/',coin)
ver=hashlib.sha256((src+head).encode()).hexdigest()[:10];js=mini(src.replace("/*VER*/'dev'",repr(ver)),'js');name=f'app.{ver}.js'
css=re.search(r'<style>\n(.*?)</style>',head,re.S);page=head.replace(css.group(0),'<style>'+mini(css.group(1),'css')+'</style>').replace('<!--APP-->',f'</body></html>').replace('<link rel="manifest"',f'<script defer src="/{name}"></script>\n<link rel="manifest"')
for f in OUT.glob('app.*.js'):f.unlink()
(OUT/name).write_text(js+'\n');(OUT/'index.html').write_text(page);(OUT/'sw.js').write_text((HERE/'sw.js').read_text().replace('__VER__',ver).replace('__MOTION__',motion))
# the one inline script sets the theme before the first paint; the security rules allow exactly that text and no other
boot="'sha256-"+base64.b64encode(hashlib.sha256(re.search(r'<script>(.*?)</script>',page,re.S).group(1).encode()).digest()).decode()+"'"
host='https://site.api.espn.com https://site.web.api.espn.com https://sports.core.api.espn.com https://www.thesportsdb.com https://boxerbook.com https://api.open-meteo.com https://geocoding-api.open-meteo.com https://api.weather.gov'
(OUT/'_headers').write_text(f"""/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Strict-Transport-Security: max-age=31536000
  Content-Security-Policy: default-src 'none'; script-src 'self' {boot}; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self'; connect-src 'self' {host}; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
/app.*
  Cache-Control: public, max-age=31536000, immutable
/motion.*
  Cache-Control: public, max-age=31536000, immutable
/scroll.*
  Cache-Control: public, max-age=31536000, immutable
/coin.*
  Cache-Control: public, max-age=31536000, immutable
/*.woff2
  Cache-Control: public, max-age=31536000, immutable
""")
print(ver,'page',len(page),'script',len(js))
