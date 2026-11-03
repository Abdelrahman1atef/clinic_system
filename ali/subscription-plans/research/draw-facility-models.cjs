const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const out = __dirname;
const color = {bg:'#F5F8FC',ink:'#172A43',muted:'#52657D',line:'#8193AA',white:'#FFFFFF',teal:'#137A79',soft:'#EAF6F3',blue:'#245FA9',pale:'#EBF2FC',border:'#D7E2EF'};
const models = [
 {id:'solo',name:'عيادة فردية',size:'صغيرة',branches:1,rooms:'غرفة أو غرفتان',doctors:1,total:5,seats:5,plan:'فردية',groups:[['طبيب',1],['تمريض',1],['استقبال وإدارة',3]],roles:[['طبيب',1],['تمريض',1],['استقبال',2],['إدارة',1]],workflow:['حجز ← كشف ← متابعة','تحصيل وتقارير بسيطة'],modules:['المواعيد والملف الطبي','الزيارة والتحصيل'],priceDriver:'عدد المستخدمين + الأساس السريري'},
 {id:'specialty',name:'مركز تخصصي',size:'صغيرة',branches:1,rooms:'٣ غرف • أطباء متناوبون',doctors:4,total:12,seats:15,plan:'فريق',groups:[['أطباء',4],['تمريض',3],['استقبال وإدارة',5]],roles:[['أطباء',4],['تمريض',3],['استقبال',3],['محاسب',1],['مدير',1]],workflow:['مثال: أسنان أو جلدية','خطط وجلسات ومتابعات'],modules:['الأساس السريري','وحدة التخصص'],priceDriver:'فريق + وحدة التخصص'},
 {id:'polyclinic',name:'مجمع طبي متوسط',size:'متوسطة',branches:1,rooms:'٨ غرف • تخصصات متعددة',doctors:10,total:30,seats:40,plan:'نمو',groups:[['أطباء',10],['تمريض',8],['تشغيل وإدارة',12]],roles:[['أطباء',10],['تمريض',8],['استقبال',6],['محاسبة',2],['إدارة',2],['تشغيل',2]],workflow:['إحالات بين التخصصات','طلبات خدمات ومتابعتها'],modules:['التخصصات والزيارات','طلبات وتشغيل مشترك'],priceDriver:'مستخدمون + وحدات مطلوبة'},
 {id:'network',name:'مؤسسة متعددة الفروع',size:'متوسطة',branches:3,rooms:'٦ غرف لكل فرع • مثال',doctors:30,total:100,seats:120,plan:'شبكة',groups:[['أطباء',30],['تمريض وفنيون',36],['استقبال وإدارة',34]],roles:[['أطباء',30],['تمريض',24],['فنيون وصيادلة',12],['استقبال',18],['مالية وإدارة فروع',9],['إدارة مركزية',7]],workflow:['ملف واحد لكل الفروع','طلبات وأسعار مشتركة'],modules:['تعدد الفروع والتخصصات','مختبر وأشعة وصيدلية'],priceDriver:'فروع + مستخدمون + وحدات'},
 {id:'enterprise',name:'مؤسسة كبيرة • ٢٤ ساعة',size:'كبيرة',branches:5,rooms:'١٢ غرفة لكل فرع • ٣ دوامات',doctors:90,total:300,seats:360,plan:'مؤسسية • سعة تعاقدية',groups:[['أطباء',90],['تمريض وفنيون',105],['استقبال وإدارة',105]],roles:[['أطباء',90],['تمريض',60],['فنيون وصيادلة',45],['استقبال',60],['إدارة ومالية فروع',30],['إدارة مركزية',15]],workflow:['٣ دوامات • تشغيل مستمر','تنسيق ومتابعة بين الفروع'],modules:['التشغيل المؤسسي الكامل','تكاملات ودعم حسب العقد'],priceDriver:'حجم التشغيل + التخزين + الدعم'},
 {id:'laboratory',name:'مختبر مستقل',size:'متوسطة',branches:1,rooms:'سحب عينات + محطات تحليل',doctors:2,total:15,seats:20,plan:'فريق + ٥ مستخدمين',groups:[['اعتماد سريري',2],['فنيون',6],['استقبال وإدارة',7]],roles:[['مسؤولو اعتماد',2],['فنيون',6],['استقبال',4],['محاسب',1],['مدير',1],['مخزون',1]],workflow:['طلب ← عينة ← تحليل','مراجعة واعتماد النتيجة'],modules:['وحدة المختبر','عينات ونتائج وإحالات'],priceDriver:'الوحدة + الأجهزة + حجم الفحوصات'},
 {id:'imaging',name:'مركز أشعة مستقل',size:'متوسطة',branches:1,rooms:'٣ غرف تصوير • أجهزة متعددة',doctors:4,total:20,seats:25,plan:'فريق + ١٠ مستخدمين',groups:[['أطباء أشعة',4],['فنيون وتمريض',8],['استقبال وإدارة',8]],roles:[['أطباء أشعة',4],['فنيون',6],['تمريض',2],['استقبال',5],['محاسب',1],['مدير',1],['مسؤول صور',1]],workflow:['حجز جهاز ← تصوير','قراءة واعتماد التقرير'],modules:['وحدة الأشعة','الصور والتكاملات حسب النطاق'],priceDriver:'الصور وتخزينها + الأجهزة + الفريق'},
 {id:'pharmacy',name:'صيدلية مستقلة',size:'صغيرة',branches:1,rooms:'نقطتا صرف + مخزن',doctors:0,total:10,seats:15,plan:'فريق • مسار صيدلية',groups:[['صيادلة',4],['مساعدون ومخزون',3],['تحصيل وإدارة',3]],roles:[['صيادلة',4],['مساعدون',2],['مخزون',1],['تحصيل',2],['مدير',1]],workflow:['وصفة ← مراجعة ← صرف','مخزون وتشغيلات وصلاحية'],modules:['وحدة الصيدلية','الصرف والمخزون'],priceDriver:'نقاط الصرف + المخزون + المستخدمون'}
];
for (const m of models) {
 assert.equal(m.roles.reduce((n,r)=>n+r[1],0),m.total,m.id+' role sum');
 assert.equal(m.groups.reduce((n,r)=>n+r[1],0),m.total,m.id+' group sum');
 assert.ok(m.seats >= m.total,m.id+' capacity');
}
const esc = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const ar = n=>String(n).replace(/\d/g,d=>'٠١٢٣٤٥٦٧٨٩'[d]);
function board(items,title,subtitle) {
 const W=items.length*700+80,H=1610;
 const p=[];
 function text(x,y,s,size=29,fill=color.ink,bold=false) {p.push(`<text x="${x}" y="${y}" text-anchor="middle" direction="rtl" unicode-bidi="plaintext" font-family="Segoe UI,Arial,sans-serif" font-size="${size}" font-weight="${bold?600:400}" fill="${fill}">${esc(s)}</text>`);}
 function rect(x,y,w,h,fill=color.white,stroke=color.border) {p.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`);}
 function edge(points,arrow=true) {p.push(`<polyline points="${points.map(v=>v.join(',')).join(' ')}" fill="none" stroke="${color.line}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"${arrow?' marker-end="url(#arrow)"':''}/>`);}
 function box(x,y,w,h,label,lines=[],fill=color.white,accent=color.ink,size=33) {rect(x,y,w,h,fill);const start=y+(h-(39+lines.length*39))/2+30;text(x+w/2,start,label,size,accent,true);lines.forEach((s,i)=>text(x+w/2,start+43+i*39,s,27,fill===color.ink?color.border:color.muted));}
 p.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img"><title>${esc(title)}</title><desc>مخططات تشغيلية افتراضية مع توزيع المستخدمين وسعة اشتراك مقترحة لكل منشأة</desc><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="${color.line}" stroke-width="1.7"/></marker></defs><rect width="${W}" height="${H}" fill="${color.bg}"/>`);
 text(W/2,83,title,49,color.ink,true);
 text(W/2,138,subtitle,29,color.muted);
 items.forEach((m,i)=>{
  const x=40+(items.length-1-i)*700;
  rect(x,190,660,1300);
  box(x+18,210,624,112,m.name,[m.size+' • مثال افتراضي'],color.ink,color.white,38);
  edge([[x+330,322],[x+330,367]]);
  box(x+40,367,580,120,'مؤسسة واحدة • '+(m.branches===1?'فرع واحد':ar(m.branches)+' فروع'),[m.rooms],color.pale,color.blue,34);
  edge([[x+330,487],[x+330,533]]);
  box(x+70,533,520,101,'الفريق: '+ar(m.total)+' مستخدمًا مسمّى',[],color.soft,color.teal,35);
  edge([[x+330,634],[x+330,678]],false);
  edge([[x+117,678],[x+543,678]],false);
  m.groups.forEach((g,j)=>{
   const bx=x+26+(2-j)*212;
   edge([[bx+92,678],[bx+92,721]]);
   const labelLines=g[0].includes(' ')?g[0].split(' '):[g[0]];
   box(bx,721,184,146,ar(g[1]),labelLines,color.white,color.ink,42);
  });
  text(x+330,902,'مسار العمل',33,color.ink,true);
  box(x+40,927,580,128,m.workflow[0],[m.workflow[1]],color.white,color.ink,32);
  text(x+330,1106,'الوحدات المطلوبة',33,color.ink,true);
  text(x+330,1153,m.modules[0],29,color.muted);
  text(x+330,1197,m.modules[1],29,color.muted);
  box(x+28,1250,604,156,'سعة مقترحة: '+ar(m.seats)+' مستخدمًا',[m.plan,'المتاح فوق المثال: '+ar(m.seats-m.total)+' حسابات'],color.soft,color.teal,36);
  text(x+330,1456,m.priceDriver,27,color.muted);
 });
 text(W/2,1544,'أعداد تصميمية للمقارنة وليست معايير توظيف • كل شخص بحساب مستقل • جميع الدوامات محسوبة',28,color.muted);
 text(W/2,1587,'تسعير مستقل لكل سوق • المسارات والوحدات المستقبلية تحتاج تحديد نطاق قبل البيع',27,color.muted);
 p.push('</svg>');
 return p.join('\n');
}
const sets=[
 {id:'small-facilities',title:'منشآت صغيرة • ثلاثة أنماط تشغيل مختلفة',subtitle:'الحجم وحده لا يحدد الباقة؛ طبيعة النشاط تحدد الوحدات المطلوبة',items:[models[0],models[1],models[7]]},
 {id:'medium-facilities',title:'منشآت متوسطة • عيادات ومختبر وأشعة',subtitle:'نفس عدد الفروع قد ينتج احتياجات مختلفة في الفريق والأجهزة والتخزين',items:[models[2],models[5],models[6]]},
 {id:'large-facilities',title:'مؤسسات متعددة الفروع • نمو وتشغيل مستمر',subtitle:'ملف مرضى موحّد • أسعار مركزية واستثناءات للفروع • المستخدم يحسب مرة داخل المؤسسة',items:[models[3],models[4]]}
];
(async()=>{
 for (const set of sets) {
  const svg=board(set.items,set.title,set.subtitle);
  fs.writeFileSync(path.join(out,set.id+'.svg'),svg,'utf8');
  const info=await sharp(Buffer.from(svg)).png().toFile(path.join(out,set.id+'.png'));
  console.log(set.id+': '+info.width+'x'+info.height+'; '+info.size+' bytes');
 }
 fs.writeFileSync(path.join(out,'facility-models.json'),JSON.stringify({status:'hypothetical-planning',market:'country-specific-pricing',seatPolicy:'unique-enabled-named-person-per-organization',models},null,2));
 console.log('Verified: 8 role totals, 8 group totals, 8 capacity limits.');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
