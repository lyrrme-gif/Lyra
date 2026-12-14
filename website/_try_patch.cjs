const fs=require('fs');
const p='D:/App/Download/Lyra/website/template.html';
let s=fs.readFileSync(p,'utf8');
const before=(s.match(/class="isl"/g)||[]).length;
// 1) card previews -> one "Try it live" button each (music-pill box is dropped: the Music button + chip row cover it)
s=s.replace(/<div class="isl" data-k="music-pill"><\/div>/g,'');
s=s.replace(/<div class="isl" data-k="([a-z-]+)"[^>]*><\/div>/g,(m,k)=>'<button class="try" data-k="'+k+'" type="button">Try it live &#8593;</button>');
// 2) css
s=s.replace('</style>','.try{margin-top:14px;font:600 13px/1 inherit;font-family:inherit;color:#fff;background:#1c1713;border:0;border-radius:999px;padding:10px 16px;cursor:pointer;transition:transform .15s,background .15s}.try:hover{background:#6c4cff;transform:translateY(-1px)}.lap{scroll-margin-top:64px}\n</style>');
// 3) click handler: scroll up to the laptop island + play that look (no extra iframes, so no lag)
s=s.replace("document.querySelectorAll('.isl').forEach(b=>Stage(b,b.dataset.k,+b.dataset.e||0));",
"document.querySelectorAll('.isl').forEach(b=>Stage(b,b.dataset.k,+b.dataset.e||0));   // (no .isl boxes left: cards use .try buttons, ONE live island only)\ndocument.querySelectorAll('.try').forEach(b=>b.onclick=()=>{auto=0;$('.lap').scrollIntoView({behavior:'smooth',block:'start'});play(b.dataset.k)});");
fs.writeFileSync(p,s,'utf8');
console.log('isl before',before,'after',(s.match(/class="isl"/g)||[]).length,'try',(s.match(/class="try"/g)||[]).length,'handler',s.includes("querySelectorAll('.try')"),'css',s.includes('.try{'));
