import re,sys
D='/home/claude/emi-calculator/flow/'
order=['engine','model','demo','store','ui-core','ui-sheets','view-spend','view-today','view-plan','view-loans','view-money','view-you','boot']
css=open(D+'css/app.css').read(); shell=open(D+'shell.html').read()
head='<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap">'
# standalone multi-file page
open(D+'index.html','w').write('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>FinTrack Flow (test)</title>'+head+'<link rel="stylesheet" href="css/app.css"></head><body>'+shell+''.join('<script src="js/%s.js"></script>'%n for n in order)+'</body></html>')
# single-file bundle for the artifact (no doctype/html/head/body)
js=''.join('/* '+n+' */\n'+open(D+'js/%s.js'%n).read()+'\n' for n in order).replace('</script>','<\\/script>')
art='<title>FinTrack Flow</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n<meta name="claude:search" content="Personal money app that tells your month as a connected story: transactions, spend status, loans, where money goes and where you can save. Tabs Today, Spend, Plan, Loans, Money, You. A phone-style finance tracker with a story player, money flow diagram and what-if sliders. Runs on sample data or an imported FinTrack backup.">\n'+head+'\n<style>'+css+'\nbody{padding-left:max(0px,env(safe-area-inset-left,0px));padding-right:max(0px,env(safe-area-inset-right,0px))}</style>\n'+shell+'\n<script>\n'+js+'\n</script>\n'
open(D+'flow.html','w').write(art); print(len(art))
