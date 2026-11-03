const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const out = __dirname;
const W = 2520;
const H = 2910;
const c = { bg:'#F5F8FC', ink:'#172A43', muted:'#52657D', line:'#8193AA', white:'#FFFFFF', teal:'#137A79', soft:'#EAF6F3', blue:'#245FA9', pale:'#EBF2FC', border:'#D7E2EF' };
const pieces = [];
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function text(x,y,content,size=31,color=c.ink,weight=400) {
  pieces.push(`<text x="${x}" y="${y}" text-anchor="middle" direction="rtl" unicode-bidi="plaintext" font-family="Segoe UI,Arial,sans-serif" font-size="${size}" font-weight="${weight}" fill="${color}">${esc(content)}</text>`);
}
function rect(x,y,w,h,fill=c.white,stroke=c.border,r=22) {
  pieces.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`);
}
function line(points,color=c.line,arrow=true,both=false) {
  pieces.push(`<polyline points="${points.map(point=>point.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"${arrow?' marker-end="url(#arrow)"':''}${both?' marker-start="url(#arrowStart)"':''}/>`);
}
function box(x,y,w,h,title,lines=[],fill=c.white,accent=c.ink,titleSize=35) {
  rect(x,y,w,h,fill);
  const row = 40;
  const total = 43 + lines.length * row;
  const start = y + (h-total)/2 + 33;
  text(x+w/2,start,title,titleSize,accent,600);
  lines.forEach((value,index)=>text(x+w/2,start+47+index*row,value,29,c.muted));
}

pieces.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="map-title map-desc">`);
pieces.push('<title id="map-title">خريطة المؤسسة الطبية متعددة الفروع على منصة SaaS</title><desc id="map-desc">كيان قانوني واحد وملف مريض موحد وتسعير مركزي. ثلاثة فروع لكل منها تخصصات وغرف وأطباء متناوبون ومختبر وأشعة وصيدلية، وتنفيذ خدمات داخلي وعبر الفروع وخارجي.</desc>');
pieces.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="${c.line}" stroke-width="1.7"/></marker><marker id="arrowStart" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M 9 1 L 1 5 L 9 9" fill="none" stroke="${c.line}" stroke-width="1.7"/></marker></defs>`);
pieces.push(`<rect width="${W}" height="${H}" fill="${c.bg}"/>`);
text(W/2,86,'المؤسسة الطبية متعددة الفروع',62,c.ink,600);
text(W/2,139,'تصور مستقبلي مبني على قراراتك • الأسماء والجداول أمثلة توضيحية',31,c.muted);

box(920,188,680,96,'منصة SaaS',[],c.ink,c.white,39);
// The platform title is a single line, with the subscription relationship below it.
line([[1260,284],[1260,332]]);
box(740,332,1040,130,'مؤسسة طبية واحدة',['اشتراك واحد • كيان قانوني واحد • عدة فروع'],c.soft,c.teal,42);
line([[1260,462],[1260,514]]);

rect(90,514,2340,220,c.white,c.border,28);
text(1260,558,'طبقة مشتركة لجميع الفروع',34,c.ink,600);
box(130,586,710,118,'إدارة مركزية',['المستخدمون والصلاحيات وتقارير المؤسسة'],c.pale,c.blue,34);
box(905,586,710,118,'خدمات وأسعار مركزية',['استثناء سعر لكل فرع عند الحاجة'],c.pale,c.blue,34);
box(1680,586,710,118,'سجل مرضى موحّد',['رقم ملف فريد داخل المؤسسة: ١٠٠٢٥'],c.soft,c.teal,34);
line([[1260,734],[1260,784]],c.line,false);
line([[460,784],[2060,784]],c.line,false);
[460,1260,2060].forEach(x=>line([[x,784],[x,836]]));

const branches = [
  {x:1700,title:'الفرع الرئيسي',r1:['د. أحمد','دوام واحد'],r2:['د. خالد: الدوام الليلي','د. مريم: الدوام الصباحي','د. يوسف: الدوام المسائي'],r2title:'٣ دوامات • ٢٤ ساعة'},
  {x:900,title:'فرع الشمال',r1:['د. سارة: دوام صباحي','د. عمر: دوام مسائي'],r2:['د. ندى: دوام أول','د. علي: دوام ثانٍ'],r2title:'طبيبان بالتناوب'},
  {x:100,title:'فرع الشرق',r1:['د. ليلى','دوام واحد'],r2:['د. حسام: دوام صباحي','د. نور: دوام مسائي'],r2title:'طبيبان بالتناوب'}
];
for (const b of branches) {
  const x=b.x;
  rect(x,836,720,1185,c.white,c.border,28);
  pieces.push(`<path d="M ${x+28} 836 H ${x+692} Q ${x+720} 836 ${x+720} 864 V 932 H ${x} V 864 Q ${x} 836 ${x+28} 836" fill="${c.ink}"/>`);
  text(x+360,895,b.title,42,c.white,600);
  // Clinics and support units are siblings beneath the branch, linked by the side spine.
  line([[x+360,932],[x+360,979]]);
  line([[x+360,956],[x+696,956],[x+696,1746],[x+617,1746]],c.line,false);
  box(x+38,979,644,144,'التخصصات الطبية',[
    'باطنة • أطفال • نساء • أسنان • جلدية',
    'قلب • عظام • عيون • تخصصات أخرى'
  ],c.pale,c.blue,37);
  line([[x+360,1123],[x+360,1163]],c.line,false);
  line([[x+185,1163],[x+535,1163]],c.line,false);
  [185,535].forEach(dx=>line([[x+dx,1163],[x+dx,1203]]));
  box(x+38,1203,294,97,'غرفة ١',[],c.soft,c.teal,34);
  box(x+388,1203,294,97,'غرفة ٢',[],c.soft,c.teal,34);
  [185,535].forEach(dx=>line([[x+dx,1300],[x+dx,1344]]));
  box(x+38,1344,294,229,b.r1.length===2 && b.r1[1]==='دوام واحد'?'طبيب واحد':'طبيبان بالتناوب',b.r1,c.white,c.ink,29);
  box(x+388,1344,294,229,b.r2title,b.r2,c.white,c.ink,27);
  text(x+360,1625,'لكل تخصص غرفة أو أكثر • الإسناد حسب الدوام',27,c.muted);
  text(x+360,1682,'وحدات مساندة داخل الفرع',33,c.ink,600);
  line([[x+125,1746],[x+617,1746]],c.line,false);
  [125,360,595].forEach(dx=>line([[x+dx,1746],[x+dx,1786]]));
  box(x+24,1786,202,164,'الصيدلية',['صيدلي ومخزون','وصفة وصرف'],c.soft,c.teal,32);
  box(x+259,1786,202,164,'الأشعة',['غرفة وجهاز','فحص وتقرير'],c.soft,c.teal,32);
  box(x+494,1786,202,164,'المختبر',['سحب وتحليل','نتائج معتمدة'],c.soft,c.teal,32);
  text(x+360,1993,'فريق وصلاحيات وموارد وجداول لكل فرع',27,c.muted);
}

// Service execution can cross branch boundaries or use external providers.
text(1260,2086,'مصدر الطلب ومكان التنفيذ مستقلان',39,c.ink,600);
const serviceY=2156;
box(1710,serviceY,700,151,'داخل الفرع نفسه',['العيادة ← مختبر / أشعة / صيدلية الفرع'],c.white,c.ink,35);
box(910,serviceY,700,151,'في أي فرع آخر',['طلب من الرئيسي ← تنفيذ في الشمال أو الشرق'],c.white,c.ink,35);
box(110,serviceY,700,151,'لدى جهة خارجية',['إحالة واردة أو خدمة منفّذة خارج المؤسسة'],c.white,c.ink,35);
line([[1710,2232],[1610,2232]],c.line,true,true);
line([[910,2232],[810,2232]],c.line,true,true);
text(1260,2361,'حفظ الجهة الطالبة والجهة المنفّذة • جمع النتائج في نفس ملف المريض',31,c.muted);

text(1260,2440,'رحلة المريض عبر المؤسسة',39,c.ink,600);
const journey=[
  ['ملف موحّد','نفس الرقم بكل الفروع'],
  ['حجز ودوام','فرع + غرفة + طبيب'],
  ['كشف وطلب','طلب فحص أو وصفة'],
  ['تنفيذ الخدمة','بالفرع أو خارجه'],
  ['نتيجة أو صرف','مرتبطان بالطلب'],
  ['تحديث الملف','سجل مؤسسي واحد']
];
journey.forEach((row,index)=>{
  const x=2090-index*400;
  box(x,2487,340,137,row[0],[row[1]],index===0||index===5?c.soft:c.white,index===0||index===5?c.teal:c.ink,33);
  if(index<5) line([[x,2555],[x-60,2555]]);
});

rect(210,2690,2100,149,c.pale,c.border,25);
text(1260,2745,'التسعير: استثناء الفرع إن وُجد، وإلا السعر المركزي',39,c.blue,600);
text(1260,2800,'رقم ملف المريض موحّد داخل المؤسسة • ربط الطبيب بالغرفة زمني • منع تعارض الطبيب والموارد',29,c.muted);
text(1260,2880,'مخطط تصوري للمستقبل • كل مؤسسة عميلة لها نطاق بيانات مستقل',27,c.muted);
pieces.push('</svg>');
const svg=pieces.join('\n');
fs.writeFileSync(path.join(out,'medical-saas-drawn-map.svg'),svg,'utf8');
sharp(Buffer.from(svg)).png().toFile(path.join(out,'medical-saas-drawn-map.png')).then(info=>console.log(JSON.stringify(info))).catch(error=>{console.error(error.message);process.exitCode=1;});
